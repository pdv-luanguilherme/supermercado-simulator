-- =============================================================
-- Supermercado Simulator - Etapa 1: Autenticacao
-- Arquivo: sql/001_auth.sql
-- Banco: Supabase PostgreSQL
--
-- Como executar:
--   1. Abra o Supabase > SQL Editor.
--   2. Cole todo este arquivo e execute.
--   3. No fim do arquivo, execute o comando create_global_admin
--      com o seu usuario e a sua senha inicial.
--
-- O que este arquivo cria:
--   - Schema extensions, com pgcrypto (hash de senha) e citext
--     (usuario sem diferenca entre maiusculas e minusculas).
--   - Tabela public.users     (contas)
--   - Tabela public.sessions  (sessoes de login)
--   - Funcoes de apoio e funcao para criar o Administrador Global.
--
-- Nada de partidas, produtos, estoque, banco ou vendas.
--
-- Padrao seguido neste arquivo:
--   As extensoes ficam no schema "extensions" (padrao do Supabase) e
--   todos os objetos delas sao chamados com o nome qualificado. Assim
--   o resultado nao depende do search_path de quem executa.
-- =============================================================

begin;

-- -------------------------------------------------------------
-- 0. Extensoes no schema "extensions"
-- -------------------------------------------------------------
create schema if not exists extensions;

-- pgcrypto: crypt() e gen_salt() para o hash bcrypt das senhas.
create extension if not exists pgcrypto with schema extensions;

-- citext: o nome de usuario nao diferencia maiusculas de minusculas.
create extension if not exists citext with schema extensions;

-- -------------------------------------------------------------
-- 1. users: uma conta por pessoa, compartilhada entre as apps
-- -------------------------------------------------------------
create table if not exists public.users (
  id                    uuid primary key default gen_random_uuid(),
  username              extensions.citext not null unique,
  password_hash         text        not null,
  role                  text        not null default 'user',
  status                text        not null default 'active',
  must_change_password  boolean     not null default false,
  password_changed_at   timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  created_by            uuid        references public.users (id) on delete set null,

  constraint users_role_check
    check (role in ('global_admin', 'user')),
  constraint users_status_check
    check (status in ('active', 'blocked')),
  constraint users_username_format_check
    check (username::text ~ '^[a-zA-Z0-9._-]{3,32}$'),
  constraint users_password_hash_check
    check (password_hash ~ '^\$2[aby]\$')
);

comment on table  public.users is 'Contas de acesso. Uma conta por pessoa, usada por todas as aplicacoes.';
comment on column public.users.username is 'Nome de usuario unico (extensions.citext). Nao diferencia maiusculas de minusculas.';
comment on column public.users.password_hash is 'Hash bcrypt gerado por extensions.crypt(). Nunca guardar senha em texto puro.';
comment on column public.users.role is 'global_admin: Administrador Global. user: usuario comum.';
comment on column public.users.status is 'active: pode entrar. blocked: login negado.';

-- -------------------------------------------------------------
-- 2. sessions: sessoes de login
--    Guarda apenas o hash SHA-256 do token do cookie.
-- -------------------------------------------------------------
create table if not exists public.sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid        not null references public.users (id) on delete cascade,
  token_hash    text        not null unique,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  last_seen_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  ip            inet,
  user_agent    text
);

comment on table  public.sessions is 'Sessoes ativas. O cookie guarda o token; aqui fica so o hash SHA-256.';
comment on column public.sessions.token_hash is 'SHA-256 (hex) do token do cookie. O token em si nunca e gravado.';

create index if not exists sessions_user_id_idx    on public.sessions (user_id);
create index if not exists sessions_expires_at_idx on public.sessions (expires_at);

-- -------------------------------------------------------------
-- 3. updated_at automatico em users
--    search_path vazio: a funcao nao procura objetos por nome solto.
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

drop trigger if exists users_set_updated_at on public.users;
create trigger users_set_updated_at
  before update on public.users
  for each row
  execute function public.set_updated_at();

-- -------------------------------------------------------------
-- 4. Criar o Administrador Global
--    Uso: select public.create_global_admin('admin', 'SuaSenhaForte123!');
--
--    A senha e convertida em hash bcrypt (custo 12) dentro do banco,
--    por extensions.crypt(). O hash e compativel com bcryptjs no Node,
--    entao o backend valida o login sem outra biblioteca no banco.
--
--    security definer + search_path = '' :
--      a funcao roda com os poderes do dono e resolve cada objeto
--      pelo nome qualificado. Ninguem consegue plantar uma tabela ou
--      funcao falsa em outro schema para desviar a execucao.
-- -------------------------------------------------------------
create or replace function public.create_global_admin(
  p_username text,
  p_password text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id       uuid;
  v_username text := lower(btrim(p_username));
begin
  if v_username is null or v_username !~ '^[a-z0-9._-]{3,32}$' then
    raise exception 'Nome de usuario invalido. Use 3 a 32 caracteres: letras, numeros, ponto, hifen ou sublinhado.';
  end if;

  if p_password is null or length(p_password) < 12 then
    raise exception 'A senha inicial deve ter pelo menos 12 caracteres.';
  end if;

  if exists (
    select 1
      from public.users
     where username = v_username::extensions.citext
  ) then
    raise exception 'O nome de usuario "%" ja existe.', v_username;
  end if;

  insert into public.users (
    username,
    password_hash,
    role,
    status,
    must_change_password,
    password_changed_at
  )
  values (
    v_username::extensions.citext,
    extensions.crypt(p_password, extensions.gen_salt('bf', 12)),
    'global_admin',
    'active',
    false,
    now()
  )
  returning id into v_id;

  raise notice 'Administrador Global "%" criado com id %.', v_username, v_id;
  return v_id;
end;
$$;

-- -------------------------------------------------------------
-- 5. Permissoes da funcao administrativa
--    Por padrao o PostgreSQL da EXECUTE a PUBLIC. Retiramos isso.
--    A API publica do Supabase (anon, authenticated) nao pode chamar.
--    O dono da funcao (postgres, dono do banco) mantem a EXECUTE, por
--    isso a criacao inicial funciona pelo SQL Editor.
-- -------------------------------------------------------------
revoke all on function public.create_global_admin(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.create_global_admin(text, text) from anon';
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.create_global_admin(text, text) from authenticated';
  end if;

  -- Garante a EXECUTE para o dono do banco no SQL Editor.
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    execute 'grant execute on function public.create_global_admin(text, text) to postgres';
  end if;
end;
$$;

-- -------------------------------------------------------------
-- 6. Fechar o acesso direto do banco pela API publica
--    O backend usa a chave de servico, que ignora o RLS.
--    anon e authenticated nao leem users nem sessions.
-- -------------------------------------------------------------
alter table public.users    enable row level security;
alter table public.sessions enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.users, public.sessions from anon';
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.users, public.sessions from authenticated';
  end if;
end;
$$;

commit;

-- =============================================================
-- 7. Criar o primeiro Administrador Global (exemplo)
--
--    Troque o usuario e a senha antes de executar.
--    Requisitos: usuario min. 3 caracteres, senha min. 12.
-- =============================================================
-- select public.create_global_admin('admin', 'TroqueEstaSenha123!');

-- Conferencia (nao mostra o hash completo):
-- select username, role, status, created_at from public.users;

-- Conferencia das permissoes da funcao (so o dono deve aparecer):
-- select p.proacl from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and p.proname = 'create_global_admin';
