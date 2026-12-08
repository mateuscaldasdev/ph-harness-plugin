// Resumo da memória do banco para o início da sessão: preferências gerais (sem frente),
// índice do que se sabe do projeto, últimas decisões e a última sessão. O texto inteiro fica no banco.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { chamar } from './cerebro.mjs';
import { tipoDe } from './busca.mjs';

const corta = (t, n = 160) => {
  const linha = String(t ?? '').split('\n').find((l) => l.trim()) ?? '';
  return linha.length > n ? `${linha.slice(0, n - 1)}…` : linha;
};

// nome do repositório (remoto origin) ou, sem git, o nome da pasta
export const nomeDoRepo = (dir) => {
  try {
    const url = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return basename(url.trim()).replace(/\.git$/, '');
  } catch {
    return basename(dir);
  }
};

// projeto do banco a partir do nome do repositório
export const projetoDoRepo = (dir, mapa = {}) => mapa[nomeDoRepo(dir)] ?? null;

// pasta de trabalho sem projeto: nasce um, com o nome dela, para a sessão e as atividades terem onde
// ficar. Nunca na pasta do usuário nem na raiz do disco (lugar de tudo, não de um trabalho).
export const ligarPasta = async (dir, casa = homedir()) => {
  const nome = nomeDoRepo(dir);
  if (resolve(dir) === resolve(casa) || resolve(dir) === resolve(dir, '..') || !nome) return null;
  const id = nome.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || null;
  if (!id) return null;
  const [existe] = await chamar('ler', 'projeto', { filtro: `select=id,repositorio&id=eq.${encodeURIComponent(id)}` });
  if (existe) {
    if (!existe.repositorio) await chamar('atualizar', 'projeto', { filtro: `id=eq.${encodeURIComponent(id)}`, dados: { repositorio: nome } });
    return existe.repositorio && existe.repositorio !== nome ? null : id;
  }
  await chamar('gravar', 'projeto', { dados: { id, nome, repositorio: nome } });
  return id;
};

// Sessão na nuvem com vários repositórios abre na pasta acima deles: aí valem os projetos das subpastas.
export const projetosDaPasta = (dir, mapa = {}) => {
  const proprio = projetoDoRepo(dir, mapa);
  if (proprio || existsSync(join(dir, '.git'))) return proprio ? [proprio] : [];
  const subs = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, '.git')))
    .map((d) => projetoDoRepo(join(dir, d.name), mapa))
    .filter(Boolean);
  return [...new Set(subs)];
};

// por projeto, só a última sessão e onde ler o resto: decisões e conhecimento entram sob demanda
const resumoDoProjeto = ({ projeto, sessao }, cerebro) => [
  `Projeto ${projeto}.${sessao ? ` Última sessão: ${corta(JSON.stringify(sessao.resumo), 220)}` : ''}`,
  `  decisões: node "${cerebro}" ler decisao "projeto_id=eq.${projeto}&order=id.desc&limit=10" · conhecimento: ler conhecimento "select=id,nome,resumo&projeto_id=eq.${projeto}"`,
];

// geral = sem frente e sem projeto; inativa ou substituída não entra. Negativação primeiro.
export const gerais = (preferencias) => {
  const substituidas = new Set(preferencias.map((p) => p.substitui).filter(Boolean));
  const validas = preferencias.filter(
    (p) => !p.frente_id && !p.projeto_id && p.ativa !== false && p.ativa !== 0 && !substituidas.has(p.id) && !String(p.resumo ?? '').startsWith('(antiga'),
  );
  return [...validas.filter((p) => tipoDe(p) === 'nunca'), ...validas.filter((p) => tipoDe(p) !== 'nunca')];
};

export const montarResumo = ({ preferencias, projetos, perfil = [] }, cerebro) => {
  const partes = ['## Memória (o resto está no banco; leia quando a atividade pedir)'];
  if (perfil.length) partes.push('Perfil (como falar com esta pessoa):', ...perfil.map((p) => `- ${p.chave}: ${corta(p.valor, 160)}`));
  const nunca = preferencias.filter((p) => tipoDe(p) === 'nunca');
  if (nunca.length) partes.push('Nunca (negativações; valem sempre):', ...nunca.map((p) => `- ${corta(p.resumo ?? p.regra, 110)}`));
  partes.push('Preferências (valem sempre):');
  for (const p of preferencias.filter((x) => tipoDe(x) !== 'nunca')) partes.push(`- ${corta(p.resumo ?? p.regra, 110)}`);
  partes.push('As de frente e de projeto chegam a cada mensagem, pelo hook, conforme o assunto.');
  if (!projetos.length) {
    partes.push('', `Nenhum repositório desta pasta está ligado a um projeto: só as preferências acima. Para ligar: node "${cerebro}" projeto <id> <repositorio>.`);
    return partes.join('\n');
  }
  partes.push('');
  for (const p of projetos) partes.push(...resumoDoProjeto(p, cerebro));
  return partes.join('\n');
};

const lerProjeto = async (projeto) => {
  const sessoes = await chamar('ler', 'sessao', { filtro: `select=resumo&projeto_id=eq.${projeto}&order=id.desc&limit=1` });
  return { projeto, sessao: sessoes[0] ?? null };
};

// repositório -> projeto, gravado no banco (cerebro projeto <id> <repositorio>)
export const lerMapa = async () =>
  Object.fromEntries((await chamar('ler', 'projeto', { filtro: 'select=id,repositorio&repositorio=not.is.null' })).map((p) => [p.repositorio, p.id]));

// perfil some sem erro se o banco ainda não tem a tabela (migração 0007 por aplicar)
export const lerMemoria = async (projetos) => {
  const [todas, perfil] = await Promise.all([
    chamar('ler', 'preferencia', { filtro: 'frente_id=is.null&order=id' }),
    chamar('ler', 'perfil', { filtro: 'order=chave' }).catch(() => []),
  ]);
  return { preferencias: gerais(todas), perfil, projetos: await Promise.all(projetos.map(lerProjeto)) };
};
