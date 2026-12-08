-- Papéis da API (PostgREST). Idempotente. A senha do authenticator vem do instalador (-v senha=...).
-- Sem papel anônimo: toda chamada precisa do token assinado com o segredo do próprio usuário.
do $$
begin
  if not exists (select from pg_roles where rolname = 'harness_web') then
    create role harness_web nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit;
  end if;
end $$;

alter role authenticator password :'senha';
grant harness_web to authenticator;
grant usage on schema public to harness_web;
