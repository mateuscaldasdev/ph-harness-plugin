// Ok do usuário para uma trava liberável (hoje só o push na main): vale o que a pessoa escreveu na última
// mensagem dela ou respondeu num botão depois dessa mensagem. Texto do Claude, de subagente, de hook ou de
// notificação nunca conta. Cada ok libera uma vez só (marca em ~/.ph-harness/ok-usados/).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pasta } from './correcao.mjs';
import { pedidoDoUsuario } from './passagem.mjs';

// texto que chega como "usuário" mas não foi escrito por ele: subagente, notificação, saída de comando, resumo
const DE_MAQUINA = /<(agent-message|task-notification|bash-(stdout|stderr|input)|local-command-stdout)\b|^\s*\[SYSTEM NOTIFICATION|This session is being continued/i;
const ESCRITO_POR_ELE = (e) => !e.isCompactSummary && !e.isVisibleInTranscriptOnly && !e.isSidechain && !e.isMeta;
const NEGA = /\bn[aã]o\b[^.!?\n]{0,30}\b(pode|publi|push|sobe|subir|libera)/i;

const linhas = (historico) => {
  try {
    return readFileSync(historico, 'utf8').split('\n').flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};

// respostas de botão: o resultado de uma AskUserQuestion, entregue pelo próprio Claude Code
const respostasDeBotao = (e, perguntas) => {
  if (e.type !== 'user' || e.isSidechain || !Array.isArray(e.message?.content)) return [];
  return e.message.content
    .filter((c) => c.type === 'tool_result' && perguntas.has(c.tool_use_id) && !c.is_error)
    // só a resposta registrada pelo Claude Code; o texto do resultado traz a pergunta, que o Claude escreveu
    .map(() => {
      const respostas = e.toolUseResult?.answers;
      return respostas && typeof respostas === 'object' ? Object.values(respostas).map(String).join(' · ') : '';
    })
    .filter(Boolean);
};

// o ok vigente: {chave, texto} ou null. Só a última mensagem do usuário e os botões depois dela.
export const okDoUsuario = (historico, padrao) => {
  if (!padrao) return null;
  const todas = linhas(historico);
  const perguntas = new Set(
    todas.filter((e) => e.type === 'assistant' && !e.isSidechain).flatMap((e) => (e.message?.content ?? []).filter((c) => c.type === 'tool_use' && c.name === 'AskUserQuestion').map((c) => c.id)),
  );
  let ultima = -1;
  todas.forEach((e, i) => {
    const t = ESCRITO_POR_ELE(e) ? pedidoDoUsuario(e) : null;
    if (t && !DE_MAQUINA.test(t)) ultima = i;
  });
  if (ultima < 0) return null;
  // pergunta ("pode dar push?") não é ok: a frase do ok não pode terminar em interrogação
  const vale = (texto) => {
    const achou = new RegExp(padrao, 'i').exec(texto);
    if (!achou || NEGA.test(texto)) return false;
    return !/^[^.!\n]*\?/.test(texto.slice(achou.index));
  };
  const fontes = [{ i: ultima, texto: pedidoDoUsuario(todas[ultima]) }];
  todas.forEach((e, i) => {
    if (i > ultima) for (const texto of respostasDeBotao(e, perguntas)) fontes.push({ i, texto });
  });
  // a fonte mais recente decide: um botão respondido depois da mensagem ("Não, espera") vale no lugar dela
  const ok = fontes.at(-1);
  return vale(ok.texto) ? { chave: `${todas[ok.i].uuid ?? `linha${ok.i}`}`, texto: ok.texto } : null;
};

// um arquivo por ok gasto, criado com 'wx' (falha se já existe): duas chamadas ao mesmo tempo não gastam o mesmo ok
export const gastarOk = (regra, chave, casa) => {
  const pastaOk = join(pasta(casa), 'ok-usados');
  mkdirSync(pastaOk, { recursive: true });
  try {
    writeFileSync(join(pastaOk, createHash('sha1').update(`${regra}|${chave}`).digest('hex').slice(0, 20)), new Date().toISOString(), { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
};
