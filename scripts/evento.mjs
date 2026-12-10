// Registro de eventos (tabela evento): tudo o que é conferido ou barrado, para medir e observar.
// Chamado pelos hooks, nunca pelo agente: é determinístico. Falhou o banco, o hook segue (o evento
// é observação, não pode travar o trabalho).
import { basename } from 'node:path';

const projetoDaPasta = () => basename(process.env.CLAUDE_PROJECT_DIR || process.cwd());

// tipo: trava · lint · prova · etapa · inspecao · correcao · comportamento · injecao (tokens que um hook pôs no contexto)
export const montarEvento = ({ tipo, nome, passou = null, detalhe = {}, sessao = null, projeto = null, atividade = null }) => ({
  tipo,
  nome: String(nome).slice(0, 200),
  passou,
  detalhe,
  sessao,
  projeto_id: projeto ?? projetoDaPasta(),
  atividade_id: atividade,
});

export const registrar = async (evento, { chamar } = {}) => {
  try {
    const gravar = chamar ?? (await import('./cerebro.mjs')).chamar;
    // prazo curto: banco lento não segura o hook (o evento se perde, o trabalho segue)
    const prazo = new Promise((_, falha) => setTimeout(() => falha(new Error('prazo')), 3000).unref());
    await Promise.race([gravar('gravar', 'evento', { dados: montarEvento(evento) }), prazo]);
    return true;
  } catch {
    return false;
  }
};
