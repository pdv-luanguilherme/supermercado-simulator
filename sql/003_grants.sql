-- Permissoes das tabelas de partidas para o backend (chave secreta = service_role).
-- Execute somente se a API responder erro de permissao (42501).
-- Nao recria tabelas nem apaga dados. Pode rodar mais de uma vez.
-- Motivo: o Supabase deixou de conceder acesso automatico a tabelas novas.
grant select, insert, update, delete
  on table public.supermarkets, public.supermarket_members
  to service_role;
