-- =============================================================
-- Supermercado Simulator - Etapa 5B: Movimentacoes de estoque
-- Requisito: sql/001 a 006 ja executados.
-- Como executar: Supabase > SQL Editor > cole tudo > Run.
-- Nao apaga nem altera dados. Pode rodar mais de uma vez.
-- =============================================================
begin;

-- request_id: reenvio do mesmo formulario nao movimenta duas vezes.
alter table public.stock_movements add column if not exists request_id uuid;
alter table public.stock_movements add column if not exists created_by_name text;
create unique index if not exists stock_movements_request_key
  on public.stock_movements (supermarket_id, request_id);

-- Historico permanente. A unica mudanca aceita e a do proprio banco
-- ao excluir um usuario (created_by vira null; o nome permanece).
create or replace function public.stock_movements_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.created_by is not null and new.created_by is null
       and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
      return new;
    end if;
  end if;
  raise exception 'HISTORICO_IMUTAVEL';
end;
$$;

drop trigger if exists stock_movements_no_change on public.stock_movements;
create trigger stock_movements_no_change before update or delete on public.stock_movements
  for each row execute function public.stock_movements_immutable();
drop trigger if exists stock_movements_no_truncate on public.stock_movements;
create trigger stock_movements_no_truncate before truncate on public.stock_movements
  for each statement execute function public.stock_movements_immutable();

-- Unico caminho para movimentar. Saldo e historico na MESMA transacao,
-- com o produto travado para operacoes simultaneas esperarem a vez.
--   entry / exit : p_quantity = quantidade movimentada (> 0)
--   adjustment   : p_quantity = quantidade fisica real (>= 0)
--                  p_expected = saldo que o usuario viu na conferencia
create or replace function public.register_stock_movement(
  p_supermarket uuid, p_user uuid, p_product uuid, p_type text,
  p_quantity numeric, p_reason text, p_expected numeric, p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_product public.products%rowtype;
  v_row     public.stock_movements%rowtype;
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_name    text;
  v_delta   numeric;
  v_after   numeric;
begin
  if p_type is null or p_type not in ('entry', 'exit', 'adjustment')
     or p_request is null or p_quantity is null or p_quantity >= 1000000000
     or p_quantity <> round(p_quantity, 3) then
    raise exception 'DADOS_INVALIDOS';
  end if;
  if p_quantity < 0 or (p_type <> 'adjustment' and p_quantity = 0) then
    raise exception 'QUANTIDADE_INVALIDA';
  end if;
  if p_type <> 'entry' and v_reason is null then raise exception 'MOTIVO_OBRIGATORIO'; end if;

  perform 1 from public.supermarkets where id = p_supermarket and status = 'active' for share;
  if not found then raise exception 'PARTIDA_INATIVA'; end if;

  select username::text into v_name from public.users where id = p_user;
  if not found then raise exception 'DADOS_INVALIDOS'; end if;

  select * into v_product from public.products
   where id = p_product and supermarket_id = p_supermarket for update;
  if not found then raise exception 'PRODUTO_NAO_ENCONTRADO'; end if;

  select * into v_row from public.stock_movements
   where supermarket_id = p_supermarket and request_id = p_request;
  if found then
    if v_row.product_id <> p_product or v_row.movement_type <> p_type
       or v_row.reason is distinct from v_reason
       or (case when p_type = 'adjustment' then v_row.qty_after else abs(v_row.quantity) end) <> p_quantity then
      raise exception 'REQUISICAO_REPETIDA';
    end if;
    return to_jsonb(v_row);
  end if;

  if not v_product.active then raise exception 'PRODUTO_INATIVO'; end if;

  if p_type = 'adjustment' then
    if p_expected is null or p_expected <> v_product.stock_qty then raise exception 'SALDO_MUDOU'; end if;
    v_delta := p_quantity - v_product.stock_qty;
    if v_delta = 0 then raise exception 'SEM_DIFERENCA'; end if;
  elsif p_type = 'entry' then
    v_delta := p_quantity;
  else
    v_delta := -p_quantity;
  end if;

  v_after := v_product.stock_qty + v_delta;
  if v_after < 0 then raise exception 'ESTOQUE_INSUFICIENTE'; end if;
  if v_after >= 1000000000 then raise exception 'LIMITE_EXCEDIDO'; end if;

  update public.products set stock_qty = v_after
   where id = p_product and supermarket_id = p_supermarket;

  insert into public.stock_movements (supermarket_id, product_id, movement_type, quantity,
    qty_before, qty_after, reason, created_by, created_by_name, created_at, request_id)
  values (p_supermarket, p_product, p_type, v_delta, v_product.stock_qty, v_after,
    v_reason, p_user, v_name, clock_timestamp(), p_request)
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

-- O backend so inclui historico pela funcao acima.
revoke insert, update, delete on table public.stock_movements from service_role;
revoke all on function public.register_stock_movement(uuid, uuid, uuid, text, numeric, text, numeric, uuid)
  from public, anon, authenticated;
grant execute on function public.register_stock_movement(uuid, uuid, uuid, text, numeric, text, numeric, uuid)
  to service_role;

commit;

notify pgrst, 'reload schema';
