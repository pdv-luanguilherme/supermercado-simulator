-- =============================================================
-- Supermercado Simulator - Etapa 5A: Estrutura e consulta de estoque
-- Requisito: sql/001 a 005 ja executados.
-- Como executar: Supabase > SQL Editor > cole tudo > Run.
-- Nao apaga nem altera dados. Pode rodar mais de uma vez.
--
-- O saldo continua em products.stock_qty e o minimo em
-- products.min_stock (sql/005). Nada e duplicado.
-- =============================================================
begin;

-- Permite que o historico referencie produto E partida juntos.
do $$
begin
  if not exists (select 1 from pg_constraint
      where conname = 'products_store_id_key' and conrelid = 'public.products'::regclass) then
    alter table public.products add constraint products_store_id_key unique (supermarket_id, id);
  end if;
end;
$$;

-- Historico de movimentacoes (as operacoes chegam na etapa 5B).
create table if not exists public.stock_movements (
  id              uuid primary key default gen_random_uuid(),
  supermarket_id  uuid          not null references public.supermarkets (id) on delete restrict,
  product_id      uuid          not null,
  movement_type   text          not null,
  quantity        numeric(12,3) not null,  -- variacao com sinal
  qty_before      numeric(12,3) not null,
  qty_after       numeric(12,3) not null,
  reason          text,
  created_by      uuid          references public.users (id) on delete set null,
  created_at      timestamptz   not null default now(),

  -- O produto precisa ser da mesma partida da movimentacao.
  constraint stock_movements_product_fkey foreign key (supermarket_id, product_id)
    references public.products (supermarket_id, id) on delete restrict,
  constraint stock_movements_type_check check (
    (movement_type = 'entry' and quantity > 0) or
    (movement_type = 'exit' and quantity < 0) or
    (movement_type = 'adjustment' and quantity <> 0)),
  constraint stock_movements_balance_check check (
    qty_before >= 0 and qty_after >= 0 and qty_after = qty_before + quantity),
  constraint stock_movements_reason_check check (reason is null or char_length(reason) <= 200)
);

create index if not exists stock_movements_product_idx
  on public.stock_movements (supermarket_id, product_id, created_at desc);
create index if not exists stock_movements_date_idx
  on public.stock_movements (supermarket_id, created_at desc);

-- Totais do painel, somente da partida informada pelo backend.
create or replace function public.stock_overview(p_supermarket uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'total',     count(*),
    'available', count(*) filter (where stock_qty > 0),
    'low',       count(*) filter (where stock_qty > 0 and stock_qty <= min_stock),
    'out',       count(*) filter (where stock_qty = 0),
    'inactive',  count(*) filter (where not active),
    'no_cost',   count(*) filter (where stock_qty > 0 and cost_price is null),
    'value',     coalesce(round(sum(stock_qty * cost_price), 2), 0))
  from public.products
  where supermarket_id = p_supermarket;
$$;

-- Acesso somente pelo backend. O historico so aceita leitura e inclusao.
alter table public.stock_movements enable row level security;
revoke all on table public.stock_movements from public, anon, authenticated, service_role;
grant select, insert on table public.stock_movements to service_role;
revoke all on function public.stock_overview(uuid) from public, anon, authenticated;
grant execute on function public.stock_overview(uuid) to service_role;

commit;

-- Faz a API do Supabase enxergar a funcao nova sem esperar.
notify pgrst, 'reload schema';
