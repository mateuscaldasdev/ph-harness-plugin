#!/usr/bin/env node
// Confere se um texto em português tem cara de máquina. Uso:
//   node humano.mjs <arquivo> [--secao "Fala"]      (só o trecho sob o título "## Fala")
// Sai 0 com "passou" ou 1 com "refazer" e o que achou. Títulos markdown e hashtags não contam.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// no JavaScript o \b só conhece letra sem acento: "\bé" nunca casa. Troca por um limite que conhece acento.
const LIMITE = '(?:(?<![\\p{L}\\d])(?=[\\p{L}\\d])|(?<=[\\p{L}\\d])(?![\\p{L}\\d]))';
export const comAcento = (re) => new RegExp(re.source.replaceAll('\\b', LIMITE), re.flags);

// expressões batidas que entregam texto gerado; cada uma com a troca sugerida
const BATIDAS = [
  [/\bno mundo (?:de hoje|atual|moderno)\b/giu, 'diga o fato concreto que mudou'],
  [/\bnos dias (?:de hoje|atuais)\b/giu, 'tire, ou diga desde quando'],
  [/\bcada vez mais\b/giu, 'dê o número ou tire'],
  [/\b(?:é importante|vale) (?:ressaltar|destacar|lembrar|mencionar)\b/giu, 'diga direto'],
  [/\bé (?:fundamental|crucial|essencial|primordial)\b/giu, 'diga o que acontece se não fizer'],
  [/\bdesempenha um papel\b|\bpapel (?:fundamental|crucial|essencial)\b/giu, 'diga o que a coisa faz'],
  [/\b(?:sua|nossa|essa|uma) jornada\b|\bjornada de (?:sucesso|transformação|crescimento|aprendizado)\b/giu, 'diga o caminho real'],
  [/\bmergulh(?:ar|e|amos)\b/giu, 'ver, ler, estudar'],
  [/\bdesbloque(?:ar|ie)\b|\bdesvend(?:ar|e)\b/giu, 'descobrir, abrir, explicar'],
  [/\bpotencializ\w+\b|\balavanc(?:ar|ando|ou)\b/giu, 'aumentar, melhorar, com o número'],
  [/\btransformador[a]?\b|\brevolucion(?:ar|ário|ária)\b|\bdivisor de águas\b/giu, 'diga o que mudou, com o antes e o depois'],
  [/\bem suma\b|\bem resumo\b|\bpor fim,? mas não menos importante\b|\bsem mais delongas\b/giu, 'tire'],
  [/\bnão é segredo (?:que|para ninguém)\b|\ba verdade é que\b/giu, 'tire e diga a coisa'],
  [/\bno cenário atual\b|\bneste cenário\b/giu, 'diga onde e quando'],
  [/\bde (?:forma|maneira) (?:eficaz|eficiente|assertiva|estratégica)\b/giu, 'diga como'],
  [/\brobust[oa]s?\b|\bsinergia\b|\becossistema\b/giu, 'palavra comum'],
  [/\bimagine (?:um mundo|só)\b|\ba chave (?:para|do sucesso)\b|\b(?:elevar|levar) (?:\w+ )?ao próximo nível\b/giu, 'tire'],
  [/\bnaveg(?:ar|ando) (?:por|pelo|pela|nesse|neste|nessa|nesta)\b|\btrilhar\b/giu, 'passar, enfrentar'],
].map(([re, troca]) => [comAcento(re), troca]);

const ESTRUTURAS = [
  [/\bnão (?:é|se trata de) (?:só |apenas |somente )?[^.!?,]{1,40}, (?:é|mas)\b/giu, '"não é X, é Y"'],
  [/\bnão (?:só|apenas|somente) [^.!?]{1,60}\bmas (?:também|sim)\b/giu, '"não só X, mas também Y"'],
  [/\bmais do que (?:um|uma|apenas|só)\b/giu, '"mais do que um X"'],
  [/\bseja (?:você|para) [^.!?]{1,40}\bou\b/giu, '"seja você X ou Y"'],
].map(([re, nome]) => [comAcento(re), nome]);

const ABERTURAS = comAcento(/^\s*(?:olá|oi,? gente|oi,? pessoal|e aí,? (?:gente|pessoal)|você sabia(?: que)?|neste (?:post|vídeo|artigo)|hoje (?:eu )?(?:vou|vamos) (?:falar|te mostrar|mostrar))\b/iu);

export const trecho = (texto, secao) => {
  if (!secao) return texto;
  const linhas = texto.split(/\r?\n/);
  const i = linhas.findIndex((l) => new RegExp(`^#{1,6}\\s*${secao.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'iu').test(l));
  if (i < 0) return '';
  const fim = linhas.findIndex((l, j) => j > i && /^#{1,6}\s/.test(l));
  return linhas.slice(i + 1, fim < 0 ? undefined : fim).join('\n');
};

const limpar = (texto) =>
  texto
    .split(/\r?\n/)
    .filter((l) => !/^\s*#{1,6}\s/.test(l))
    .join('\n')
    .replace(/(^|\s)#[\p{L}\w]+/gu, ' ')
    .replace(/[*_`>]/g, '');

export const conferirHumano = (bruto) => {
  const texto = limpar(bruto);
  const falhas = [];
  const avisos = [];
  const travessoes = (texto.match(/—|\s–\s/g) ?? []).length;
  if (travessoes) falhas.push(`${travessoes} travessão(ões): troque por vírgula, ponto ou dois-pontos`);
  const batidas = BATIDAS.flatMap(([re, troca]) => [...texto.matchAll(re)].map((m) => `"${m[0]}" (${troca})`));
  if (batidas.length >= 2) falhas.push(`${batidas.length} expressões batidas: ${batidas.join('; ')}`);
  else if (batidas.length) avisos.push(`expressão batida: ${batidas[0]}`);
  const estruturas = ESTRUTURAS.flatMap(([re, nome]) => [...texto.matchAll(re)].map(() => nome));
  if (estruturas.length >= 2) falhas.push(`fórmula de máquina repetida: ${estruturas.join(', ')}`);
  else if (estruturas.length) avisos.push(`fórmula de máquina: ${estruturas[0]}. Uma passa; duas denunciam.`);
  const primeira = texto.split(/\r?\n/).find((l) => l.trim()) ?? '';
  if (ABERTURAS.test(primeira)) falhas.push(`abertura vazia: "${primeira.trim().slice(0, 40)}". Comece pelo que interessa.`);
  // ritmo: frases todas do mesmo tamanho soam como máquina
  const frases = texto.split(/(?<=[.!?])\s+|\n+/).map((f) => f.trim().split(/\s+/).filter(Boolean).length).filter((n) => n >= 2);
  if (frases.length >= 6) {
    const media = frases.reduce((a, b) => a + b, 0) / frases.length;
    const desvio = Math.sqrt(frases.reduce((a, n) => a + (n - media) ** 2, 0) / frases.length);
    if (desvio / media < 0.25) avisos.push(`frases do mesmo tamanho (média ${media.toFixed(0)} palavras). Misture uma curta e uma longa.`);
  }
  const emojis = (texto.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emojis > Math.max(2, texto.length / 150)) avisos.push(`${emojis} emojis: muitos para o tamanho do texto`);
  return { falhas, avisos, passou: !falhas.length };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--secao');
  const secao = i >= 0 ? args[i + 1] : undefined;
  const arquivo = args.find((a, j) => !a.startsWith('--') && args[j - 1] !== '--secao');
  if (!arquivo) {
    process.stderr.write('uso: node humano.mjs <arquivo> [--secao "Título"]\n');
    process.exit(2);
  }
  const texto = trecho(readFileSync(arquivo, 'utf8'), secao);
  if (!texto.trim()) {
    process.stderr.write(`texto vazio${secao ? ` (seção "${secao}" não achada)` : ''}\n`);
    process.exit(1);
  }
  const r = conferirHumano(texto);
  for (const f of r.falhas) process.stdout.write(`FALHA  ${f}\n`);
  for (const a of r.avisos) process.stdout.write(`aviso  ${a}\n`);
  process.stdout.write(r.passou ? 'passou: sem cara de máquina\n' : 'refazer: corrija as falhas acima\n');
  process.exit(r.passou ? 0 : 1);
}
