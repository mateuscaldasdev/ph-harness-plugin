// Banco no PC do cliente: um arquivo SQLite (~/.ph-harness/cerebro.db), aberto pelo próprio Node
// (node:sqlite, Node 22.13 ou mais novo). Sem Docker, sem servidor, sem instalar nada.
// Entende o mesmo pedaço da linguagem de filtros da API do servidor (PostgREST) que o cérebro usa:
//   select=a,b · col=eq.x · neq · gt · gte · lt · lte · like · ilike · in.(a,b) · is.null · not.is.null
//   order=a,b.desc · limit=N · on_conflict=col
// A API não apaga, e este também não: só ler, gravar, juntar e atualizar.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { NEGACAO } from './busca.mjs';

// node:sqlite ainda avisa que é experimental em algumas versões: o aviso sujaria a saída dos hooks
const emitir = process.emitWarning;
process.emitWarning = (aviso, ...resto) => (String(aviso?.message ?? aviso).includes('SQLite') ? undefined : emitir.call(process, aviso, ...resto));
const { DatabaseSync } = await import('node:sqlite').catch(() => {
  throw new Error(`o banco local precisa do Node 22.13 ou mais novo (este é o ${process.version}). Atualize em https://nodejs.org`);
});

const AGORA = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
const ESQUEMA = `
create table if not exists frente (id text primary key, descricao text not null);
create table if not exists projeto (id text primary key, nome text not null, resumo text not null default '{}', repositorio text unique);
create table if not exists decisao (id integer primary key autoincrement, projeto_id text not null references projeto(id), frente_id text references frente(id),
  quando text not null default (date('now')), quem text not null, decisao text not null, porque text);
create table if not exists preferencia (id integer primary key autoincrement, frente_id text references frente(id), regra text not null,
  origem text not null unique, resumo text, criado_em text not null default ${AGORA});
create table if not exists atividade (id text primary key, projeto_id text not null references projeto(id), frente_id text references frente(id),
  resultado text not null, skill text, pronto text not null default '[]',
  estado text not null default 'andando' check (estado in ('andando','pronta','bloqueada','cancelada')),
  tentativas integer not null default 0, criado_em text not null default ${AGORA}, fechado_em text);
create table if not exists verificacao (id integer primary key autoincrement, atividade_id text not null references atividade(id), regra text not null,
  passou integer not null, evidencia text, criado_em text not null default ${AGORA});
create table if not exists licao (id integer primary key autoincrement, frente_id text references frente(id), erro text not null, trava text not null,
  onde text not null, criado_em text not null default ${AGORA});
create table if not exists sessao (id integer primary key autoincrement, projeto_id text not null references projeto(id), resumo text not null,
  criado_em text not null default ${AGORA});
create table if not exists conhecimento (id integer primary key autoincrement, projeto_id text references projeto(id),
  tipo text not null check (tipo in ('projeto','referencia')), nome text not null, resumo text not null, texto text not null,
  origem text not null unique, atualizado_em text not null default ${AGORA});
create table if not exists skill (nome text primary key, descricao text not null, frente_id text references frente(id), corpo text not null,
  arquivos text not null default '{}', pronto text not null default '[]', lints text not null default '[]', recebe text not null default '[]',
  entrega text not null default '{}', origem text not null, licenca text, usos integer not null default 0, atualizado_em text not null default ${AGORA});
insert or ignore into frente (id, descricao) values ('back-end','APIs, banco, serviços'), ('front-end','telas e componentes'),
  ('ui-ux','desenho de experiência e interface'), ('postagem','redes sociais'), ('harness','o próprio cérebro');
create table if not exists perfil (chave text primary key, valor text not null, origem text not null, atualizado_em text not null default ${AGORA});
create table if not exists evento (id integer primary key autoincrement, quando text not null default ${AGORA}, sessao text, projeto_id text,
  atividade_id text, tipo text not null, nome text not null, passou integer, detalhe text not null default '{}');
create index if not exists evento_quando on evento (quando);
create table if not exists pedaco (id integer primary key autoincrement, chave text not null unique, origem text not null, projeto_id text,
  ordem integer not null, texto text not null, hash text not null, ativo integer not null default 1, criado_em text not null default ${AGORA});
create table if not exists ligacao (id integer primary key autoincrement, chave text not null unique, de text not null, para text not null,
  tipo text not null, peso real not null default 1, origem text, criado_em text not null default ${AGORA});
create index if not exists ligacao_de on ligacao (de);
create index if not exists ligacao_para on ligacao (para);
create table if not exists vetor (chave text primary key, modelo text not null, hash text not null, dados text not null,
  atualizado_em text not null default ${AGORA});
`;

// Memória 2.0 (igual a db/migrations/0007_memoria2.sql): colunas novas na preferência, só acrescenta
const COLUNAS_NOVAS = [
  ['preferencia', 'tipo', "text not null default 'faca' check (tipo in ('faca','nunca'))"],
  ['preferencia', 'projeto_id', 'text references projeto(id)'],
  ['preferencia', 'trava', 'text'],
  ['preferencia', 'substitui', 'integer references preferencia(id)'],
  ['preferencia', 'ativa', 'integer not null default 1'],
  // skill graph (0009): gatilhos próprios da skill
  ['skill', 'plugue', 'text'],
];
const migrar = (db) => {
  const novas = COLUNAS_NOVAS.filter(([t, c]) => !colunas(db, t).includes(c));
  for (const [t, c, def] of novas) db.exec(`alter table ${t} add column ${c} ${def}`);
  if (!novas.some(([, c]) => c === 'tipo')) return;
  // primeira vez: preferências que começam por nunca/não viram negativação, e a lição vira negativação
  const marcar = db.prepare("update preferencia set tipo = 'nunca' where id = ?");
  for (const p of db.prepare("select id, regra from preferencia where tipo = 'faca'").all()) if (NEGACAO.test(p.regra)) marcar.run(p.id);
  db.exec(`insert or ignore into preferencia (regra, origem, tipo, frente_id, trava)
    select 'Nunca: ' || erro, 'licao#' || id, 'nunca', frente_id, trava from licao`);
};

// colunas guardadas como texto JSON (jsonb no servidor) e como 0/1 (boolean no servidor)
const JSON_COL = { projeto: ['resumo'], atividade: ['pronto'], sessao: ['resumo'], skill: ['arquivos', 'pronto', 'lints', 'recebe', 'entrega'], evento: ['detalhe'] };
const BOOL_COL = { verificacao: ['passou'], evento: ['passou'], preferencia: ['ativa'], pedaco: ['ativo'] };
const CHAVE = { skill: 'nome', perfil: 'chave', pedaco: 'chave', ligacao: 'chave', vetor: 'chave' };

export const caminhoDoBanco = (ambiente = process.env) => ambiente.HARNESS_DB || join(homedir(), '.ph-harness', 'cerebro.db');

const abertos = new Map();
export const abrir = (arquivo = caminhoDoBanco()) => {
  if (abertos.has(arquivo)) return abertos.get(arquivo);
  if (arquivo !== ':memory:') mkdirSync(dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  // hooks podem abrir o banco ao mesmo tempo: espera em vez de falhar
  db.exec('pragma busy_timeout = 5000; pragma journal_mode = wal; pragma foreign_keys = on;');
  db.exec(ESQUEMA);
  migrar(db);
  abertos.set(arquivo, db);
  return db;
};

const colunas = (db, tabela) => db.prepare(`pragma table_info(${tabela})`).all().map((c) => c.name);

const nomeSeguro = (db, tabela, nome) => {
  if (!colunas(db, tabela).includes(nome)) throw new Error(`coluna desconhecida em ${tabela}: ${nome}`);
  return `"${nome}"`;
};

const paraBanco = (tabela, col, v) => {
  if (v === undefined) return null;
  if ((JSON_COL[tabela] ?? []).includes(col)) return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
};

const doBanco = (tabela, linha) => {
  const r = { ...linha };
  for (const c of JSON_COL[tabela] ?? []) if (typeof r[c] === 'string') r[c] = JSON.parse(r[c]);
  for (const c of BOOL_COL[tabela] ?? []) if (c in r && r[c] !== null) r[c] = Boolean(r[c]);
  return r;
};

const valorDoFiltro = (v) => {
  if (v === 'true') return 1;
  if (v === 'false') return 0;
  return v;
};

// "a=eq.1&order=id.desc&limit=5" -> partes do SQL
export const traduzirFiltro = (db, tabela, filtro = '') => {
  const onde = [];
  const valores = [];
  let select = '*';
  let ordem = '';
  let limite = '';
  let conflito = null;
  for (const par of String(filtro).replace(/^\?/, '').split('&').filter(Boolean)) {
    const i = par.indexOf('=');
    const chave = decodeURIComponent(par.slice(0, i));
    const valor = decodeURIComponent(par.slice(i + 1));
    if (chave === 'select') select = valor.split(',').map((c) => nomeSeguro(db, tabela, c.trim())).join(', ');
    else if (chave === 'order') {
      ordem = ` order by ${valor
        .split(',')
        .map((o) => {
          const [c, dir] = o.split('.');
          return `${nomeSeguro(db, tabela, c)} ${dir === 'desc' ? 'desc' : 'asc'}`;
        })
        .join(', ')}`;
    } else if (chave === 'limit') limite = ` limit ${Number.parseInt(valor, 10) || 0}`;
    else if (chave === 'on_conflict') conflito = nomeSeguro(db, tabela, valor);
    else {
      const col = nomeSeguro(db, tabela, chave);
      const nao = valor.startsWith('not.');
      const resto = nao ? valor.slice(4) : valor;
      const ponto = resto.indexOf('.');
      const op = resto.slice(0, ponto);
      const arg = resto.slice(ponto + 1);
      let expr;
      if (op === 'is') {
        if (arg !== 'null') throw new Error(`filtro não suportado: ${par}`);
        expr = `${col} is null`;
      } else if (op === 'in') {
        const itens = arg.replace(/^\(|\)$/g, '').split(',').filter((x) => x !== '');
        expr = itens.length ? `${col} in (${itens.map(() => '?').join(', ')})` : '0';
        valores.push(...itens.map(valorDoFiltro));
      } else {
        const sql = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'like' }[op];
        if (!sql) throw new Error(`filtro não suportado: ${par}`);
        expr = `${op === 'ilike' ? `lower(${col})` : col} ${sql} ${op === 'ilike' ? 'lower(?)' : '?'}`;
        valores.push(op.endsWith('like') ? arg.replaceAll('*', '%') : valorDoFiltro(arg));
      }
      onde.push(nao ? `not (${expr})` : expr);
    }
  }
  return { onde: onde.length ? ` where ${onde.join(' and ')}` : '', valores, select, ordem, limite, conflito };
};

const TABELAS = ['frente', 'projeto', 'decisao', 'preferencia', 'atividade', 'verificacao', 'licao', 'sessao', 'conhecimento', 'skill', 'perfil', 'evento', 'pedaco', 'ligacao', 'vetor'];

export const chamarLocal = (acao, tabela, { filtro = '', dados, arquivo } = {}) => {
  if (!TABELAS.includes(tabela)) throw new Error(`tabela desconhecida: ${tabela}`);
  const db = abrir(arquivo ?? caminhoDoBanco());
  const f = traduzirFiltro(db, tabela, filtro);
  const ler = (sql, valores) => db.prepare(sql).all(...valores).map((l) => doBanco(tabela, l));
  if (acao === 'ler') return ler(`select ${f.select} from ${tabela}${f.onde}${f.ordem}${f.limite}`, f.valores);
  if (acao === 'atualizar') {
    if (!f.onde) throw new Error('atualizar sem filtro mudaria a tabela inteira');
    const cols = Object.keys(dados ?? {});
    if (!cols.length) return [];
    const sets = cols.map((c) => `${nomeSeguro(db, tabela, c)} = ?`).join(', ');
    return ler(`update ${tabela} set ${sets}${f.onde} returning *`, [...cols.map((c) => paraBanco(tabela, c, dados[c])), ...f.valores]);
  }
  if (acao === 'gravar' || acao === 'juntar') {
    const linhas = Array.isArray(dados) ? dados : [dados];
    const saida = [];
    db.exec('begin');
    try {
      for (const linha of linhas) {
        const cols = Object.keys(linha);
        const nomes = cols.map((c) => nomeSeguro(db, tabela, c));
        let sql = `insert into ${tabela} (${nomes.join(', ')}) values (${cols.map(() => '?').join(', ')})`;
        if (acao === 'juntar') {
          const alvo = f.conflito ?? `"${CHAVE[tabela] ?? 'id'}"`;
          const outras = nomes.filter((n) => n !== alvo);
          sql += outras.length ? ` on conflict (${alvo}) do update set ${outras.map((n) => `${n} = excluded.${n}`).join(', ')}` : ` on conflict (${alvo}) do nothing`;
        }
        saida.push(...ler(`${sql} returning *`, cols.map((c) => paraBanco(tabela, c, linha[c]))));
      }
      db.exec('commit');
    } catch (e) {
      db.exec('rollback');
      throw e;
    }
    return saida;
  }
  throw new Error(`ação desconhecida: ${acao}`);
};
