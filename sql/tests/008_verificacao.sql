-- =============================================================
-- Teste das regras de venda. Rode no SQL Editor apos o 008.
-- NADA e gravado: o bloco termina com um erro proposital, que desfaz
-- tudo. O resultado esperado e a mensagem:
--     SUCESSO_6B: todos os testes passaram
-- Qualquer outra mensagem indica falha.
-- =============================================================
do $$
declare
  u uuid; a uuid; b uuid; p1 uuid; p2 uuid; off_id uuid; other uuid;
  req uuid := gen_random_uuid();
  items jsonb; pay jsonb; r jsonb; r2 jsonb; c record;
  q1 numeric; q2 numeric; n integer;
begin
  select id into u from public.users limit 1;
  if u is null then raise exception 'FALHOU: nenhum usuario cadastrado'; end if;

  insert into public.supermarkets (slug, name, status)
    values ('teste6b-' || substr(gen_random_uuid()::text, 1, 8), 'Teste 6B A', 'active') returning id into a;
  insert into public.supermarkets (slug, name, status)
    values ('teste6b-' || substr(gen_random_uuid()::text, 1, 8), 'Teste 6B B', 'active') returning id into b;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty)
    values (a, 'TESTE6B1', 'Produto um', 10.00, 10) returning id into p1;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty, unit)
    values (a, 'TESTE6B2', 'Produto peso', 6.99, 5, 'KG') returning id into p2;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty, active)
    values (a, 'TESTE6B3', 'Inativo', 1, 10, false) returning id into off_id;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty)
    values (b, 'TESTE6B4', 'Outra partida', 1, 10) returning id into other;

  -- Venda em dinheiro: 2 x 10,00 + 1,235 kg x 6,99 = 28,63; troco 21,37
  items := jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 2),
                             jsonb_build_object('id', p2, 'quantity', 1.235));
  pay := '[{"method":"cash","value":50}]';
  r := public.finalize_sale(a, u, req, items, pay, 28.63);
  if (r->>'total')::numeric <> 28.63 or (r->>'change')::numeric <> 21.37 then
    raise exception 'FALHOU: total/troco %', r; end if;

  -- Reenvio do mesmo pedido: mesma venda, sem nova baixa
  r2 := public.finalize_sale(a, u, req, items, pay, 28.63);
  select stock_qty into q1 from public.products where id = p1;
  select stock_qty into q2 from public.products where id = p2;
  select count(*) into n from public.sales where supermarket_id = a;
  if r2->>'id' <> r->>'id' or n <> 1 or q1 <> 8 or q2 <> 3.765 then
    raise exception 'FALHOU: reenvio/estoque % % %', n, q1, q2; end if;
  select count(*) into n from public.stock_movements
    where supermarket_id = a and sale_id = (r->>'id')::uuid;
  if n <> 2 then raise exception 'FALHOU: movimentacoes %', n; end if;

  -- Recusas: cada caso precisa devolver o codigo esperado
  for c in select * from (values
    ('REQUISICAO_REPETIDA', req, items, '[{"method":"cash","value":60}]'::jsonb, 28.63),
    ('CARRINHO_VAZIO', gen_random_uuid(), '[]'::jsonb, pay, 0),
    ('ESTOQUE_INSUFICIENTE', gen_random_uuid(), jsonb_build_array(
        jsonb_build_object('id', p1, 'quantity', 1), jsonb_build_object('id', p2, 'quantity', 99)), pay, 1),
    ('PRODUTO_INATIVO', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', off_id, 'quantity', 1)), pay, 1),
    ('PRODUTO_NAO_ENCONTRADO', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', other, 'quantity', 1)), pay, 1),
    ('QUANTIDADE_INVALIDA', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1.5)), pay, 15),
    ('TOTAL_MUDOU', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1)), pay, 9),
    ('PAGAMENTO_INSUFICIENTE', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1)),
        '[{"method":"cash","value":9.99}]'::jsonb, 10),
    ('PAGAMENTO_EXCEDENTE', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1)),
        '[{"method":"credit","value":11,"confirmed":true}]'::jsonb, 10),
    ('PAGAMENTO_NAO_CONFIRMADO', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1)),
        '[{"method":"pix","value":10}]'::jsonb, 10),
    ('PAGAMENTO_INVALIDO', gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1)),
        '[{"method":"cash","value":-1}]'::jsonb, 10)
  ) as t(code, request, i, pg, total) loop
    begin
      perform public.finalize_sale(a, u, c.request, c.i, c.pg, c.total);
      raise exception 'FALHOU: aceitou %', c.code;
    exception when others then
      if sqlerrm <> c.code then raise; end if;
    end;
  end loop;

  select stock_qty into q1 from public.products where id = p1;
  select count(*) into n from public.sales where supermarket_id = a;
  if q1 <> 8 or n <> 1 then raise exception 'FALHOU: recusa gravou algo'; end if;

  -- Pagamento dividido: 10,00 = 4,00 no debito + 10,00 em dinheiro (troco 4,00)
  r := public.finalize_sale(a, u, gen_random_uuid(),
    jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 1)),
    '[{"method":"debit","value":4,"confirmed":true},{"method":"cash","value":10}]', 10);
  if (r->>'change')::numeric <> 4 or (r->>'number')::int <> 2
     or (r->'payments'->1->>'amount')::numeric <> 6 then
    raise exception 'FALHOU: pagamento dividido %', r; end if;

  -- Historico imutavel
  begin
    update public.sales set total = 1, received = 1 + change_due where supermarket_id = a;
    raise exception 'FALHOU: venda editada';
  exception when others then
    if sqlerrm <> 'VENDA_IMUTAVEL' then raise; end if;
  end;
  begin
    delete from public.sale_items where supermarket_id = a;
    raise exception 'FALHOU: item excluido';
  exception when others then
    if sqlerrm <> 'VENDA_IMUTAVEL' then raise; end if;
  end;

  raise exception 'SUCESSO_6B: todos os testes passaram';
end;
$$;
