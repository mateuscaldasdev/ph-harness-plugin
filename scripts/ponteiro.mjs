// Estado da atividade fora do chat: depois de /clear ou de compactar, o início da sessão reinjeta
// só este ponteiro (o resto está em .harness/atividade.json e no banco).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ABERTA = new Set(['andando', 'bloqueada']);
const corta = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export const lerAtividade = (raiz) => {
  const arq = join(raiz, '.harness', 'atividade.json');
  if (!existsSync(arq)) return null;
  try {
    return JSON.parse(readFileSync(arq, 'utf8'));
  } catch {
    return null;
  }
};

export const ponteiro = (atividade, origem = 'startup') => {
  if (!atividade || !ABERTA.has(atividade.estado)) return '';
  const etapas = atividade.etapas ?? [];
  const proxima = etapas.find((e) => !e.feito);
  const retomada = origem === 'clear' || origem === 'compact';
  // uma linha: id, estado, próxima etapa (e o que trava, se houver); a ficha inteira está no arquivo
  const partes = [
    `${retomada ? `Retomada (${origem === 'clear' ? 'depois de /clear' : 'depois de compactar'}), siga daqui sem refazer o feito:` : 'Atividade aberta:'} ${atividade.id ?? '?'} · estado: ${atividade.estado}`,
    atividade.estado === 'bloqueada'
      ? `bloqueada: ${corta((atividade.falhas ?? []).join(' | '), 160)}; diga ao usuário o que falta`
      : proxima ? `próximo passo: ${proxima.nome}` : 'todas as etapas feitas: rode o pronto e feche',
  ];
  if ('ficha' in atividade && atividade.aprovada !== true) partes.push('ficha NÃO aprovada: peça o ok por botão antes de produzir');
  if (atividade.aguardando?.pergunta) partes.push(`aguardando o cliente: ${corta(atividade.aguardando.pergunta, 120)}`);
  const linhas = [`${partes.join(' · ')} (ficha: .harness/atividade.json)`];
  // depois de limpar o chat, o caminho feito e a nota valem a segunda linha
  if (retomada && etapas.length) linhas.push(`etapas: ${etapas.map((e) => `${e.feito ? '✓' : e === proxima ? '→' : '·'} ${e.nome}`).join(' ')}${atividade.nota ? ` · nota: ${corta(atividade.nota, 200)}` : ''}`);
  return linhas.join('\n');
};
