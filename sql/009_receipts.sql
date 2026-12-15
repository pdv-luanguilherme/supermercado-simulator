-- =============================================================
-- Supermercado Simulator - Etapa 7: Comprovante interno de venda
-- Requisito: sql/001 a 008 ja executados.
-- Como executar: Supabase > SQL Editor > cole tudo > Run.
-- Nao apaga nem altera dados. Pode rodar mais de uma vez.
-- Comprovante INTERNO: nao e NF-e, NFC-e nem documento fiscal.
-- =============================================================
begin;

-- Mensagem final personalizavel do comprovante, por partida.
create table if not exists public.store_settings (
  supermarket_id uuid primary key references public.supermarkets (id) on delete restrict,
  receipt_footer text,
  updated_at     timestamptz not null default now(),
  constraint store_settings_footer_size check (
    receipt_footer is null or char_length(receipt_footer) <= 200
  )
);

-- Um comprovante por venda. O conteudo e um retrato gravado no momento da venda.
create table if not exists public.sale_receipts (
  id             uuid primary key default gen_random_uuid(),
  supermarket_id uuid        not null,
  sale_id        uuid        not null,
  sale_number    bigint      not null,
  payload        jsonb       not null,
  created_at     timestamptz not null default now(),
  constraint sale_receipts_sale_key unique (supermarket_id, sale_id),
  constraint sale_receipts_number_key unique (supermarket_id, sale_number),
  constraint sale_receipts_sale_fkey foreign key (supermarket_id, sale_id)
    references public.sales (supermarket_id, id) on delete restrict
);

-- Snapshot completo da venda, montado somente com dados do banco.
create or replace function public.sale_receipt_json(p_supermarket uuid, p_sale_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', 1,
    'supermarket', jsonb_build_object(
      'id', sm.id, 'name', sm.name, 'slug', sm.slug),
    'sale', jsonb_build_object(
      'id', s.id, 'number', s.number, 'createdAt', s.created_at,
      'operator', s.created_by_name, 'total', s.total, 'received', s.received,
      'change', s.change_due, 'discount', 0),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'line', i.line, 'name', i.name, 'barcode', i.barcode, 'unit', i.unit,
          'quantity', i.quantity, 'price', i.unit_price, 'subtotal', i.subtotal)
        order by i.line)
      from public.sale_items i
      where i.supermarket_id = s.supermarket_id and i.sale_id = s.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
          'line', p.line, 'method', p.method, 'amount', p.amount,
          'received', p.received, 'change', p.change_due)
        order by p.line)
      from public.sale_payments p
      where p.supermarket_id = s.supermarket_id and p.sale_id = s.id), '[]'::jsonb),
    'footer', (
      select nullif(btrim(coalesce(st.receipt_footer, '')), '')
      from public.store_settings st
      where st.supermarket_id = s.supermarket_id)
  )
  from public.sales s
  join public.supermarkets sm on sm.id = s.supermarket_id
  where s.id = p_sale_id and s.supermarket_id = p_supermarket;
$$;

-- Devolve o comprovante da venda; cria uma unica vez se ainda nao existir.
create or replace function public.ensure_sale_receipt(p_supermarket uuid, p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_payload jsonb;
  v_number  bigint;
begin
  if p_supermarket is null or p_sale_id is null then return null; end if;

  select payload into v_payload from public.sale_receipts
   where supermarket_id = p_supermarket and sale_id = p_sale_id;
  if found then return v_payload; end if;

  v_payload := public.sale_receipt_json(p_supermarket, p_sale_id);
  if v_payload is null then return null; end if;
  v_number := (v_payload->'sale'->>'number')::bigint;

  insert into public.sale_receipts (supermarket_id, sale_id, sale_number, payload)
  values (p_supermarket, p_sale_id, v_number, v_payload)
  on conflict (supermarket_id, sale_id) do nothing;

  select payload into v_payload from public.sale_receipts
   where supermarket_id = p_supermarket and sale_id = p_sale_id;
  return v_payload;
end;
$$;

-- Toda venda concluida ganha seu comprovante ao confirmar a transacao.
create or replace function public.sale_receipts_after_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_payload jsonb;
begin
  v_payload := public.sale_receipt_json(new.supermarket_id, new.id);
  if v_payload is null then return null; end if;
  insert into public.sale_receipts (supermarket_id, sale_id, sale_number, payload)
  values (new.supermarket_id, new.id, new.number, v_payload)
  on conflict (supermarket_id, sale_id) do nothing;
  return null;
end;
$$;

drop trigger if exists sales_receipt_create on public.sales;
create constraint trigger sales_receipt_create
  after insert on public.sales
  deferrable initially deferred
  for each row execute function public.sale_receipts_after_insert();

-- Comprovante pela numeracao da venda, sempre filtrado pela partida.
create or replace function public.get_sale_receipt(p_supermarket uuid, p_number bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_sale uuid;
begin
  if p_supermarket is null or p_number is null or p_number < 1 then return null; end if;
  select id into v_sale from public.sales
   where supermarket_id = p_supermarket and number = p_number;
  if not found then return null; end if;
  return public.ensure_sale_receipt(p_supermarket, v_sale);
end;
$$;

-- Historico de comprovantes da partida: busca por numero/operador e periodo.
create or replace function public.list_sale_receipts(
  p_supermarket uuid, p_query text default null,
  p_from timestamptz default null, p_to timestamptz default null,
  p_page integer default 1, p_page_size integer default 20)
returns jsonb language sql stable security definer set search_path = '' as $$
  with filtered as (
    select s.id, s.number, s.created_at, s.created_by_name, s.total,
           s.received, s.change_due,
           (select count(*) from public.sale_items i
             where i.supermarket_id = s.supermarket_id and i.sale_id = s.id) as item_count,
           (select coalesce(jsonb_agg(distinct p.method), '[]'::jsonb)
              from public.sale_payments p
             where p.supermarket_id = s.supermarket_id and p.sale_id = s.id) as methods
      from public.sales s
     where s.supermarket_id = p_supermarket
       and (p_from is null or s.created_at >= p_from)
       and (p_to is null or s.created_at < p_to)
       and (coalesce(btrim(p_query), '') = ''
         or s.number::text like btrim(p_query) || '%'
         or s.created_by_name ilike '%' || btrim(p_query) || '%')
  ),
  paged as (
    select * from filtered
     order by number desc
     limit greatest(least(coalesce(p_page_size, 20), 50), 1)
    offset (greatest(coalesce(p_page, 1), 1) - 1)
           * greatest(least(coalesce(p_page_size, 20), 50), 1)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'page', greatest(coalesce(p_page, 1), 1),
    'pageSize', greatest(least(coalesce(p_page_size, 20), 50), 1),
    'receipts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'saleId', id, 'number', number, 'createdAt', created_at,
          'operator', created_by_name, 'total', total, 'received', received,
          'change', change_due, 'itemCount', item_count, 'methods', methods)
        order by number desc)
      from paged), '[]'::jsonb)
  );
$$;

-- Comprovantes sao imutaveis, como a venda.
do $$
begin
  if not exists (select 1 from pg_trigger
      where tgname = 'sale_receipts_no_change'
        and tgrelid = 'public.sale_receipts'::regclass) then
    execute 'create trigger sale_receipts_no_change before update or delete on public.sale_receipts for each row execute function public.sales_immutable()';
  end if;
end;
$$;

-- Acesso somente pelo backend.
alter table public.store_settings enable row level security;
alter table public.sale_receipts enable row level security;
revoke all on table public.store_settings, public.sale_receipts
  from public, anon, authenticated;
grant select, insert, update on table public.store_settings to service_role;
grant select on table public.sale_receipts to service_role;

revoke all on function public.sale_receipt_json(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.ensure_sale_receipt(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.sale_receipts_after_insert()
  from public, anon, authenticated;
revoke all on function public.get_sale_receipt(uuid, bigint)
  from public, anon, authenticated;
revoke all on function public.list_sale_receipts(uuid, text, timestamptz, timestamptz, integer, integer)
  from public, anon, authenticated;

grant execute on function public.get_sale_receipt(uuid, bigint) to service_role;
grant execute on function public.list_sale_receipts(uuid, text, timestamptz, timestamptz, integer, integer)
  to service_role;

commit;

notify pgrst, 'reload schema';
