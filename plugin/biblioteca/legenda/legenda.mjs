#!/usr/bin/env node
// Confere uma legenda de Instagram. Uso: node legenda.mjs <legenda.md>
// Sai 0 se passou, 1 com as falhas. Aviso não reprova.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const LIMITE = '(?:(?<![\\p{L}\\d])(?=[\\p{L}\\d])|(?<=[\\p{L}\\d])(?![\\p{L}\\d]))';
const ac = (re) => new RegExp(re.source.replaceAll('\\b', LIMITE), re.flags);
const CHAMADAS = ac(/\b(?:coment[ae]|salv[ae]|mand[ae]|compartilh[ae]|sig[ae]|segue|cliqu?[ae]|clica|marc[ae]|chama no|me chama)\b/giu);

export const conferirLegenda = (bruto) => {
  const texto = bruto.replace(/^﻿/, '').trim();
  const falhas = [];
  const avisos = [];
  const primeira = texto.split(/\r?\n/)[0].trim();
  if (primeira.length > 125) falhas.push(`primeira linha com ${primeira.length} caracteres: até 125, ou o "mais" corta a ideia`);
  if (/^#{1,6}\s/.test(primeira)) falhas.push('a legenda começa com um título markdown: entregue só o texto que vai ser colado');
  if (texto.length > 2200) falhas.push(`${texto.length} caracteres: o Instagram aceita até 2.200`);
  const hashtags = texto.match(/(?:^|\s)#[\p{L}\d_]+/gu) ?? [];
  if (hashtags.length > 5) falhas.push(`${hashtags.length} hashtags: até 5`);
  if (/https?:\/\/|www\./i.test(texto)) falhas.push('tem link: no Instagram ele não é clicável; use "link na bio"');
  const chamadas = new Set([...texto.matchAll(CHAMADAS)].map((m) => m[0].toLowerCase().slice(0, 4)));
  if (chamadas.size > 2) falhas.push(`${chamadas.size} chamadas diferentes: escolha uma`);
  else if (chamadas.size === 2) avisos.push('2 chamadas: uma só converte mais');
  else if (!chamadas.size) avisos.push('sem chamada: diga o que a pessoa deve fazer');
  const paragrafos = texto.split(/\n\s*\n/).filter((p) => !/^\s*(?:#[\p{L}\d_]+\s*)+$/u.test(p));
  paragrafos.forEach((p, i) => {
    if (p.length > 350) avisos.push(`parágrafo ${i + 1} com ${p.length} caracteres: quebre em dois`);
  });
  return { falhas, avisos, passou: !falhas.length };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arquivo = process.argv[2];
  if (!arquivo) {
    process.stderr.write('uso: node legenda.mjs <legenda.md>\n');
    process.exit(2);
  }
  const r = conferirLegenda(readFileSync(arquivo, 'utf8'));
  for (const f of r.falhas) process.stdout.write(`FALHA  ${f}\n`);
  for (const a of r.avisos) process.stdout.write(`aviso  ${a}\n`);
  process.stdout.write(r.passou ? 'passou: legenda pronta para colar\n' : 'refazer: corrija as falhas acima\n');
  process.exit(r.passou ? 0 : 1);
}
