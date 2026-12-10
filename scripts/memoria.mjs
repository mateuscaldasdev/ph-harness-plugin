// Memória do banco por pasta: a largada leva só as negativações; o resumo (preferências gerais, perfil,
// última sessão, planos começados, onde ler decisões) sai sob demanda pelo `cerebro memoria`.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { chamar } from './cerebro.mjs';
import { marcarVistos, tipoDe, valendo } from './busca.mjs';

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
// plano começado: entra enquanto não estiver feito nem arquivado (parado aparece marcado)
export const textoDosPlanos = (planos = []) => {
  const abertos = planos.filter((p) => p.estado === 'andando' || p.estado === 'parado');
  return abertos.length ? ['  planos começados:', ...abertos.map((p) => `  - #${p.id} ${corta(p.titulo, 120)}${p.estado === 'parado' ? ' (parado)' : ''}${p.nota ? `: ${corta(p.nota, 120)}` : ''}`)] : [];
};

const resumoDoProjeto = ({ projeto, sessao, planos }, cerebro) => [
  `Projeto ${projeto}.${sessao ? ` Última sessão: ${corta(JSON.stringify(sessao.resumo), 220)}` : ''}`,
  ...textoDosPlanos(planos),
  `  decisões: node "${cerebro}" ler decisao "projeto_id=eq.${projeto}&order=id.desc&limit=10" · conhecimento: ler conhecimento "select=id,nome,resumo&projeto_id=eq.${projeto}"`,
];

// geral = sem frente e sem projeto; inativa, substituída, arquivada ou vencida não entra. Negativação primeiro.
export const gerais = (preferencias) => {
  const substituidas = new Set(preferencias.map((p) => p.substitui).filter(Boolean));
  const validas = preferencias.filter(
    (p) => !p.frente_id && !p.projeto_id && p.ativa !== false && p.ativa !== 0 && valendo(p) && !substituidas.has(p.id) && !String(p.resumo ?? '').startsWith('(antiga'),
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
  const [sessoes, planos] = await Promise.all([
    chamar('ler', 'sessao', { filtro: `select=resumo&projeto_id=eq.${projeto}&order=id.desc&limit=1` }),
    // banco sem a tabela plano ainda (migração 0010 por aplicar): sem planos, sem erro
    chamar('ler', 'plano', { filtro: `projeto_id=eq.${encodeURIComponent(projeto)}&estado=in.(andando,parado)&order=id` }).catch(() => []),
  ]);
  return { projeto, sessao: sessoes[0] ?? null, planos };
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
  const preferencias = gerais(todas);
  const lidos = await Promise.all(projetos.map(lerProjeto));
  // foram lidas (cerebro memoria): contam como vistas (a revisão não as dá por sem uso)
  await marcarVistos([...preferencias.map((p) => `preferencia:${p.id}`), ...lidos.flatMap((p) => p.planos.map((x) => `plano:${x.id}`))], chamar);
  return { preferencias, perfil, projetos: lidos };
};

// largada: só as negativações gerais, uma linha curta cada; o resto vem pela skill cérebro
export const textoDasNegativacoes = (preferencias) => {
  const nunca = gerais(preferencias).filter((p) => tipoDe(p) === 'nunca');
  return nunca.length ? ['Nunca (valem sempre):', ...nunca.map((p) => `- ${corta(p.resumo ?? p.regra, 110)}`)].join('\n') : '';
};

export const lerNegativacoes = async () => {
  const todas = await chamar('ler', 'preferencia', { filtro: 'frente_id=is.null&order=id' });
  await marcarVistos(gerais(todas).filter((p) => tipoDe(p) === 'nunca').map((p) => `preferencia:${p.id}`), chamar);
  return textoDasNegativacoes(todas);
};
