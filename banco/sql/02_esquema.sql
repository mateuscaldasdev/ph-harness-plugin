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
-- skill graph: gatilhos próprios da skill (formato Gatilho → ação)
alter table skill add column if not exists plugue text;

insert into frente (id, descricao) values
  ('back-end', 'APIs, banco, serviços'),
  ('front-end', 'telas e componentes'),
  ('ui-ux', 'desenho de experiência e interface'),
  ('postagem', 'redes sociais'),
  ('harness', 'o próprio cérebro')
on conflict (id) do nothing;

-- Memória 2.0, 1ª entrega: preferência com tipo e alcance, negativação com trava, perfil e eventos.
-- Aditiva e idempotente: nada se apaga. Igual ao que banco-local.mjs faz no arquivo do PC.

-- preferência: faça ou nunca; alcance geral (frente e projeto nulos), por frente ou por projeto
alter table preferencia add column if not exists tipo text not null default 'faca';
alter table preferencia add column if not exists projeto_id text references projeto(id);
alter table preferencia add column if not exists trava text;          -- o que garante a negativação: lint:x · guarda:x · teste:arquivo
alter table preferencia add column if not exists substitui int references preferencia(id);
alter table preferencia add column if not exists ativa boolean not null default true;
do $$ begin
  alter table preferencia add constraint preferencia_tipo check (tipo in ('faca', 'nunca'));
exception when duplicate_object then null; end $$;

-- preferências antigas que começam por nunca/não viram negativação (ainda sem trava)
update preferencia set tipo = 'nunca'
 where tipo = 'faca' and regra ~* '^\s*(\d{2}/\d{2}\s*·\s*)?(nunca|não|nao|jamais)([^[:alnum:]_]|$)'
   and regra !~* '^\s*(\d{2}/\d{2}\s*·\s*)?(não|nao)\s+(existe|existem|há|ha|é|e|tem)([^[:alnum:]_]|$)';

-- lição vira negativação: o erro é a regra, a trava continua a trava
insert into preferencia (regra, origem, tipo, frente_id, trava)
select 'Nunca: ' || l.erro, 'licao#' || l.id, 'nunca', l.frente_id, l.trava
  from licao l
on conflict (origem) do nothing;

-- perfil: como falar com esta pessoa (aprendido com o uso, nunca perguntado em roteiro)
create table if not exists perfil (
  chave text primary key,
  valor text not null,
  origem text not null,
  atualizado_em timestamptz not null default now()
);

-- evento: tudo o que é conferido ou barrado, para medir e observar
create table if not exists evento (
  id bigserial primary key,
  quando timestamptz not null default now(),
  sessao text,
  projeto_id text,
  atividade_id text,
  tipo text not null,          -- trava · lint · prova · etapa · inspecao · correcao · comportamento
  nome text not null,
  passou boolean,
  detalhe jsonb not null default '{}'
);
create index if not exists evento_quando on evento (quando);

-- grafo: pedaços de arquivo, ligações entre registros e o sentido em números (vetor)
create table if not exists pedaco (
  id bigserial primary key,
  chave text not null unique,      -- origem#ordem
  origem text not null,            -- caminho do arquivo
  projeto_id text references projeto(id),
  ordem int not null,
  texto text not null,
  hash text not null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create table if not exists ligacao (
  id bigserial primary key,
  chave text not null unique,      -- de|tipo|para
  de text not null,                -- preferencia:12 · pedaco:4 · arquivo:src/app · conceito:dashboard
  para text not null,
  tipo text not null,              -- cita · nasceu-em · substitui · fala-de
  peso real not null default 1,
  origem text,
  criado_em timestamptz not null default now()
);
create index if not exists ligacao_de on ligacao (de);
create index if not exists ligacao_para on ligacao (para);
create table if not exists vetor (
  chave text primary key,          -- preferencia:12 · pedaco:4
  modelo text not null,
  hash text not null,              -- do texto vetorizado: mudou o texto, vetoriza de novo
  dados text not null,             -- float32 em base64
  atualizado_em timestamptz not null default now()
);

-- Memória curta e longa (0.18.0): plano começado, validade e arquivo. Aditiva e idempotente; igual ao banco-local.mjs.
-- visto_em: quando a busca entregou o registro por último · vale_ate: depois disso sai da busca
-- arquivado: tirado da busca pela revisão (nunca apagado)
alter table preferencia add column if not exists visto_em timestamptz;
alter table preferencia add column if not exists vale_ate date;
alter table preferencia add column if not exists arquivado boolean not null default false;
alter table decisao add column if not exists visto_em timestamptz;
alter table decisao add column if not exists vale_ate date;
alter table decisao add column if not exists arquivado boolean not null default false;
alter table decisao add column if not exists origem text;
alter table decisao add column if not exists substitui bigint references decisao(id);   -- decisão trocada por outra (a revisão pergunta)
create unique index if not exists decisao_origem_unica on decisao (origem);
alter table conhecimento add column if not exists visto_em timestamptz;
alter table conhecimento add column if not exists vale_ate date;
alter table conhecimento add column if not exists arquivado boolean not null default false;

-- plano começado: entra no início do chat enquanto não estiver feito nem arquivado
create table if not exists plano (
  id bigserial primary key,
  projeto_id text references projeto(id),
  titulo text not null,
  nota text,
  estado text not null default 'andando' check (estado in ('andando', 'parado', 'feito', 'arquivado')),
  origem text not null unique,         -- plano:<projeto>:<titulo em slug>: o mesmo plano atualiza, não duplica
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  visto_em timestamptz
);

grant select, insert, update on all tables in schema public to harness_web;
grant usage on all sequences in schema public to harness_web;
notify pgrst, 'reload schema';
