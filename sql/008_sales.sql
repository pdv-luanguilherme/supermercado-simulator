-- =============================================================
-- Supermercado Simulator - Etapa 6B: Vendas e recebimento
-- Requisito: sql/001 a 007 ja executados.
-- Como executar: Supabase > SQL Editor > cole tudo > Run.
-- Nao apaga nem altera dados. Pode rodar mais de uma vez.
-- Os pagamentos sao SIMULADOS: nada e cobrado de ninguem.
-- =============================================================
begin;

create table if not exists public.sales (
  id              uuid primary key default gen_random_uuid(),
  supermarket_id  uuid          not null references public.supermarkets (id) on delete restrict,
  number          bigint        not null,
  request_id      uuid          not null,
  request_payload jsonb         not null,  -- o que foi pedido, para reconhecer reenvio
  total           numeric(14,2) not null check (total > 0),
  received        numeric(14,2) not null,
  change_due      numeric(14,2) not null check (change_due >= 0),
  created_by      uuid          references public.users (id) on delete set null,
  created_by_name text          not null,
  created_at      timestamptz   not null default now(),
  constraint sales_received_check check (received = total + change_due),
  constraint sales_number_key unique (supermarket_id, number),
  constraint sales_request_key unique (supermarket_id, request_id),
  constraint sales_store_id_key unique (supermarket_id, id)
);

create table if not exists public.sale_items (
  id              uuid primary key default gen_random_uuid(),
  supermarket_id  uuid          not null,
  sale_id         uuid          not null,
  line            integer       not null,
  product_id      uuid          not null,
  name            text          not null,  -- copia do momento da venda
  barcode         text          not null,
  unit            text          not null,
  quantity        numeric(12,3) not null check (quantity > 0),
  unit_price      numeric(12,2) not null check (unit_price >= 0),
  subtotal        numeric(14,2) not null check (subtotal >= 0),
  constraint sale_items_line_key unique (sale_id, line),
  constraint sale_items_sale_fkey foreign key (supermarket_id, sale_id)
    references public.sales (supermarket_id, id) on delete restrict,
  constraint sale_items_product_fkey foreign key (supermarket_id, product_id)
    references public.products (supermarket_id, id) on delete restrict
);

-- amount = parte da venda quitada; received = entregue; change_due = troco.
create table if not exists public.sale_payments (
  id              uuid primary key default gen_random_uuid(),
  supermarket_id  uuid          not null,
  sale_id         uuid          not null,
  line            integer       not null,
  method          text          not null check (method in ('cash', 'pix', 'debit', 'credit')),
  amount          numeric(14,2) not null check (amount > 0),
  received        numeric(14,2) not null,
  change_due      numeric(14,2) not null check (change_due >= 0),
  constraint sale_payments_values_check check (
    received = amount + change_due and (method = 'cash' or change_due = 0)),
  constraint sale_payments_line_key unique (sale_id, line),
  constraint sale_payments_sale_fkey foreign key (supermarket_id, sale_id)
    references public.sales (supermarket_id, id) on delete restrict
);

-- Numeracao das vendas, separada por partida.
create table if not exists public.sale_counters (
  supermarket_id uuid primary key references public.supermarkets (id) on delete restrict,
  last_number    bigint not null
);

alter table public.stock_movements add column if not exists sale_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint
      where conname = 'stock_movements_sale_fkey' and conrelid = 'public.stock_movements'::regclass) then
    alter table public.stock_movements add constraint stock_movements_sale_fkey
      foreign key (supermarket_id, sale_id) references public.sales (supermarket_id, id) on delete restrict;
  end if;
end;
$$;

-- Vendas nao sao editadas nem excluidas. Unica excecao: o banco zera
-- created_by quando um usuario e excluido (o nome permanece).
create or replace function public.sales_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'sales' then
    if (to_jsonb(old)->>'created_by') is not null and (to_jsonb(new)->>'created_by') is null
       and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
      return new;
    end if;
  end if;
  raise exception 'VENDA_IMUTAVEL';
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['sales', 'sale_items', 'sale_payments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_no_change', t);
    execute format('create trigger %I before update or delete on public.%I
      for each row execute function public.sales_immutable()', t || '_no_change', t);
    execute format('drop trigger if exists %I on public.%I', t || '_no_truncate', t);
    execute format('create trigger %I before truncate on public.%I
      for each statement execute function public.sales_immutable()', t || '_no_truncate', t);
  end loop;
end;
$$;

-- Venda completa de um pedido (ou null). Sempre filtrada pela partida.
create or replace function public.get_sale(p_supermarket uuid, p_request uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'number', s.number, 'total', s.total, 'received', s.received,
    'change', s.change_due, 'operator', s.created_by_name, 'createdAt', s.created_at,
    'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'barcode', i.barcode,
        'unit', i.unit, 'quantity', i.quantity, 'price', i.unit_price, 'subtotal', i.subtotal)
        order by i.line) from public.sale_items i where i.sale_id = s.id),
    'payments', (select jsonb_agg(jsonb_build_object('method', p.method, 'amount', p.amount,
        'received', p.received, 'change', p.change_due) order by p.line)
        from public.sale_payments p where p.sale_id = s.id))
  from public.sales s
  where s.supermarket_id = p_supermarket and s.request_id = p_request;
$$;

-- Unico caminho para vender. Qualquer erro desfaz TUDO.
--   p_items          [{ "id": uuid, "quantity": numero }]
--   p_payments       [{ "method", "value": numero, "confirmed": true (pix/cartoes) }]
--   p_expected_total total que o operador viu (so para recusar se o preco mudou)
create or replace function public.finalize_sale(
  p_supermarket uuid, p_user uuid, p_request uuid,
  p_items jsonb, p_payments jsonb, p_expected_total numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_sale     public.sales%rowtype;
  v_product  public.products%rowtype;
  v_payload  jsonb := jsonb_build_object('items', p_items, 'payments', p_payments);
  v_name     text;
  v_entry    jsonb;
  v_line     bigint;
  v_qty      numeric;
  v_value    numeric;
  v_method   text;
  v_total    numeric := 0;
  v_cash     numeric := 0;
  v_other    numeric := 0;
  v_cashes   integer := 0;
  v_change   numeric;
  v_number   bigint;
  v_id       uuid;
begin
  if p_request is null or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_typeof(p_payments) is distinct from 'array' then
    raise exception 'DADOS_INVALIDOS';
  end if;
  if jsonb_array_length(p_items) = 0 then raise exception 'CARRINHO_VAZIO'; end if;
  if jsonb_array_length(p_items) > 100 or jsonb_array_length(p_payments) > 10 then
    raise exception 'DADOS_INVALIDOS';
  end if;

  -- Duplo clique e reenvio: o segundo pedido espera o primeiro terminar.
  perform pg_advisory_xact_lock(hashtextextended(p_supermarket::text || p_request::text, 0));
  select * into v_sale from public.sales
   where supermarket_id = p_supermarket and request_id = p_request;
  if found then
    if v_sale.request_payload <> v_payload or v_sale.created_by is distinct from p_user then
      raise exception 'REQUISICAO_REPETIDA';
    end if;
    return public.get_sale(p_supermarket, p_request);
  end if;

  perform 1 from public.supermarkets where id = p_supermarket and status = 'active' for share;
  if not found then raise exception 'PARTIDA_INATIVA'; end if;
  select username::text into v_name from public.users where id = p_user;
  if not found then raise exception 'DADOS_INVALIDOS'; end if;

  for v_entry in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_entry->'quantity') is distinct from 'number'
       or coalesce(v_entry->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'DADOS_INVALIDOS';
    end if;
  end loop;
  if (select count(distinct (value->>'id')::uuid) from jsonb_array_elements(p_items))
     <> jsonb_array_length(p_items) then
    raise exception 'DADOS_INVALIDOS';
  end if;

  -- Trava os produtos sempre na mesma ordem: outro caixa espera a vez.
  perform 1 from public.products
    where supermarket_id = p_supermarket
      and id in (select (value->>'id')::uuid from jsonb_array_elements(p_items))
    order by id for update;

  for v_entry in select value from jsonb_array_elements(p_items) loop
    v_qty := (v_entry->>'quantity')::numeric;
    if v_qty <= 0 or v_qty >= 1000000000 or v_qty <> round(v_qty, 3) then
      raise exception 'QUANTIDADE_INVALIDA';
    end if;
    select * into v_product from public.products
      where id = (v_entry->>'id')::uuid and supermarket_id = p_supermarket;
    if not found then raise exception 'PRODUTO_NAO_ENCONTRADO'; end if;
    if not v_product.active then
      raise exception 'PRODUTO_INATIVO' using detail = v_product.name;
    end if;
    if v_product.unit not in ('KG', 'G', 'L', 'ML', 'M') and v_qty <> trunc(v_qty) then
      raise exception 'QUANTIDADE_INVALIDA';
    end if;
    if v_qty > v_product.stock_qty then
      raise exception 'ESTOQUE_INSUFICIENTE' using detail = v_product.name;
    end if;
    v_total := v_total + round(v_product.sale_price * v_qty, 2);
  end loop;

  if v_total <= 0 then raise exception 'VENDA_SEM_VALOR'; end if;
  if p_expected_total is distinct from v_total then raise exception 'TOTAL_MUDOU'; end if;

  for v_entry in select value from jsonb_array_elements(p_payments) loop
    v_method := v_entry->>'method';
    if v_method is null or v_method not in ('cash', 'pix', 'debit', 'credit')
       or jsonb_typeof(v_entry->'value') is distinct from 'number' then
      raise exception 'PAGAMENTO_INVALIDO';
    end if;
    v_value := (v_entry->>'value')::numeric;
    if v_value <= 0 or v_value >= 1000000000000 or v_value <> round(v_value, 2) then
      raise exception 'PAGAMENTO_INVALIDO';
    end if;
    if v_method = 'cash' then
      v_cashes := v_cashes + 1;
      v_cash := v_value;
    else
      if v_entry->'confirmed' is distinct from 'true'::jsonb then
        raise exception 'PAGAMENTO_NAO_CONFIRMADO';
      end if;
      v_other := v_other + v_value;
    end if;
  end loop;

  if v_cashes > 1 then raise exception 'PAGAMENTO_INVALIDO'; end if;
  if v_cash + v_other < v_total then raise exception 'PAGAMENTO_INSUFICIENTE'; end if;
  -- Troco so existe em dinheiro, e o dinheiro precisa quitar alguma parte.
  if v_other > v_total or (v_cash > 0 and v_other >= v_total) then
    raise exception 'PAGAMENTO_EXCEDENTE';
  end if;
  v_change := v_cash + v_other - v_total;

  insert into public.sale_counters as c (supermarket_id, last_number) values (p_supermarket, 1)
    on conflict (supermarket_id) do update set last_number = c.last_number + 1
    returning c.last_number into v_number;

  insert into public.sales (supermarket_id, number, request_id, request_payload, total,
    received, change_due, created_by, created_by_name, created_at)
  values (p_supermarket, v_number, p_request, v_payload, v_total,
    v_cash + v_other, v_change, p_user, v_name, clock_timestamp())
  returning id into v_id;

  for v_entry, v_line in
    select value, ordinality from jsonb_array_elements(p_items) with ordinality
  loop
    v_qty := (v_entry->>'quantity')::numeric;
    select * into v_product from public.products
      where id = (v_entry->>'id')::uuid and supermarket_id = p_supermarket;

    insert into public.sale_items (supermarket_id, sale_id, line, product_id, name, barcode,
      unit, quantity, unit_price, subtotal)
    values (p_supermarket, v_id, v_line, v_product.id, v_product.name, v_product.barcode,
      v_product.unit, v_qty, v_product.sale_price, round(v_product.sale_price * v_qty, 2));

    update public.products set stock_qty = stock_qty - v_qty
      where id = v_product.id and supermarket_id = p_supermarket;

    insert into public.stock_movements (supermarket_id, product_id, movement_type, quantity,
      qty_before, qty_after, reason, created_by, created_by_name, created_at, sale_id)
    values (p_supermarket, v_product.id, 'exit', -v_qty, v_product.stock_qty,
      v_product.stock_qty - v_qty, 'Venda nº ' || v_number, p_user, v_name, clock_timestamp(), v_id);
  end loop;

  for v_entry, v_line in
    select value, ordinality from jsonb_array_elements(p_payments) with ordinality
  loop
    v_method := v_entry->>'method';
    v_value := (v_entry->>'value')::numeric;
    insert into public.sale_payments (supermarket_id, sale_id, line, method, amount, received, change_due)
    values (p_supermarket, v_id, v_line, v_method,
      v_value - case when v_method = 'cash' then v_change else 0 end,
      v_value, case when v_method = 'cash' then v_change else 0 end);
  end loop;

  return public.get_sale(p_supermarket, p_request);
end;
$$;

-- Acesso somente pelo backend. Gravacao so pela funcao acima.
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_payments enable row level security;
alter table public.sale_counters enable row level security;
revoke all on table public.sales, public.sale_items, public.sale_payments, public.sale_counters
  from public, anon, authenticated, service_role;
grant select on table public.sales, public.sale_items, public.sale_payments to service_role;
revoke all on function public.get_sale(uuid, uuid) from public, anon, authenticated;
revoke all on function public.finalize_sale(uuid, uuid, uuid, jsonb, jsonb, numeric)
  from public, anon, authenticated;
grant execute on function public.get_sale(uuid, uuid) to service_role;
grant execute on function public.finalize_sale(uuid, uuid, uuid, jsonb, jsonb, numeric) to service_role;

commit;

notify pgrst, 'reload schema';
