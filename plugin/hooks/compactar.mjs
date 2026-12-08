// PreCompact (reserva): compactar resume e perde detalhe; limpar e retomar pelo ponteiro sai mais barato.
// Não bloqueia: marca na atividade quando compactou e avisa o usuário.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { entrada, raiz } from './lib.mjs';
import { lerAtividade } from '../scripts/ponteiro.mjs';

const { trigger } = entrada();
const atividade = lerAtividade(raiz());
if (atividade && ['andando', 'bloqueada'].includes(atividade.estado)) {
  writeFileSync(join(raiz(), '.harness', 'atividade.json'), JSON.stringify({ ...atividade, compactadaEm: new Date().toISOString() }, null, 2));
}
const aviso = atividade
  ? 'O estado da atividade está em .harness/atividade.json; depois de compactar, a sessão retoma pelo ponteiro.'
  : 'Sem atividade aberta.';
process.stdout.write(JSON.stringify({ systemMessage: `${trigger === 'auto' ? 'Janela cheia, compactando.' : 'Compactando.'} ${aviso} Da próxima vez, prefira /clear ao fechar uma etapa: sai mais barato e não perde detalhe.` }));
