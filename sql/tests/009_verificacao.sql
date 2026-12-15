-- =============================================================
-- Teste do comprovante de venda. Rode no SQL Editor apos o 009.
-- NADA e gravado: o bloco termina com um erro proposital, que desfaz
-- tudo. O resultado esperado e a mensagem:
--     SUCESSO_7: todos os testes passaram
-- Qualquer outra mensagem indica falha.
-- =============================================================
do $$
declare
  u uuid; a uuid; b uuid; p1 uuid; p2 uuid;
  req uuid := gen_random_uuid();
  items jsonb; pay jsonb; r jsonb; rc jsonb; rc2 jsonb; lst jsonb;
  n integer;
begin
  select id into u from public.users limit 1;
  if u is null then raise exception 'FALHOU: nenhum usuario cadastrado'; end if;

  insert into public.supermarkets (slug, name, status)
    values ('teste7-' || substr(gen_random_uuid()::text, 1, 8), 'Teste 7 A', 'active') returning id into a;
  insert into public.supermarkets (slug, name, status)
    values ('teste7-' || substr(gen_random_uuid()::text, 1, 8), 'Teste 7 B', 'active') returning id into b;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty)
    values (a, 'TESTE71', 'Produto um', 10.00, 10) returning id into p1;
  insert into public.products (supermarket_id, barcode, name, sale_price, stock_qty, unit)
    values (a, 'TESTE72', 'Produto peso', 6.99, 5, 'KG') returning id into p2;

  -- Mensagem final configuravel
  insert into public.store_settings (supermarket_id, receipt_footer)
    values (a, 'Obrigado pela preferencia!') on conflict (supermarket_id) do update
    set receipt_footer = excluded.receipt_footer;

  items := jsonb_build_array(jsonb_build_object('id', p1, 'quantity', 2),
                             jsonb_build_object('id', p2, 'quantity', 1.235));
  pay := '[{"method":"cash","value":50}]';
  r := public.finalize_sale(a, u, req, items, pay, 28.63);

  -- Comprovante criado a partir da venda
  rc := public.get_sale_receipt(a, (r->>'number')::bigint);
  if rc is null then raise exception 'FALHOU: comprovante ausente'; end if;
  if (rc->'sale'->>'number')::bigint <> (r->>'number')::bigint
     or (rc->'sale'->>'total')::numeric <> 28.63
     or (rc->'sale'->>'change')::numeric <> 21.37
     or rc->'supermarket'->>'name' <> 'Teste 7 A'
     or jsonb_array_length(rc->'items') <> 2
     or jsonb_array_length(rc->'payments') <> 1
     or rc->>'footer' <> 'Obrigado pela preferencia!' then
    raise exception 'FALHOU: conteudo do comprovante %', rc;
  end if;

  -- Nao duplica para a mesma venda
  rc2 := public.get_sale_receipt(a, (r->>'number')::bigint);
  select count(*) into n from public.sale_receipts where supermarket_id = a;
  if rc2->'sale'->>'id' <> rc->'sale'->>'id' or n <> 1 then
    raise exception 'FALHOU: comprovante duplicado %', n; end if;

  -- Isolamento entre partidas
  rc2 := public.get_sale_receipt(b, (r->>'number')::bigint);
  if rc2 is not null then raise exception 'FALHOU: partida B leu comprovante de A'; end if;
  lst := public.list_sale_receipts(b, null, null, null, 1, 20);
  if (lst->>'total')::int <> 0 then raise exception 'FALHOU: lista de B nao esta vazia'; end if;

  -- Historico da partida
  lst := public.list_sale_receipts(a, null, null, null, 1, 20);
  if (lst->>'total')::int <> 1
     or (lst->'receipts'->0->>'number')::bigint <> (r->>'number')::bigint then
    raise exception 'FALHOU: historico %', lst; end if;

  -- Comprovante imutavel
  begin
    update public.sale_receipts set payload = '{}'::jsonb where supermarket_id = a;
    raise exception 'FALHOU: comprovante editado';
  exception when others then
    if sqlerrm <> 'VENDA_IMUTAVEL' then raise; end if;
  end;
  begin
    delete from public.sale_receipts where supermarket_id = a;
    raise exception 'FALHOU: comprovante excluido';
  exception when others then
    if sqlerrm <> 'VENDA_IMUTAVEL' then raise; end if;
  end;

  raise exception 'SUCESSO_7: todos os testes passaram';
end;
$$;
