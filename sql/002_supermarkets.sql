-- =============================================================
-- Supermercado Simulator - Etapa 2: Partidas (Supermercados)
-- Arquivo: sql/002_supermarkets.sql
-- Banco: Supabase PostgreSQL
--
-- Requisito: execute antes o sql/001_auth.sql.
--
-- Como executar:
--   1. Abra o Supabase > SQL Editor.
--   2. Cole todo este arquivo e execute.
--
-- O que este arquivo cria:
--   - Tabela public.supermarkets        (cadastro das partidas)
--   - Tabela public.supermarket_members (quem participa de qual partida)
--   - Trigger de updated_at em supermarkets
--   - RLS ligado e acesso direto da API publica fechado
--
-- O que este arquivo NAO cria:
--   - Produtos, estoque, vendas, banco, WhatsApp.
--   - Nenhuma tabela de autenticacao. users e sessions ficam como estao.
--
-- Isolamento:
--   Toda tabela futura do modulo operacional leva
--   supermarket_id uuid not null references public.supermarkets (id)
--   e o backend sempre confere o vinculo em supermarket_members antes
--   de ler ou gravar. O supermarket_id nunca vem do frontend como
--   permissao: ele e apenas um alvo, validado no servidor.
-- =============================================================

begin;

-- -------------------------------------------------------------
-- 1. supermarkets: uma partida = um supermercado independente
-- -------------------------------------------------------------
create table if not exists public.supermarkets (
  id               uuid primary key default gen_random_uuid(),
  slug             text        not null unique,
  name             text        not null,
  description      text,
  logo_url         text,
  primary_color    text        not null default '#12805a',
  secondary_color  text        not null default '#0d6044',
  status           text        not null default 'active',
  created_by       uuid        references public.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  paused_at        timestamptz,
  closed_at        timestamptz,

  constraint supermarkets_slug_format_check
    check (slug ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])$'),
  constraint supermarkets_name_length_check
    check (char_length(btrim(name)) between 2 and 80),
  constraint supermarkets_description_length_check
    check (description is null or char_length(description) <= 300),
  constraint supermarkets_logo_url_check
    check (logo_url is null or logo_url ~ '^https?://'),
  constraint supermarkets_primary_color_check
    check (primary_color ~ '^#[0-9a-f]{6}$'),
  constraint supermarkets_secondary_color_check
    check (secondary_color ~ '^#[0-9a-f]{6}$'),
  constraint supermarkets_status_check
    check (status in ('active', 'paused', 'closed'))
);

comment on table  public.supermarkets is 'Partidas. Cada supermercado guarda os proprios dados, sem compartilhar nada com os outros.';
comment on column public.supermarkets.slug is 'Identificador unico na URL. Minusculas, numeros e hifen (2 a 40).';
comment on column public.supermarkets.status is 'active: pode entrar. paused: pausada pelo administrador. closed: encerrada, nao reabre.';
comment on column public.supermarkets.created_by is 'Administrador Global que criou a partida.';
comment on column public.supermarkets.primary_color is 'Cor principal (#rrggbb), usada nos cartoes e na identidade da partida.';
comment on column public.supermarkets.secondary_color is 'Cor secundaria (#rrggbb).';

create index if not exists supermarkets_status_idx     on public.supermarkets (status);
create index if not exists supermarkets_created_by_idx on public.supermarkets (created_by);

-- -------------------------------------------------------------
-- 2. supermarket_members: vinculo usuario <-> partida
--    Quem tem acesso a qual supermercado e com qual papel.
-- -------------------------------------------------------------
create table if not exists public.supermarket_members (
  supermarket_id uuid        not null references public.supermarkets (id) on delete cascade,
  user_id        uuid        not null references public.users (id) on delete cascade,
  role           text        not null default 'player',
  created_at     timestamptz not null default now(),

  primary key (supermarket_id, user_id),
  constraint supermarket_members_role_check
    check (role in ('admin', 'player'))
);

comment on table  public.supermarket_members is 'Vinculo entre usuarios e partidas. Sem linha aqui, o usuario nao acessa a partida.';
comment on column public.supermarket_members.role is 'admin: cuida dos membros daquela partida. player: joga. O global_admin nao precisa de linha para ver tudo.';

-- A chave primaria ja cobre (supermarket_id, ...); este indice cobre o outro sentido.
create index if not exists supermarket_members_user_id_idx
  on public.supermarket_members (user_id);

-- -------------------------------------------------------------
-- 3. updated_at automatico em supermarkets
--    Reaproveita public.set_updated_at(), criada em 001_auth.sql.
--    A definicao repetida abaixo e identica e nao danifica nada;
--    ela so garante que este arquivo rode sozinho.
-- -------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists supermarkets_set_updated_at on public.supermarkets;
create trigger supermarkets_set_updated_at
  before update on public.supermarkets
  for each row
  execute function public.set_updated_at();

-- -------------------------------------------------------------
-- 4. Fechar o acesso direto do banco pela API publica
--    O backend usa a chave secreta, que ignora o RLS.
--    anon e authenticated nao leem nem gravam estas tabelas.
-- -------------------------------------------------------------
alter table public.supermarkets        enable row level security;
alter table public.supermarket_members enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.supermarkets, public.supermarket_members from anon';
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.supermarkets, public.supermarket_members from authenticated';
  end if;
end;
$$;

commit;

-- =============================================================
-- 5. Conferencia (opcional)
-- =============================================================
-- select id, slug, name, status, created_at from public.supermarkets order by created_at;
-- select supermarket_id, user_id, role from public.supermarket_members;
--
-- Ver o SQL real de cada tabela:
-- select column_name, data_type, is_nullable, column_default
--   from information_schema.columns
--  where table_schema = 'public'
--    and table_name in ('supermarkets', 'supermarket_members')
--  order by table_name, ordinal_position;
