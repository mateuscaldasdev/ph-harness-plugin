-- PH Harness: memória do cérebro. Aditiva e idempotente: rodar de novo atualiza sem perder nada.
-- A API pode ler, gravar e atualizar; nunca apagar.
create table if not exists frente (
  id text primary key,                 -- back-end, front-end, ui-ux, postagem...
  descricao text not null
);

create table if not exists projeto (
  id text primary key,
  nome text not null,
  resumo jsonb not null default '{}'   -- memória longa: spec, prd, feito, falta (estruturado)
);
-- nome do repositório git (remoto origin) que pertence ao projeto: liga a sessão ao projeto
alter table projeto add column if not exists repositorio text;
create unique index if not exists projeto_repositorio_unico on projeto (repositorio);

create table if not exists decisao (
  id bigserial primary key,
  projeto_id text not null references projeto(id),
  frente_id text references frente(id),
  quando date not null default current_date,
  quem text not null,
  decisao text not null,
  porque text
);

create table if not exists preferencia (
  id bigserial primary key,
  frente_id text references frente(id),
  regra text not null,
  origem text not null,
  criado_em timestamptz not null default now()
);
alter table preferencia add column if not exists resumo text;   -- uma linha, entra no início da sessão
create unique index if not exists preferencia_origem_unica on preferencia (origem);

create table if not exists atividade (
  id text primary key,
  projeto_id text not null references projeto(id),
  frente_id text references frente(id),
  resultado text not null,
  skill text,
  pronto jsonb not null default '[]',
  estado text not null default 'andando' check (estado in ('andando','pronta','bloqueada','cancelada')),
  tentativas int not null default 0,
  criado_em timestamptz not null default now(),
  fechado_em timestamptz
);

create table if not exists verificacao (
  id bigserial primary key,
  atividade_id text not null references atividade(id),
  regra text not null,
  passou boolean not null,
  evidencia text,
  criado_em timestamptz not null default now()
);

create table if not exists licao (
  id bigserial primary key,
  frente_id text references frente(id),
  erro text not null,
  trava text not null,
  onde text not null,
  criado_em timestamptz not null default now()
);

create table if not exists sessao (
  id bigserial primary key,
  projeto_id text not null references projeto(id),
  resumo jsonb not null,
  criado_em timestamptz not null default now()
);

-- fatos de projeto e referências (servidores, armadilhas). Nunca segredo.
create table if not exists conhecimento (
  id bigserial primary key,
  projeto_id text references projeto(id),
  tipo text not null check (tipo in ('projeto', 'referencia')),
  nome text not null,
  resumo text not null,
  texto text not null,
  origem text not null unique,
  atualizado_em timestamptz not null default now()
);

-- biblioteca: skills guardadas fora da instalação do Claude Code; entram no chat só quando a
-- atividade pede (cerebro skill <nome>). arquivos = {"caminho/relativo": "texto"} da pasta da skill.
create table if not exists skill (
  nome text primary key,
  descricao text not null,             -- quando usar (vai no catálogo, 1 linha)
  frente_id text references frente(id),
  corpo text not null,                 -- SKILL.md inteiro
  arquivos jsonb not null default '{}',
  pronto jsonb not null default '[]',  -- [{nome, cmd}] ({{SKILL}} = pasta da skill na atividade)
  lints jsonb not null default '[]',   -- [{regra, padrao?, min?, max?, maxCaracteres?, motivo}]
  recebe jsonb not null default '[]',  -- manifesto: o que a skill precisa antes de começar
  entrega jsonb not null default '{}', -- manifesto: {o_que, formato, arquivo, secoes?}; a prova é o pronto
  origem text not null,                -- nossa · absorvida de <onde>
  licenca text,
  usos int not null default 0,
  atualizado_em timestamptz not null default now()
);

-- banco instalado antes do manifesto
alter table skill add column if not exists recebe jsonb not null default '[]';
alter table skill add column if not exists entrega jsonb not null default '{}';

insert into frente (id, descricao) values
  ('back-end', 'APIs, banco, serviços'),
  ('front-end', 'telas e componentes'),
  ('ui-ux', 'desenho de experiência e interface'),
  ('postagem', 'redes sociais'),
  ('harness', 'o próprio cérebro')
on conflict (id) do nothing;

grant select, insert, update on all tables in schema public to harness_web;
grant usage on all sequences in schema public to harness_web;
notify pgrst, 'reload schema';
