// SessionEnd: rede de segurança da passagem. O chat acabou (/clear, saída) sem passagem desta sessão:
// ela é montada do histórico (pedidos do usuário, atividade, arquivos editados) para o chat novo começar
// com ela. Só em projeto com linha de produção (pasta .harness). Nunca trava: o chat já acabou.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { entrada, raiz } from './lib.mjs';
import { lerAtividade } from '../scripts/ponteiro.mjs';
import { lerPassagem, passagemDoHistorico } from '../scripts/passagem.mjs';
import { registrar } from '../scripts/evento.mjs';

const { session_id: sessao = null, transcript_path: historico, reason: motivo = null } = entrada();
const pasta = join(raiz(), '.harness');
if (!sessao || !historico || !existsSync(pasta)) process.exit(0);
if (lerPassagem(raiz())?.sessao === sessao) process.exit(0);

const atividade = lerAtividade(raiz());
const montada = passagemDoHistorico(historico, atividade);
if (!montada) process.exit(0);

const passagem = { ...montada, sessao, em: new Date().toISOString(), motivo };
writeFileSync(join(pasta, 'passagem.json'), JSON.stringify(passagem, null, 2));
await registrar({ tipo: 'trava', nome: 'passagem-automatica', passou: false, sessao, atividade: atividade?.id ?? null, detalhe: { motivo, pedidos: montada.feito.length } });
try {
  const { chamar } = await import('../scripts/cerebro.mjs');
  const prazo = new Promise((_, falha) => setTimeout(() => falha(new Error('prazo')), 3000).unref());
  await Promise.race([chamar('gravar', 'sessao', { dados: { projeto_id: raiz().split(/[\\/]/).filter(Boolean).pop(), resumo: passagem } }), prazo]);
} catch {
  // o arquivo basta para a retomada
}
process.exit(0);
