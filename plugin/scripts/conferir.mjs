#!/usr/bin/env node
// Conferidor das provas do manifesto: uma linha de comando curta, igual em Windows, Mac e Linux.
//   node conferir.mjs <arquivo-ou-pasta> [--secoes "A,B"] [--min-caracteres N] [--max-caracteres N]
//        [--tem "regex"] [--sem "regex"] [--maximo "N:regex"] [--arquivos N] [--ext png]
// Arquivo: confere seções (linha que começa pelo nome, com ou sem # ou **), tamanho e padrões.
// Pasta: confere quantos arquivos tem (com --ext, só os dessa extensão).
// Sai 0 com "ok"; sai 1 com uma linha por falha.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const contarArquivos = (pasta, ext) =>
  readdirSync(pasta, { withFileTypes: true }).reduce((n, d) => {
    if (d.isDirectory()) return n + contarArquivos(join(pasta, d.name), ext);
    return n + (!ext || d.name.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? 1 : 0);
  }, 0);

export const conferirTexto = (texto, o = {}) => {
  const falhas = [];
  for (const s of (o.secoes ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (!new RegExp(`^\\s*(#{1,6}\\s*|\\*\\*)?${escapar(s)}`, 'imu').test(texto)) falhas.push(`falta a seção "${s}"`);
  }
  if (o.minCaracteres && texto.trim().length < o.minCaracteres) falhas.push(`curto demais: ${texto.trim().length} caracteres (mínimo ${o.minCaracteres})`);
  if (o.maxCaracteres && texto.length > o.maxCaracteres) falhas.push(`longo demais: ${texto.length} caracteres (máximo ${o.maxCaracteres})`);
  for (const p of o.tem ?? []) if (!new RegExp(p, 'imu').test(texto)) falhas.push(`não achou /${p}/`);
  for (const p of o.sem ?? []) {
    const n = (texto.match(new RegExp(p, 'gimu')) ?? []).length;
    if (n) falhas.push(`achou /${p}/ ${n} vez(es); não pode ter`);
  }
  for (const m of o.maximo ?? []) {
    const [, lim, p] = m.match(/^(\d+):(.*)$/s) ?? [];
    if (!p) throw new Error(`--maximo espera "N:regex", veio "${m}"`);
    const n = (texto.match(new RegExp(p, 'gimu')) ?? []).length;
    if (n > Number(lim)) falhas.push(`/${p}/ aparece ${n} vezes (máximo ${lim})`);
  }
  return falhas;
};

export const conferir = (caminho, o = {}) => {
  if (!caminho || !existsSync(caminho)) return [`não existe: ${caminho ?? '(sem caminho)'}`];
  if (statSync(caminho).isDirectory()) {
    const n = contarArquivos(caminho, o.ext);
    const min = o.arquivos ?? 1;
    return n < min ? [`a pasta tem ${n} arquivo(s)${o.ext ? ` .${o.ext}` : ''} (mínimo ${min})`] : [];
  }
  return conferirTexto(readFileSync(caminho, 'utf8'), o);
};

export const lerOpcoes = (args) => {
  const o = { tem: [], sem: [], maximo: [] };
  let caminho;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const v = () => {
      if (args[i + 1] === undefined) throw new Error(`${a} sem valor`);
      return args[(i += 1)];
    };
    if (a === '--secoes') o.secoes = v();
    else if (a === '--min-caracteres') o.minCaracteres = Number(v());
    else if (a === '--max-caracteres') o.maxCaracteres = Number(v());
    else if (a === '--tem') o.tem.push(v());
    else if (a === '--sem') o.sem.push(v());
    else if (a === '--maximo') o.maximo.push(v());
    else if (a === '--arquivos') o.arquivos = Number(v());
    else if (a === '--ext') o.ext = v().replace(/^\./, '');
    else if (a.startsWith('--')) throw new Error(`opção desconhecida: ${a}`);
    else caminho = a;
  }
  return { caminho, opcoes: o };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { caminho, opcoes } = lerOpcoes(process.argv.slice(2));
    const falhas = conferir(caminho, opcoes);
    if (falhas.length) {
      process.stderr.write(`${caminho}:\n${falhas.map((f) => `- ${f}`).join('\n')}\n`);
      process.exit(1);
    }
    process.stdout.write(`ok: ${caminho}\n`);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}
