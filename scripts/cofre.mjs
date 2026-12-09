#!/usr/bin/env node
// Cofre de credenciais. O valor nunca passa pelo chat nem por argumento: entra por uma janelinha de campo
// escondido, fica cifrado com a proteção do Windows (só abre no usuário que guardou) e sai só para dentro
// do comando que usa, com o valor mascarado em tudo o que ele imprimir.
//   node cofre.mjs guardar NOME "para que serve"   abre a janelinha (cola e clica Guardar)
//   node cofre.mjs listar                          nomes e datas, nunca valores
//   node cofre.mjs esquecer NOME
//   node cofre.mjs usar NOME1,NOME2 -- <comando>   roda com as credenciais no ambiente; falta uma: abre a janelinha
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { windows } from './cofre-windows.mjs';
import { registrar } from './evento.mjs';

export const arquivo = (ambiente = process.env) => ambiente.HARNESS_COFRE || join(homedir(), '.ph-harness', 'cofre.json');
export const NOME = /^[A-Z][A-Z0-9_]{1,63}$/;

const validar = (nome) => {
  if (!NOME.test(nome ?? '')) throw new Error(`nome inválido: "${nome}". Use MAIÚSCULAS, números e _ (ex.: VOYAGE_API_KEY)`);
  return nome;
};

export const ler = (arq = arquivo()) => (existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : {});
const salvar = (dados, arq) => {
  mkdirSync(dirname(arq), { recursive: true });
  writeFileSync(arq, JSON.stringify(dados, null, 2), { mode: 0o600 });
};

// protetor = { pedir(nome, descricao) -> blob | null, abrir({NOME: blob}) -> {NOME: valor} }
// descrição fica em texto puro: o que tem cara de chave (sem espaço, longo) é recusado, o valor só entra pela janelinha
export const pareceValor = (texto) => /^\S{12,}$/.test(String(texto ?? '').trim());

export const guardar = async (nome, descricao = '', { protetor = windows, arq = arquivo() } = {}) => {
  validar(nome);
  if (pareceValor(descricao)) throw new Error('a descrição parece o próprio valor; o valor entra só pela janelinha. Descreva em palavras (ex.: "busca por significado")');
  const blob = await protetor.pedir(nome, descricao);
  if (!blob) return false;
  const dados = ler(arq);
  dados[nome] = { blob, descricao, guardado_em: new Date().toISOString() };
  salvar(dados, arq);
  await registrar({ tipo: 'cofre', nome: 'guardar', passou: true, detalhe: { credencial: nome } });
  return true;
};

export const listar = (arq = arquivo()) => Object.entries(ler(arq)).map(([nome, { descricao, guardado_em }]) => ({ nome, descricao, guardado_em }));

export const esquecer = (nome, arq = arquivo()) => {
  const dados = ler(arq);
  if (!(validar(nome) in dados)) return false;
  delete dados[nome];
  salvar(dados, arq);
  return true;
};

// formas comuns em que um valor aparece numa saída: puro, codificado para URL e base64 (com e sem "=",
// base64url, e no meio de outro texto: "Authorization: Basic" leva base64 de "usuario:valor", desalinhado)
const base64s = (valor) => {
  const bytes = Buffer.from(valor);
  const saida = [];
  for (const k of [0, 1, 2]) {
    const b = Buffer.concat([Buffer.alloc(k), bytes]).toString('base64').replace(/=+$/, '');
    // só os caracteres que dependem apenas do valor: tira o grupo do começo (com o prefixo) e o do fim
    const miolo = k ? b.slice(4) : b;
    const firme = miolo.slice(0, miolo.length - (miolo.length % 4 || 4));
    saida.push(k ? firme : b, firme);
  }
  return saida.flatMap((s) => [s, s.replace(/\+/g, '-').replace(/\//g, '_')]);
};
export const formas = (valor) =>
  [...new Set([valor, encodeURIComponent(valor), ...base64s(valor)])].filter((v) => v.length >= Math.min(8, valor.length) && v.length >= 4).sort((a, b) => b.length - a.length);

export const mascarar = (texto, valores) => valores.flatMap(formas).reduce((t, v) => t.split(v).join('••••'), texto);

// mascara por linha: um valor partido entre dois pedaços da saída não escapa
const mascarador = (valores, escrever) => {
  let resto = '';
  return {
    parte: (pedaco) => {
      const linhas = (resto + pedaco).split('\n');
      resto = linhas.pop();
      if (linhas.length) escrever(`${mascarar(linhas.join('\n'), valores)}\n`);
    },
    fim: () => resto && escrever(mascarar(resto, valores)),
  };
};

export const usar = async (nomes, comando, { protetor = windows, arq = arquivo(), saida = process.stdout, erro = process.stderr } = {}) => {
  nomes.forEach(validar);
  if (!comando) throw new Error('falta o comando depois de --');
  for (const nome of nomes.filter((n) => !ler(arq)[n])) {
    if (!(await guardar(nome, 'pedida para uso agora', { protetor, arq }))) throw new Error(`${nome} não foi guardada (janelinha cancelada)`);
  }
  const dados = ler(arq);
  const abertos = await protetor.abrir(Object.fromEntries(nomes.map((n) => [n, dados[n].blob])));
  const faltam = nomes.filter((n) => typeof abertos[n] !== 'string' || !abertos[n]);
  if (faltam.length) throw new Error(`não abriu ${faltam.join(', ')} (guardada por outro usuário do Windows ou corrompida): guarde de novo`);
  const valores = Object.values(abertos);
  await registrar({ tipo: 'cofre', nome: 'usar', passou: true, detalhe: { credenciais: nomes, comando: mascarar(comando, valores).slice(0, 200) } });
  return new Promise((resolve) => {
    const filho = spawn(comando, { shell: true, env: { ...process.env, ...abertos }, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = mascarador(valores, (t) => saida.write(t));
    const err = mascarador(valores, (t) => erro.write(t));
    // texto já decodificado: acento partido entre dois pedaços não escapa da máscara
    filho.stdout.setEncoding('utf8').on('data', (d) => out.parte(d));
    filho.stderr.setEncoding('utf8').on('data', (d) => err.parte(d));
    filho.on('close', (codigo) => {
      out.fim();
      err.fim();
      resolve(codigo ?? 1);
    });
  });
};

// Só para os scripts do próprio plugin (ex.: a busca por sentido chama a Voyage): abre um valor em memória,
// sem imprimir nem gravar. O Claude nunca chama isto (a guarda barra importar o cofre por comando).
export const abrirValor = async (nome, { protetor = windows, arq = arquivo() } = {}) => {
  const dados = ler(arq)[nome];
  if (!dados) return null;
  const aberto = await protetor.abrir({ [nome]: dados.blob }).catch(() => ({}));
  return typeof aberto[nome] === 'string' && aberto[nome] ? aberto[nome] : null;
};

// linha para o início do chat: só os nomes
export const resumo = (arq = arquivo()) => {
  const nomes = listar(arq).map((c) => c.nome);
  return nomes.length ? `Cofre: ${nomes.join(', ')} (uso: node "${join(import.meta.dirname, 'cofre.mjs')}" usar NOME -- <comando>; nunca leia o valor)` : '';
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [acao, nome, ...resto] = process.argv.slice(2);
  try {
    if (acao === 'guardar') process.stdout.write((await guardar(nome, resto.join(' '))) ? `${nome} guardada no cofre\n` : `${nome}: janelinha cancelada, nada guardado\n`);
    else if (acao === 'listar') process.stdout.write(`${listar().map((c) => `${c.nome}  ${c.guardado_em.slice(0, 10)}  ${c.descricao}`).join('\n') || 'cofre vazio'}\n`);
    else if (acao === 'esquecer') process.stdout.write(esquecer(nome) ? `${nome} esquecida\n` : `${nome} não estava no cofre\n`);
    else if (acao === 'usar') {
      const i = process.argv.indexOf('--');
      // um argumento só depois de -- é o comando inteiro; vários são remontados com aspas onde precisam
      const partes = i > 0 ? process.argv.slice(i + 1) : [];
      const comando = partes.length === 1 ? partes[0] : partes.map((p) => (/[\s"'&|;<>()]/.test(p) ? JSON.stringify(p) : p)).join(' ');
      process.exitCode = await usar(String(nome).split(','), comando);
    } else throw new Error('uso: node cofre.mjs guardar NOME "para que serve" | listar | esquecer NOME | usar NOME1,NOME2 -- <comando>');
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
