// Memória curta: o tamanho do chat, medido no histórico da sessão, decide o que passa.
// Limites do config: acima de 1 são tokens do chat (valem para qualquer janela); até 1, fração da janela.
//   mensagem   (UserPromptSubmit): a linha do chat (barra da janela e tokens gastos) vai para o usuário
//                                 a cada mensagem; a partir do aviso (110 mil), o aviso entra na mensagem; a partir do
//                                 fechar (140 mil), a mensagem manda fechar e pedir /clear.
//   ferramenta (PreToolUse):      a partir do fechar, só passa o que fecha (nota da etapa, passagem,
//                                 gravar no banco, pergunta). Ficha nova emendada numa atividade fechada
//                                 com o chat acima do emendar (80 mil) é barrada: passagem e /clear antes.
//   parar      (Stop):            pedir /clear sem passagem válida desta sessão não deixa o turno acabar.
// Sem histórico legível, nada trava. Cada trava fica na tabela evento.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { bloquear, config, entrada, injetar, raiz } from './lib.mjs';
import { curto, faixa, LIMITES, linhaDoChat, medir, rotuloLimite } from '../scripts/contexto.mjs';
import { pasta } from '../scripts/correcao.mjs';
import { lerAtividade } from '../scripts/ponteiro.mjs';
import { passagemValida } from '../scripts/passagem.mjs';
import { registrar } from '../scripts/evento.mjs';

const modo = process.argv[2];
const dados = entrada();
const { session_id: sessao = 'sem-sessao', transcript_path: historico, tool_name: ferramenta, tool_input: args = {} } = dados;
const { contexto: limites = {}, memoria: ajustes = {} } = config();

const medida = medir(historico, limites.janela ?? 200000);
// limite em fração ignora medida acima da janela (janela do config errada); limite em tokens vale sempre
const nivel = faixa(medida, limites);
const emTokens = medida ? `${curto(medida.tokens)} tokens` : '';
const gravarPassagem = `node "${join(import.meta.dirname, '..', 'scripts', 'passagem.mjs')}" gravar '<json>' ${sessao}. Triagem: conversa solta = {"tipo":"solta","feito":"uma linha"}; com conteúdo = {"feito","falta","proximo","arquivos":[],"commit","decisoes":[],"preferencias":[],"planos":[{"titulo","estado"}],"conhecimento":[{"nome","resumo"}]} (cada item vai ao banco)`;
const barrar = async (regra, motivo, como) => {
  await registrar({ tipo: 'trava', nome: regra, passou: false, sessao, detalhe: { ferramenta, tokens: medida?.tokens ?? null } });
  bloquear(regra, motivo, como);
};

if (modo === 'mensagem') {
  const linha = linhaDoChat(historico, limites.janela ?? 200000);
  const mostrar = linha ? { systemMessage: linha } : {};
  if (nivel !== 'aviso' && nivel !== 'fechar') {
    await injetar('UserPromptSubmit', '', { extra: mostrar });
    process.exit(0);
  }
  await registrar({ tipo: 'comportamento', nome: `contexto-${nivel}`, passou: true, sessao, detalhe: { tokens: medida.tokens } });
  const texto = nivel === 'fechar'
    ? `## Chat em ${emTokens} (limite ${rotuloLimite(limites.fechar ?? LIMITES.fechar)})\nSó passa o que fecha: anote a etapa em curso na atividade, grave a passagem e peça ao usuário para rodar /clear. Nada de trabalho novo neste chat.\nPassagem: ${gravarPassagem}`
    : `## Chat em ${emTokens} (limite ${rotuloLimite(limites.fechar ?? LIMITES.fechar)})\nO chat está enchendo. Termine a etapa em curso, grave a passagem e peça ao usuário para rodar /clear antes de começar outra coisa.\nPassagem: ${gravarPassagem}`;
  await injetar('UserPromptSubmit', texto, { hook: 'contexto', sessao, extra: mostrar });
  process.exit(0);
}

const naHarness = (arquivo) => {
  if (!arquivo) return false;
  const rel = relative(raiz(), resolve(raiz(), arquivo));
  return rel.split(/[\\/]/)[0] === '.harness';
};

// o que fecha: escrever na pasta .harness, gravar passagem, regra, preferência ou no banco, perguntar
const fecha = () => {
  if (['Write', 'Edit', 'MultiEdit'].includes(ferramenta)) return naHarness(args.file_path);
  if (ferramenta === 'Bash' || ferramenta === 'PowerShell') return /\b(passagem|correcao)\.mjs\b|cerebro\.mjs["']?\s+(gravar|atualizar|ligar)\b/.test(String(args.command ?? ''));
  return ['AskUserQuestion', 'TodoWrite', 'TaskCreate', 'TaskUpdate'].includes(ferramenta);
};

// ficha nova (id diferente) escrita por cima de uma atividade já fechada
const fichaNovaEmendada = () => {
  if (ferramenta !== 'Write' || !naHarness(args.file_path) || !/atividade\.json$/i.test(args.file_path)) return false;
  const atual = lerAtividade(raiz());
  if (!atual || ['andando', 'bloqueada'].includes(atual.estado)) return false;
  try {
    return JSON.parse(args.content ?? '{}').id !== atual.id;
  } catch {
    return false;
  }
};

if (modo === 'ferramenta') {
  if (nivel === 'fechar' && !fecha()) {
    await barrar('contexto-cheio', `o chat está em ${emTokens}: só passa o que fecha.`, `anote a etapa em .harness/atividade.json, grave a passagem (${gravarPassagem}) e peça ao usuário para rodar /clear.`);
  }
  if (nivel !== 'livre' && fichaNovaEmendada()) {
    if (passagemValida(raiz(), sessao)) {
      await barrar('emendar-atividade', `ficha nova com a anterior fechada e o chat em ${emTokens}.`, 'a passagem já está gravada: peça ao usuário para rodar /clear e abra a ficha no chat novo.');
    }
    await barrar('emendar-atividade', `ficha nova com a anterior fechada e o chat em ${emTokens}.`, `grave a passagem (${gravarPassagem}) e peça ao usuário para rodar /clear; a ficha nova nasce no chat limpo.`);
  }
  process.exit(0);
}

// último texto do Claude neste turno (o Stop novo traz pronto; senão, lê do fim do histórico)
const ultimaFala = () => {
  if (typeof dados.last_assistant_message === 'string') return dados.last_assistant_message;
  if (!historico || !existsSync(historico)) return '';
  const linhas = readFileSync(historico, 'utf8').trimEnd().split('\n');
  for (let i = linhas.length - 1; i >= 0; i -= 1) {
    try {
      const e = JSON.parse(linhas[i]);
      if (e.type === 'user' && !e.isSidechain && typeof e.message?.content === 'string') return '';
      if (e.type !== 'assistant' || e.isSidechain) continue;
      const fala = (e.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      if (fala) return fala;
    } catch {
      // linha quebrada: segue para a anterior
    }
  }
  return '';
};

// teto contra laço: depois de N avisos na mesma sessão, solta e registra
const contar = () => {
  const arq = join(pasta(), `clear-${String(sessao).replace(/[^\w-]/g, '_')}.json`);
  let vezes = 0;
  try { vezes = JSON.parse(readFileSync(arq, 'utf8')).vezes ?? 0; } catch { vezes = 0; }
  mkdirSync(pasta(), { recursive: true });
  writeFileSync(arq, JSON.stringify({ vezes: vezes + 1 }));
  return vezes + 1;
};

if (modo === 'parar') {
  if (!/(^|[\s`'"(])\/clear\b/.test(ultimaFala())) process.exit(0);
  if (passagemValida(raiz(), sessao)) process.exit(0);
  if (contar() > (ajustes.maxBloqueios ?? 3)) {
    await registrar({ tipo: 'trava', nome: 'clear-sem-passagem ignorada', passou: false, sessao });
    process.exit(0);
  }
  await barrar('clear-sem-passagem', 'você pediu /clear sem passagem completa desta sessão (ou com correção ou preferência sem gravar).', `grave a passagem antes: ${gravarPassagem}`);
}
