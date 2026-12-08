#!/usr/bin/env node
// Correção do usuário vira negativação com trava, nunca só texto. O hook de leitura marca a correção
// (arquivo por sessão em ~/.ph-harness); o hook de fechamento não deixa o turno acabar com a marca aberta.
// Fecha a marca: negar (grava a regra "nunca" com a trava) ou dispensar (não era correção, com motivo).
//   node correcao.mjs negar '{"regra":"...","trava":"...","frente_id":"...","projeto_id":"..."}'
//   node correcao.mjs dispensar "<motivo>" [sessao]
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registrar } from './evento.mjs';

export const pasta = (casa = process.env.HARNESS_CASA || join(homedir(), '.ph-harness')) => casa;
const arquivo = (sessao, casa) => join(pasta(casa), `correcao-${String(sessao).replace(/[^\w-]/g, '')}.json`);

export const ehCorrecao = (mensagem, padroes = []) => {
  const texto = String(mensagem ?? '');
  // palavra inteira e começo de frase: "separe de" não é "pare de"; "o timer para de mudar" fala do timer, não de mim
  const achado = padroes.map((p) => texto.match(new RegExp(`(?:^|[.!?;:,]\\s*)((?:${p}))(?![\\p{L}\\p{N}])`, 'iu'))).find(Boolean);
  return achado ? achado[1] : null;
};

export const marcar = (sessao, trecho, casa) => {
  mkdirSync(pasta(casa), { recursive: true });
  writeFileSync(arquivo(sessao, casa), JSON.stringify({ sessao, quando: new Date().toISOString(), trecho, bloqueios: 0 }));
};

export const marca = (sessao, casa) => {
  const arq = arquivo(sessao, casa);
  try {
    return existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : null;
  } catch {
    return null;
  }
};

export const contarBloqueio = (sessao, casa) => {
  const atual = marca(sessao, casa);
  if (!atual) return 0;
  const bloqueios = (atual.bloqueios ?? 0) + 1;
  writeFileSync(arquivo(sessao, casa), JSON.stringify({ ...atual, bloqueios }));
  return bloqueios;
};

export const limpar = (sessao, casa) => rmSync(arquivo(sessao, casa), { force: true });

// o comando roda fora do hook, sem saber a sessão: fecha a marca mais recente
export const ultimaMarca = (casa) => {
  if (!existsSync(pasta(casa))) return null;
  const [maisNova] = readdirSync(pasta(casa))
    .filter((n) => /^correcao-.+\.json$/.test(n))
    .map((n) => ({ n, t: statSync(join(pasta(casa), n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return maisNova ? marca(maisNova.n.slice(9, -5), casa) : null;
};

export const negar = async (dados, { chamar, casa, agora = new Date() } = {}) => {
  const { regra, trava, frente_id = null, projeto_id = null, sessao = null } = dados ?? {};
  if (!regra || !trava) throw new Error('negativação precisa de "regra" e de "trava" (o que impede de repetir: regra no harness.config.json, lint da skill ou teste)');
  const gravar = chamar ?? (await import('./cerebro.mjs')).chamar;
  // com a sessão (o hook passa), fecha a marca dela; sem, a mais recente
  const aberta = sessao ? marca(sessao, casa) : ultimaMarca(casa);
  const origem = `correcao ${aberta?.sessao ?? 'manual'} ${agora.toISOString()}`;
  const texto = /^\s*nunca\b/i.test(regra) ? regra : `Nunca: ${regra}`;
  try {
    await gravar('gravar', 'preferencia', { dados: { regra: texto, trava, tipo: 'nunca', frente_id, projeto_id, origem } });
  } catch {
    // banco ainda sem as colunas novas (0007 não aplicada): grava no formato antigo, sem perder a trava
    await gravar('gravar', 'preferencia', { dados: { regra: texto, frente_id, origem } });
    await gravar('gravar', 'licao', { dados: { erro: regra, trava, onde: origem } });
  }
  if (aberta) limpar(aberta.sessao, casa);
  await registrar({ tipo: 'correcao', nome: 'negativação gravada', passou: true, sessao: aberta?.sessao ?? null, detalhe: { regra: texto, trava, trecho: aberta?.trecho ?? null } }, { chamar: gravar });
  return texto;
};

export const dispensar = async (motivo, { chamar, casa, sessao = null } = {}) => {
  if (!String(motivo ?? '').trim()) throw new Error('dispensar precisa do motivo (por que não era correção)');
  const aberta = sessao ? marca(sessao, casa) : ultimaMarca(casa);
  if (!aberta) return false;
  limpar(aberta.sessao, casa);
  await registrar({ tipo: 'correcao', nome: 'correção dispensada', passou: true, sessao: aberta.sessao, detalhe: { motivo, trecho: aberta.trecho } }, { chamar });
  return true;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [acao, arg, sessao] = process.argv.slice(2);
  try {
    if (acao === 'negar') process.stdout.write(`gravada: ${await negar(JSON.parse(arg ?? '{}'))}\n`);
    else if (acao === 'dispensar') process.stdout.write((await dispensar(arg, { sessao })) ? 'dispensada\n' : 'nenhuma correção aberta\n');
    else throw new Error(`uso: node correcao.mjs negar '<json>' | dispensar "<motivo>"`);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
