-- =============================================================
-- Supermercado Simulator - Etapa 2.1: Ciclo de vida das partidas
-- Arquivo: sql/004_lifecycle.sql
-- Banco: Supabase PostgreSQL
--
-- Requisito: sql/001, 002 e 003 ja executados.
--
-- Como executar:
--   1. Abra o Supabase > SQL Editor.
--   2. Cole todo este arquivo e execute. Pode rodar mais de uma vez.
--
-- O que este arquivo faz:
--   - Acrescenta o estado 'pending' (nao iniciada) ao check de status.
--   - Passa o padrao de novas partidas para 'pending'.
--   - Cria a coluna started_at (quando a partida foi iniciada).
--
-- O que ele NAO faz:
--   - Nao apaga, recria nem altera linhas existentes alem de preencher
--     started_at. A partida "mercado-bairro" continua 'active' e
--     continua acessivel. Nenhum participante e tocado.
--   - Nao mexe em users nem sessions.
--
-- Fluxo dos estados:
--   criar -> pending -> (iniciar) -> active <-> paused
--   active / paused / pending -> (encerrar) -> closed   (closed nao reabre)
-- =============================================================

begin;

-- 1. Novo estado permitido (os tres antigos continuam validos).
alter table public.supermarkets
  drop constraint if exists supermarkets_status_check;

alter table public.supermarkets
  add constraint supermarkets_status_check
  check (status in ('pending', 'active', 'paused', 'closed'));

-- 2. Partidas novas nascem nao iniciadas. Linhas existentes nao mudam.
alter table public.supermarkets
  alter column status set default 'pending';

-- 3. Momento em que a partida foi iniciada pela primeira vez.
alter table public.supermarkets
  add column if not exists started_at timestamptz;

-- 4. Compatibilidade: partidas que ja estavam ativas, pausadas ou
--    encerradas contam como iniciadas na data de criacao.
update public.supermarkets
   set started_at = created_at
 where started_at is null
   and status in ('active', 'paused', 'closed');

comment on column public.supermarkets.status is
  'pending: criada, nao iniciada. active: em andamento, usuarios entram. paused: pausada pelo administrador. closed: encerrada, nao reabre.';
comment on column public.supermarkets.started_at is
  'Quando o Administrador Global iniciou a partida pela primeira vez.';

-- 5. Garante o acesso do backend (chave secreta) as colunas novas.
grant select, insert, update, delete
  on table public.supermarkets, public.supermarket_members
  to service_role;

commit;

-- =============================================================
-- Conferencia (opcional)
-- =============================================================
-- select slug, name, status, started_at from public.supermarkets order by created_at;
-- select conname, pg_get_constraintdef(oid) from pg_constraint
--  where conrelid = 'public.supermarkets'::regclass and conname = 'supermarkets_status_check';
