-- =============================================================
-- Supermercado Simulator - Etapa 4: Produtos e importacao
-- Requisito: sql/001 a 004 ja executados.
-- Como executar: Supabase > SQL Editor > cole tudo > Run.
-- Nao apaga nem altera tabelas existentes. Pode rodar mais de uma vez.
-- =============================================================
begin;

create table if not exists public.products (
  id              uuid primary key default gen_random_uuid(),
  supermarket_id  uuid          not null references public.supermarkets (id) on delete restrict,
  barcode         text          not null,
  name            text          not null,
  internal_code   text,
  category        text,
  brand           text,
  cost_price      numeric(12,2),
  sale_price      numeric(12,2) not null,
  stock_qty       numeric(12,3) not null default 0,
  min_stock       numeric(12,3) not null default 0,
  unit            text          not null default 'UN',
  expires_on      date,
  active          boolean       not null default true,
  created_by      uuid          references public.users (id) on delete set null,
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now(),
  -- Pesquisa sem diferenciar acentos nem maiusculas.
  search_text     text generated always as (
    translate(lower(name || ' ' || barcode || ' ' || coalesce(internal_code, '')),
      'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
      'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')
  ) stored,

  constraint products_barcode_key unique (supermarket_id, barcode),
  constraint products_barcode_check check (barcode ~ '^[0-9A-Za-z-]{3,32}$'),
  constraint products_name_check check (char_length(btrim(name)) between 2 and 120),
  constraint products_numbers_check check (
    sale_price >= 0 and (cost_price is null or cost_price >= 0) and stock_qty >= 0 and min_stock >= 0),
  constraint products_unit_check check (unit in ('UN','KG','G','L','ML','CX','PCT','FD','DZ','M'))
);

create index if not exists products_name_idx on public.products (supermarket_id, name);
create index if not exists products_category_idx on public.products (supermarket_id, category);

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at before update on public.products
  for each row execute function public.set_updated_at();

create or replace function public.product_categories(p_supermarket uuid)
returns setof text language sql stable set search_path = '' as $$
  select distinct category from public.products
   where supermarket_id = p_supermarket and category is not null
   order by 1;
$$;

-- Importacao em UMA transacao: qualquer erro desfaz tudo.
-- Estoque de produto existente NUNCA e alterado aqui.
create or replace function public.import_products(
  p_supermarket uuid, p_user uuid, p_new jsonb, p_updates jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  u jsonb;
  v_new integer := 0;
  v_updated integer := 0;
begin
  perform 1 from public.supermarkets where id = p_supermarket and status = 'active' for share;
  if not found then raise exception 'PARTIDA_INATIVA'; end if;

  insert into public.products (supermarket_id, created_by, barcode, name, internal_code, category,
    brand, cost_price, sale_price, stock_qty, min_stock, unit, expires_on)
  select p_supermarket, p_user, r.barcode, r.name, r.internal_code, r.category,
    r.brand, r.cost_price, r.sale_price, coalesce(r.stock_qty, 0), coalesce(r.min_stock, 0),
    coalesce(r.unit, 'UN'), r.expires_on
  from jsonb_to_recordset(p_new) as r(barcode text, name text, internal_code text, category text,
    brand text, cost_price numeric, sale_price numeric, stock_qty numeric, min_stock numeric,
    unit text, expires_on date);
  get diagnostics v_new = row_count;

  for u in select * from jsonb_array_elements(p_updates) loop
    update public.products p set
      name          = case when u ? 'name' then u->>'name' else p.name end,
      internal_code = case when u ? 'internal_code' then u->>'internal_code' else p.internal_code end,
      category      = case when u ? 'category' then u->>'category' else p.category end,
      brand         = case when u ? 'brand' then u->>'brand' else p.brand end,
      cost_price    = case when u ? 'cost_price' then (u->>'cost_price')::numeric else p.cost_price end,
      sale_price    = case when u ? 'sale_price' then (u->>'sale_price')::numeric else p.sale_price end,
      min_stock     = case when u ? 'min_stock' then (u->>'min_stock')::numeric else p.min_stock end,
      unit          = case when u ? 'unit' then u->>'unit' else p.unit end,
      expires_on    = case when u ? 'expires_on' then (u->>'expires_on')::date else p.expires_on end
    where p.id = (u->>'id')::uuid and p.supermarket_id = p_supermarket
      and p.updated_at = (u->>'updated_at')::timestamptz;
    if not found then raise exception 'CATALOGO_MUDOU'; end if;
    v_updated := v_updated + 1;
  end loop;

  return jsonb_build_object('imported', v_new, 'updated', v_updated);
end;
$$;

-- Acesso somente pelo backend (chave secreta = service_role).
alter table public.products enable row level security;
revoke all on table public.products from anon, authenticated;
revoke all on function public.product_categories(uuid) from public, anon, authenticated;
revoke all on function public.import_products(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant select, insert, update, delete on table public.products to service_role;
grant execute on function public.product_categories(uuid) to service_role;
grant execute on function public.import_products(uuid, uuid, jsonb, jsonb) to service_role;

commit;
