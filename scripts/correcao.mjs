#!/usr/bin/env node
// Correção do usuário vira negativação com trava, e preferência dita vira preferência no banco, nunca só texto.
// O hook de leitura marca (arquivo por sessão em ~/.ph-harness); o de fechamento não deixa o turno acabar
// com marca aberta. Fecha a marca: negar (regra "nunca" com trava), preferir (regra "faça") ou dispensar
// (não era, com motivo).
//   node correcao.mjs negar '{"regra":"...","trava":"...","frente_id":"...","projeto_id":"..."}'
//   node correcao.mjs preferir '{"regra":"...","frente_id":"...","projeto_id":"...","substitui":<id>}'
//   node correcao.mjs dispensar "<motivo>" [sessao] [correcao|preferencia]
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registrar } from './evento.mjs';

export const pasta = (casa = process.env.HARNESS_CASA || join(homedir(), '.ph-harness')) => casa;
export const TIPOS = ['correcao', 'preferencia'];
const arquivo = (sessao, casa, tipo = 'correcao') => join(pasta(casa), `${tipo}-${String(sessao).replace(/[^\w-]/g, '')}.json`);

export const ehCorrecao = (mensagem, padroes = []) => {
  const texto = String(mensagem ?? '');
  // palavra inteira e começo de frase: "separe de" não é "pare de"; "o timer para de mudar" fala do timer, não de mim
  const achado = padroes.map((p) => texto.match(new RegExp(`(?:^|[.!?;:,]\\s*)((?:${p}))(?![\\p{L}\\p{N}])`, 'iu'))).find(Boolean);
  return achado ? achado[1] : null;
};

export const marcar = (sessao, trecho, casa, tipo = 'correcao') => {
  mkdirSync(pasta(casa), { recursive: true });
  writeFileSync(arquivo(sessao, casa, tipo), JSON.stringify({ sessao, tipo, quando: new Date().toISOString(), trecho, bloqueios: 0 }));
};

export const marca = (sessao, casa, tipo = 'correcao') => {
  const arq = arquivo(sessao, casa, tipo);
  try {
    return existsSync(arq) ? { tipo, ...JSON.parse(readFileSync(arq, 'utf8')) } : null;
  } catch {
    return null;
  }
};

export const contarBloqueio = (sessao, casa, tipo = 'correcao') => {
  const atual = marca(sessao, casa, tipo);
  if (!atual) return 0;
  const bloqueios = (atual.bloqueios ?? 0) + 1;
  writeFileSync(arquivo(sessao, casa, tipo), JSON.stringify({ ...atual, bloqueios }));
  return bloqueios;
};

export const limpar = (sessao, casa, tipo = 'correcao') => rmSync(arquivo(sessao, casa, tipo), { force: true });

// o comando roda fora do hook, sem saber a sessão: fecha a marca mais recente
export const ultimaMarca = (casa, tipos = ['correcao']) => {
  if (!existsSync(pasta(casa))) return null;
  const [maisNova] = readdirSync(pasta(casa))
    .map((n) => ({ n, tipo: tipos.find((t) => n.startsWith(`${t}-`) && n.endsWith('.json')) }))
    .filter((x) => x.tipo)
    .map((x) => ({ ...x, t: statSync(join(pasta(casa), x.n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return maisNova ? marca(maisNova.n.slice(maisNova.tipo.length + 1, -5), casa, maisNova.tipo) : null;
};
// a marca aberta desta sessão (do tipo pedido, ou a primeira que houver) ou, sem sessão, a mais recente
const aberta = (sessao, casa, tipo) => {
  const tipos = tipo ? [tipo] : TIPOS;
  if (!sessao) return ultimaMarca(casa, tipos);
  return tipos.map((t) => marca(sessao, casa, t)).find(Boolean) ?? null;
};

const ligarNoGrafo = async (linha, sessao, substitui, { chamar, casa }) => {
  if (!linha?.id) return;
  try {
    const { lerSessao } = await import('./sessao-memoria.mjs');
    const { ligar, ligarAosArquivos } = await import('./grafo.mjs');
    const no = `preferencia:${linha.id}`;
    if (sessao) await ligarAosArquivos(no, lerSessao(sessao, casa).arquivos, { chamar });
    if (substitui) await ligar({ de: no, para: `preferencia:${substitui}`, tipo: 'substitui' }, { chamar, origem: 'preferir' });
  } catch {
    // grafo é extra: a regra já está gravada
  }
};

export const negar = async (dados, { chamar, casa, agora = new Date() } = {}) => {
  const { regra, trava, frente_id = null, projeto_id = null, sessao = null } = dados ?? {};
  if (!regra || !trava) throw new Error('negativação precisa de "regra" e de "trava" (o que impede de repetir: regra no harness.config.json, lint da skill ou teste)');
  const gravar = chamar ?? (await import('./cerebro.mjs')).chamar;
  // com a sessão (o hook passa), fecha a marca dela; sem, a mais recente
  const marcaAberta = aberta(sessao, casa, 'correcao');
  const origem = `correcao ${marcaAberta?.sessao ?? 'manual'} ${agora.toISOString()}`;
  const texto = /^\s*nunca\b/i.test(regra) ? regra : `Nunca: ${regra}`;
  try {
    const [linha] = await gravar('gravar', 'preferencia', { dados: { regra: texto, trava, tipo: 'nunca', frente_id, projeto_id, origem } });
    await ligarNoGrafo(linha, marcaAberta?.sessao ?? sessao, null, { chamar: gravar, casa });
  } catch {
    // banco ainda sem as colunas novas (0007 não aplicada): grava no formato antigo, sem perder a trava
    await gravar('gravar', 'preferencia', { dados: { regra: texto, frente_id, origem } });
    await gravar('gravar', 'licao', { dados: { erro: regra, trava, onde: origem } });
  }
  if (marcaAberta) limpar(marcaAberta.sessao, casa, 'correcao');
  await registrar({ tipo: 'correcao', nome: 'negativação gravada', passou: true, sessao: marcaAberta?.sessao ?? null, detalhe: { regra: texto, trava, trecho: marcaAberta?.trecho ?? null } }, { chamar: gravar });
  return texto;
};

// preferência dita pelo usuário: grava na hora (faça), com alcance; a que troca uma antiga aponta para ela
export const preferir = async (dados, { chamar, casa, agora = new Date() } = {}) => {
  const { regra, frente_id = null, projeto_id = null, substitui = null, sessao = null } = dados ?? {};
  if (!String(regra ?? '').trim()) throw new Error('preferência precisa de "regra"');
  const gravar = chamar ?? (await import('./cerebro.mjs')).chamar;
  const marcaAberta = aberta(sessao, casa, 'preferencia');
  const origem = `preferencia ${marcaAberta?.sessao ?? 'manual'} ${agora.toISOString()}`;
  const [linha] = await gravar('gravar', 'preferencia', { dados: { regra, tipo: 'faca', frente_id, projeto_id, substitui, origem } });
  if (substitui) await gravar('atualizar', 'preferencia', { filtro: `id=eq.${substitui}`, dados: { ativa: false } });
  await ligarNoGrafo(linha, marcaAberta?.sessao ?? sessao, substitui, { chamar: gravar, casa });
  if (marcaAberta) limpar(marcaAberta.sessao, casa, 'preferencia');
  await registrar({ tipo: 'preferencia', nome: 'preferência gravada', passou: true, sessao: marcaAberta?.sessao ?? null, detalhe: { id: linha?.id ?? null, regra, trecho: marcaAberta?.trecho ?? null } }, { chamar: gravar });
  return linha ?? { regra };
};

export const dispensar = async (motivo, { chamar, casa, sessao = null, tipo = null } = {}) => {
  if (!String(motivo ?? '').trim()) throw new Error('dispensar precisa do motivo (por que não era correção nem preferência)');
  const marcaAberta = aberta(sessao, casa, tipo);
  if (!marcaAberta) return false;
  limpar(marcaAberta.sessao, casa, marcaAberta.tipo);
  await registrar({ tipo: marcaAberta.tipo, nome: `${marcaAberta.tipo === 'preferencia' ? 'preferência' : 'correção'} dispensada`, passou: true, sessao: marcaAberta.sessao, detalhe: { motivo, trecho: marcaAberta.trecho } }, { chamar });
  return true;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [acao, arg, sessao, tipo] = process.argv.slice(2);
  try {
    if (acao === 'negar') process.stdout.write(`gravada: ${await negar(JSON.parse(arg ?? '{}'))}\n`);
    else if (acao === 'preferir') process.stdout.write(`gravada: #${(await preferir(JSON.parse(arg ?? '{}'))).id ?? '?'}\n`);
    else if (acao === 'dispensar') process.stdout.write((await dispensar(arg, { sessao, tipo })) ? 'dispensada\n' : 'nenhuma marca aberta\n');
    else throw new Error(`uso: node correcao.mjs negar '<json>' | preferir '<json>' | dispensar "<motivo>" [sessao] [tipo]`);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
