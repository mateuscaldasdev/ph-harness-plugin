// Memória determinística, sem depender de o Claude lembrar:
//   ler    (UserPromptSubmit): a cada mensagem, busca no banco o que vale para o assunto e injeta;
//                              se a mensagem é correção, marca (a correção tem que virar regra).
//   fechar (Stop):             correção marcada e não resolvida não deixa o turno acabar.
// Banco fora do ar: segue sem memória da mensagem; o hook nunca trava o trabalho por causa da rede.
import { join } from 'node:path';
import { bloquear, config, entrada, raiz } from './lib.mjs';
import { contarBloqueio, ehCorrecao, limpar, marca, marcar } from '../scripts/correcao.mjs';
import { registrar } from '../scripts/evento.mjs';

const modo = process.argv[2];
const { prompt = '', session_id: sessao = 'sem-sessao' } = entrada();
const { memoria: ajustes = {} } = config();
const comando = `node "${join(import.meta.dirname, '..', 'scripts', 'correcao.mjs')}"`;

const comPrazo = (promessa, ms) => Promise.race([promessa, new Promise((resolve) => setTimeout(() => resolve(''), ms))]);

if (modo === 'ler') {
  const partes = [];
  const trecho = ehCorrecao(prompt, ajustes.correcao);
  if (trecho) {
    marcar(sessao, trecho);
    await registrar({ tipo: 'correcao', nome: 'correção detectada', passou: null, sessao, detalhe: { trecho } });
    partes.push(
      `## Correção do usuário ("${trecho}")`,
      `Corrija o que ele pediu e, antes de terminar o turno, transforme em regra que impede repetir:`,
      `${comando} negar '{"regra":"<o que nunca fazer>","trava":"<regra no harness.config.json, lint da skill ou teste que barra>","frente_id":null,"projeto_id":null,"sessao":"${sessao}"}'`,
      `Não era correção (ex.: pedido de mudança no código): ${comando} dispensar "<por quê>" ${sessao}`,
    );
  }
  const lido = await comPrazo(
    (async () => {
      const { chamar } = await import('../scripts/cerebro.mjs');
      const { lerMapa, projetosDaPasta } = await import('../scripts/memoria.mjs');
      const { memoriaDaMensagem } = await import('../scripts/busca.mjs');
      const projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
      return memoriaDaMensagem(prompt, projetos, chamar);
    })().catch(() => ''),
    ajustes.prazoMs ?? 6000,
  );
  if (lido) partes.push(lido);
  if (partes.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: partes.join('\n') } }));
  process.exit(0);
}

if (modo === 'fechar') {
  const aberta = marca(sessao);
  if (!aberta) process.exit(0);
  const vezes = contarBloqueio(sessao);
  // teto contra laço: depois de N avisos, solta e fica registrado que a correção foi ignorada
  if (vezes > (ajustes.maxBloqueios ?? 3)) {
    limpar(sessao);
    await registrar({ tipo: 'correcao', nome: 'correção ignorada', passou: false, sessao, detalhe: { trecho: aberta.trecho, bloqueios: vezes - 1 } });
    process.exit(0);
  }
  await registrar({ tipo: 'trava', nome: 'correcao-sem-regra', passou: false, sessao, detalhe: { trecho: aberta.trecho } });
  bloquear(
    'correcao-sem-regra',
    `o usuário corrigiu ("${aberta.trecho}") e a correção ainda não virou regra.`,
    `${comando} negar '{"regra":"...","trava":"...","sessao":"${sessao}"}' · ou, se não era correção: ${comando} dispensar "<por quê>" ${sessao}`,
  );
}
