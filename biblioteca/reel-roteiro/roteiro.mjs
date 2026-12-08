#!/usr/bin/env node
// Confere um roteiro de reel no formato da skill reel-roteiro. Uso: node roteiro.mjs <roteiro.md>
// Sai 0 se passou, 1 com as falhas. Aviso não reprova.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const POR_SEGUNDO = 2.7; // fala normal em português
const NUMEROS = /\d|\b(?:um|uma|dois|duas|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|cem|cento|mil|milhão|milhões|metade|terço|dobro|triplo)\b/iu;
const CHAMADAS = /\b(?:coment[ae]|salv[ae]|mand[ae]|compartilh[ae]|sig[ae]|segue|cliqu?[ae]|clica|marc[ae])\b/giu;
const VAZIAS = new Set('para pra pro com sem por pelo pela que uma uns umas dos das nos nas não mais você vocês isso esse essa este esta aqui agora então quando onde como seu sua seus suas meu minha tem ter foi era são está estão'.split(' '));

const LIMITE = '(?:(?<![\\p{L}\\d])(?=[\\p{L}\\d])|(?<=[\\p{L}\\d])(?![\\p{L}\\d]))';
const ac = (re) => new RegExp(re.source.replaceAll('\\b', LIMITE), re.flags);

const palavras = (t) => t.split(/\s+/).filter((p) => /[\p{L}\d]/u.test(p));
const fortes = (t) => new Set(palavras(t.toLowerCase()).map((p) => p.replace(/[^\p{L}\d]/gu, '')).filter((p) => p.length >= 4 && !VAZIAS.has(p)));

export const secoes = (texto) => {
  const mapa = {};
  let atual = null;
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^#{1,6}\s*(.+?)\s*$/);
    if (m) {
      atual = m[1].toLowerCase();
      mapa[atual] = [];
    } else if (atual && linha.trim()) mapa[atual].push(linha.trim());
  }
  return mapa;
};

// "- 1. [0:03] Frase" -> "Frase"
const limparLinha = (l) =>
  l
    .replace(/^[-*]\s*/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/^[([][^)\]]{0,20}[)\]]\s*/, '')
    .replace(/[*_`]/g, '')
    .trim();

// itens de uma seção: linhas de lista ou de tabela (prosa explicativa fica de fora). Na tabela, vale a coluna
// cujo título bate com "coluna" (ex.: fala, cartão), senão a última. Texto entre aspas vence o resto.
const itens = (linhas = [], coluna) => {
  const saida = [];
  let titulos = null;
  for (const l of linhas) {
    if (/^\|/.test(l)) {
      if (/^\|[\s|:-]+\|?$/.test(l)) continue;
      const celulas = l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (!titulos) {
        titulos = celulas.map((c) => c.toLowerCase());
        continue;
      }
      const i = coluna ? titulos.findIndex((t) => coluna.test(t)) : -1;
      saida.push(celulas[i >= 0 ? i : celulas.length - 1]);
    } else if (/^([-*]|\d+[.)])\s/.test(l)) saida.push(limparLinha(l).split('|')[0]);
  }
  return saida.map((t) => (t.match(/["“]([^"”]+)["”]/)?.[1] ?? t).replace(/\([^)]*\)/g, '').trim()).filter(Boolean);
};

export const conferirRoteiro = (texto) => {
  const falhas = [];
  const avisos = [];
  const s = secoes(texto);
  for (const nome of ['ganchos', 'fala', 'texto na tela', 'cenas']) if (!s[nome]?.length) falhas.push(`falta a seção "## ${nome[0].toUpperCase()}${nome.slice(1)}" (ou está vazia)`);
  const alvo = texto.match(/dura[çc][ãa]o:\s*(\d+)\s*(?:a|-|até)\s*(\d+)/iu);
  const [min, max] = alvo ? [Number(alvo[1]), Number(alvo[2])] : [15, 60];

  const ganchos = itens(s.ganchos, /fala|gancho/);
  if (s.ganchos && ganchos.length < 3) falhas.push(`${ganchos.length} gancho(s): escreva 3 opções`);
  for (const g of ganchos) {
    const n = palavras(g).length;
    if (n > 7) falhas.push(`gancho com ${n} palavras (~${(n / POR_SEGUNDO).toFixed(1)} s): até 7, para caber em 2 s: "${g}"`);
  }
  if (ganchos.length && !ganchos.some((g) => ac(NUMEROS).test(g))) avisos.push('nenhum gancho tem número, valor ou prazo: o concreto segura mais');

  const fala = (s.fala ?? []).filter((l) => !/^```/.test(l)).map(limparLinha).filter(Boolean);
  if (fala.length) {
    const total = fala.reduce((a, l) => a + palavras(l).length, 0);
    const seg = total / POR_SEGUNDO;
    if (seg < min * 0.9 || seg > max * 1.1) falhas.push(`fala com ${total} palavras (~${seg.toFixed(0)} s), fora da duração ${min} a ${max} s`);
    const primeira = palavras(fala[0]).length;
    if (primeira > 8) falhas.push(`a primeira frase (o gancho) tem ${primeira} palavras: até 8`);
    fala.forEach((l, i) => {
      const n = palavras(l).length;
      if (n > 14) falhas.push(`frase ${i + 1} com ${n} palavras (~${(n / POR_SEGUNDO).toFixed(1)} s): quebre em duas`);
      else if (n > 12) avisos.push(`frase ${i + 1} com ${n} palavras: perto de ficar parada demais`);
    });
    if (!fala.slice(0, 3).some((l) => ac(NUMEROS).test(l))) avisos.push('as 3 primeiras frases não têm nada concreto (número, valor, prazo)');
    const comum = [...fortes(fala[0])].filter((p) => fortes(fala.at(-1)).has(p));
    if (fala.length > 1 && !comum.length) avisos.push('sem laço: a última frase não repete nenhuma palavra forte do gancho');
    const chamadas = new Set([...fala.slice(-2).join(' ').matchAll(ac(CHAMADAS))].map((m) => m[0].toLowerCase().slice(0, 4)));
    if (chamadas.size > 1) avisos.push(`${chamadas.size} chamadas no fim: escolha uma`);
    if (!chamadas.size) avisos.push('sem chamada no fim (salvar, comentar, mandar para alguém)');
  }
  for (const c of itens(s['texto na tela'], /cart|tela|texto/)) {
    const n = palavras(c).length;
    if (n > 8) avisos.push(`cartela longa (${n} palavras): "${c.slice(0, 50)}"`);
  }
  return { falhas, avisos, passou: !falhas.length };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arquivo = process.argv[2];
  if (!arquivo) {
    process.stderr.write('uso: node roteiro.mjs <roteiro.md>\n');
    process.exit(2);
  }
  const r = conferirRoteiro(readFileSync(arquivo, 'utf8'));
  for (const f of r.falhas) process.stdout.write(`FALHA  ${f}\n`);
  for (const a of r.avisos) process.stdout.write(`aviso  ${a}\n`);
  process.stdout.write(r.passou ? 'passou: roteiro no formato e no tempo\n' : 'refazer: corrija as falhas acima\n');
  process.exit(r.passou ? 0 : 1);
}
