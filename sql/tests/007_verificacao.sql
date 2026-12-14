-- =============================================================
-- Teste das regras de movimentacao. Rode no SQL Editor apos o 007.
-- NADA e gravado: o bloco termina com um erro proposital, que desfaz
-- tudo. O resultado esperado e a mensagem:
--     SUCESSO_5B: todos os testes passaram
-- Qualquer outra mensagem indica falha.
-- =============================================================
do $$
declare
  u uuid; a uuid; b uuid; p uuid; other uuid; off_id uuid;
  req uuid := gen_random_uuid();
  qty numeric; n integer; r jsonb;
begin
  select id into u from public.users limit 1;
  if u is null then raise exception 'FALHOU: nenhum usuario cadastrado'; end if;

  insert into public.supermarkets (slug, name, status)
    values ('teste5b-' || substr(gen_random_uuid()::text, 1, 8), 'Teste 5B A', 'active') returning id into a;
  insert into public.supermarkets (slug, name, status)
    values ('teste5b-' || substr(gen_random_uuid()::text, 1, 8), 'Teste 5B B', 'active') returning id into b;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty)
    values (a, 'TESTE5B1', 'Produto teste', 1, 10) returning id into p;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty)
    values (b, 'TESTE5B2', 'Produto de outra partida', 1, 10) returning id into other;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty, active)
    values (a, 'TESTE5B3', 'Produto inativo', 1, 10, false) returning id into off_id;

  -- Entrada (10 + 5 = 15) e reenvio sem duplicar
  perform public.register_stock_movement(a, u, p, 'entry', 5, null, null, req);
  perform public.register_stock_movement(a, u, p, 'entry', 5, null, null, req);
  select stock_qty into qty from public.products where id = p;
  if qty <> 15 then raise exception 'FALHOU: entrada/reenvio, saldo %', qty; end if;

  -- Saida (15 - 4 = 11)
  perform public.register_stock_movement(a, u, p, 'exit', 4, 'Perda', null, gen_random_uuid());
  select stock_qty into qty from public.products where id = p;
  if qty <> 11 then raise exception 'FALHOU: saida, saldo %', qty; end if;

  -- Estoque negativo
  begin
    perform public.register_stock_movement(a, u, p, 'exit', 12, 'Perda', null, gen_random_uuid());
    raise exception 'FALHOU: aceitou estoque negativo';
  exception when others then
    if sqlerrm <> 'ESTOQUE_INSUFICIENTE' then raise; end if;
  end;

  -- Quantidade zero
  begin
    perform public.register_stock_movement(a, u, p, 'entry', 0, null, null, gen_random_uuid());
    raise exception 'FALHOU: aceitou quantidade zero';
  exception when others then
    if sqlerrm <> 'QUANTIDADE_INVALIDA' then raise; end if;
  end;

  -- Ajuste com saldo desatualizado
  begin
    perform public.register_stock_movement(a, u, p, 'adjustment', 7, 'Contagem', 15, gen_random_uuid());
    raise exception 'FALHOU: ajustou com saldo antigo';
  exception when others then
    if sqlerrm <> 'SALDO_MUDOU' then raise; end if;
  end;

  -- Ajuste (11 -> 7, diferenca -4)
  r := public.register_stock_movement(a, u, p, 'adjustment', 7, 'Contagem', 11, gen_random_uuid());
  select stock_qty into qty from public.products where id = p;
  if qty <> 7 or (r->>'quantity')::numeric <> -4 then raise exception 'FALHOU: ajuste'; end if;

  -- Produto de outra partida
  begin
    perform public.register_stock_movement(a, u, other, 'entry', 1, null, null, gen_random_uuid());
    raise exception 'FALHOU: movimentou produto de outra partida';
  exception when others then
    if sqlerrm <> 'PRODUTO_NAO_ENCONTRADO' then raise; end if;
  end;

  -- Produto inativo
  begin
    perform public.register_stock_movement(a, u, off_id, 'entry', 1, null, null, gen_random_uuid());
    raise exception 'FALHOU: movimentou produto inativo';
  exception when others then
    if sqlerrm <> 'PRODUTO_INATIVO' then raise; end if;
  end;

  -- Historico preservado e imutavel
  select count(*) into n from public.stock_movements where supermarket_id = a;
  if n <> 3 then raise exception 'FALHOU: historico com % linhas', n; end if;
  begin
    update public.stock_movements set reason = 'x' where supermarket_id = a;
    raise exception 'FALHOU: historico editado';
  exception when others then
    if sqlerrm <> 'HISTORICO_IMUTAVEL' then raise; end if;
  end;
  begin
    delete from public.stock_movements where supermarket_id = a;
    raise exception 'FALHOU: historico excluido';
  exception when others then
    if sqlerrm <> 'HISTORICO_IMUTAVEL' then raise; end if;
  end;

  raise exception 'SUCESSO_5B: todos os testes passaram';
end;
$$;
