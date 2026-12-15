-- =============================================================
-- Maquininha Simulator - Etapa 08A: terminais e pagamentos simulados
-- Arquivo: maquininha/sql/010_maquininha.sql
-- Banco: o MESMO projeto Supabase do Supermercado Simulator.
-- Requisito: sql/001 a 009 ja executados (users, supermarkets, sales).
-- Como executar: Supabase > SQL Editor > cole tudo > Run.
-- Nao apaga nem altera dados existentes. Pode rodar mais de uma vez.
--
-- Nenhum dado real de cartao entra aqui: marca, final e senha sao
-- simulados pelo proprio terminal. Nada e cobrado de ninguem.
--
-- O que este arquivo cria:
--   - public.terminals               credencial de cada maquininha
--   - public.terminal_pairing_codes  codigo temporario de vinculacao
--   - public.terminal_payments       cobrancas simuladas (historico)
--   - funcoes de apoio: create_terminal_code, revoke_terminal,
--     list_terminals
--
-- O que ele NAO faz:
--   - Nao altera products, stock, sales, receipts nem users.
--   - Nao cria outro banco nem outro projeto Supabase.
--   - Nao usa o id da partida como credencial.
-- =============================================================
begin;

-- -------------------------------------------------------------
-- 1. terminals: a credencial propria de cada maquininha
--    O token do aparelho nunca e gravado: fica so o hash SHA-256.
--    Revogar = status 'revoked'. Nao volta a funcionar.
-- -------------------------------------------------------------
create table if not exists public.terminals (
  id             uuid primary key default gen_random_uuid(),
  supermarket_id uuid        not null references public.supermarkets (id) on delete restrict,
  label          text        not null,
  token_hash     text        not null unique,
  status         text        not null default 'active',
  created_by     uuid        references public.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  revoked_at     timestamptz,

  constraint terminals_label_check check (char_length(btrim(label)) between 2 and 40),
  constraint terminals_status_check check (status in ('active', 'revoked')),
  constraint terminals_token_check check (token_hash ~ '^[0-9a-f]{64}$')
);

comment on table  public.terminals is 'Maquininhas vinculadas a uma partida. O token do aparelho fica so como hash SHA-256.';
comment on column public.terminals.label is 'Nome visivel da maquininha, por exemplo "Caixa 1".';
comment on column public.terminals.status is 'active: pode cobrar. revoked: bloqueada, nao volta a funcionar.';
comment on column public.terminals.token_hash is 'SHA-256 (hex) do token enviado pelo aparelho. O token em si nunca e gravado.';

create index if not exists terminals_store_idx
  on public.terminals (supermarket_id, status);

-- -------------------------------------------------------------
-- 2. terminal_pairing_codes: codigo temporario de vinculacao
--    Gerado no supermercado, usado uma vez, com prazo curto.
--    O codigo tambem fica so como hash.
-- -------------------------------------------------------------
create table if not exists public.terminal_pairing_codes (
  id               uuid primary key default gen_random_uuid(),
  supermarket_id   uuid        not null references public.supermarkets (id) on delete cascade,
  code_hash        text        not null,
  created_by       uuid        references public.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  used_at          timestamptz,
  used_terminal_id uuid        references public.terminals (id) on delete set null,

  constraint terminal_pairing_code_check check (code_hash ~ '^[0-9a-f]{64}$')
);

comment on table  public.terminal_pairing_codes is 'Codigos temporarios de 6 digitos para vincular uma maquininha a uma partida. Uso unico.';
comment on column public.terminal_pairing_codes.code_hash is 'SHA-256 (hex) do codigo. O codigo em texto nunca e gravado.';

create index if not exists terminal_pairing_codes_store_idx
  on public.terminal_pairing_codes (supermarket_id, expires_at desc);

-- Dois codigos iguais nao podem valer ao mesmo tempo na mesma partida.
create unique index if not exists terminal_pairing_codes_active_key
  on public.terminal_pairing_codes (supermarket_id, code_hash)
  where used_at is null;

-- -------------------------------------------------------------
-- 3. terminal_payments: cobrancas simuladas (historico)
--    sale_id fica reservado para a integracao futura com o PDV.
--    origin diz quem pediu a cobranca: o proprio terminal ou o caixa.
-- -------------------------------------------------------------
create table if not exists public.terminal_payments (
  id             uuid primary key default gen_random_uuid(),
  supermarket_id uuid          not null references public.supermarkets (id) on delete restrict,
  terminal_id    uuid          not null references public.terminals (id) on delete restrict,
  request_id     uuid          not null,
  amount         numeric(14,2) not null,
  method         text          not null,
  entry_mode     text          not null,
  installments   integer       not null default 1,
  status         text          not null,
  auth_code      text,
  decline_reason text,
  card_brand     text,
  card_last4     text,
  sale_id        uuid,
  origin         text          not null default 'terminal',
  created_at     timestamptz   not null default now(),

  constraint terminal_payments_amount_check check (amount > 0 and amount < 1000000000),
  constraint terminal_payments_method_check check (method in ('credit', 'debit')),
  constraint terminal_payments_entry_check check (entry_mode in ('contactless', 'chip')),
  constraint terminal_payments_installments_check check (installments between 1 and 12),
  constraint terminal_payments_status_check check (status in ('approved', 'declined')),
  constraint terminal_payments_origin_check check (origin in ('terminal', 'pdv')),
  constraint terminal_payments_reason_check
    check (decline_reason is null or char_length(decline_reason) <= 200),
  constraint terminal_payments_auth_check
    check (auth_code is null or auth_code ~ '^[0-9]{6}$'),
  constraint terminal_payments_request_key unique (supermarket_id, request_id)
);

comment on table  public.terminal_payments is 'Cobrancas simuladas da maquininha. Nenhum valor real e cobrado.';
comment on column public.terminal_payments.request_id is 'Chave de reenvio. O mesmo pedido devolve o mesmo resultado, sem duplicar.';
comment on column public.terminal_payments.sale_id is 'Reservado para a integracao futura com o PDV. Fica nulo nesta etapa.';
comment on column public.terminal_payments.card_brand is 'Marca simulada. Nunca vem de um cartao real.';

create index if not exists terminal_payments_terminal_idx
  on public.terminal_payments (terminal_id, created_at desc);
create index if not exists terminal_payments_store_idx
  on public.terminal_payments (supermarket_id, created_at desc);

-- O resultado de uma cobranca nao muda. So sale_id e origin podem ser
-- preenchidos depois, pela integracao com o PDV.
create or replace function public.terminal_payments_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'PAGAMENTO_IMUTAVEL';
  end if;
  if (to_jsonb(new) - 'sale_id' - 'origin') <> (to_jsonb(old) - 'sale_id' - 'origin') then
    raise exception 'PAGAMENTO_IMUTAVEL';
  end if;
  return new;
end;
$$;

drop trigger if exists terminal_payments_no_change on public.terminal_payments;
create trigger terminal_payments_no_change
  before update or delete on public.terminal_payments
  for each row execute function public.terminal_payments_guard();

-- -------------------------------------------------------------
-- 4. Codigo temporario de vinculacao
--    Uso no SQL Editor (ate a etapa 08C ligar isso ao PDV):
--      select public.create_terminal_code('<id da partida>', null, 10);
--    Devolve o codigo de 6 digitos em texto. So o hash fica gravado.
-- -------------------------------------------------------------
create or replace function public.create_terminal_code(
  p_supermarket uuid,
  p_user        uuid default null,
  p_minutes     integer default 10
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code    text;
  v_minutes integer := greatest(least(coalesce(p_minutes, 10), 60), 1);
  v_hash    text;
begin
  if p_supermarket is null then
    raise exception 'PARTIDA_INVALIDA';
  end if;

  perform 1 from public.supermarkets
   where id = p_supermarket and status = 'active'
   for share;
  if not found then
    raise exception 'PARTIDA_INATIVA';
  end if;

  -- Limpeza oportunista: codigos vencidos e nao usados nao servem mais.
  delete from public.terminal_pairing_codes
   where supermarket_id = p_supermarket
     and used_at is null
     and expires_at < now();

  -- Codigo de 6 digitos, unico entre os codigos validos da partida.
  loop
    v_code := lpad((floor(random() * 1000000))::integer::text, 6, '0');
    v_hash := encode(extensions.digest(v_code, 'sha256'), 'hex');
    exit when not exists (
      select 1 from public.terminal_pairing_codes c
       where c.supermarket_id = p_supermarket
         and c.used_at is null
         and c.code_hash = v_hash);
  end loop;

  insert into public.terminal_pairing_codes
    (supermarket_id, code_hash, created_by, expires_at)
  values
    (p_supermarket, v_hash, p_user, now() + make_interval(mins => v_minutes));

  return v_code;
end;
$$;

comment on function public.create_terminal_code(uuid, uuid, integer) is
  'Cria um codigo temporario de 6 digitos para vincular uma maquininha. Devolve o codigo em texto; o banco guarda so o hash.';

-- -------------------------------------------------------------
-- 5. Revogar uma maquininha
--    Uso: select public.revoke_terminal('<id da maquininha>');
-- -------------------------------------------------------------
create or replace function public.revoke_terminal(p_terminal uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.terminals
     set status = 'revoked', revoked_at = now()
   where id = p_terminal and status = 'active';
  return found;
end;
$$;

comment on function public.revoke_terminal(uuid) is
  'Revoga a credencial de uma maquininha. Devolve true quando revogou agora.';

-- -------------------------------------------------------------
-- 6. Listar maquininhas de uma partida (sem token, sem hash)
--    Uso: select public.list_terminals('<id da partida>');
-- -------------------------------------------------------------
create or replace function public.list_terminals(p_supermarket uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id,
      'label', t.label,
      'status', t.status,
      'createdAt', t.created_at,
      'lastSeenAt', t.last_seen_at,
      'revokedAt', t.revoked_at
    ) order by t.created_at desc), '[]'::jsonb)
  from public.terminals t
  where t.supermarket_id = p_supermarket;
$$;

comment on function public.list_terminals(uuid) is
  'Lista as maquininhas de uma partida. Nunca devolve token nem hash.';

-- -------------------------------------------------------------
-- 7. Acesso somente pelo backend (chave secreta = service_role)
-- -------------------------------------------------------------
alter table public.terminals               enable row level security;
alter table public.terminal_pairing_codes  enable row level security;
alter table public.terminal_payments       enable row level security;

revoke all on table public.terminals, public.terminal_pairing_codes, public.terminal_payments
  from public, anon, authenticated;

grant select, insert, update on table public.terminals              to service_role;
grant select, insert, update on table public.terminal_pairing_codes to service_role;
grant select, insert, update on table public.terminal_payments      to service_role;

revoke all on function public.create_terminal_code(uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.revoke_terminal(uuid)
  from public, anon, authenticated;
revoke all on function public.list_terminals(uuid)
  from public, anon, authenticated;
revoke all on function public.terminal_payments_guard()
  from public, anon, authenticated;

grant execute on function public.create_terminal_code(uuid, uuid, integer) to service_role;
grant execute on function public.revoke_terminal(uuid)                     to service_role;
grant execute on function public.list_terminals(uuid)                      to service_role;

commit;

-- Faz a API do Supabase enxergar as funcoes novas sem esperar.
notify pgrst, 'reload schema';

-- =============================================================
-- Conferencia (opcional)
-- =============================================================
-- select public.create_terminal_code((select id from public.supermarkets where status = 'active' limit 1), null, 10);
-- select public.list_terminals((select id from public.supermarkets where status = 'active' limit 1));
-- select id, label, status, created_at, last_seen_at from public.terminals order by created_at desc;
-- select id, amount, method, status, created_at from public.terminal_payments order by created_at desc limit 20;
