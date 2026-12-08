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
  const linhas = [
    origem === 'clear' || origem === 'compact'
      ? `## Retomada (${origem === 'clear' ? 'depois de /clear' : 'depois de compactar'}): siga daqui, sem refazer o que está feito`
      : '## Atividade aberta neste projeto',
    `${atividade.id ?? '?'} · ${corta(atividade.ficha?.sai ?? atividade.resultado ?? '', 160)} · estado: ${atividade.estado}`,
  ];
  if ('ficha' in atividade && atividade.aprovada !== true) linhas.push('ficha ainda NÃO aprovada pelo cliente: termine a decupagem e peça o ok por botão; nada de produção antes.');
  if (atividade.aguardando?.pergunta) linhas.push(`aguardando o cliente: ${corta(atividade.aguardando.pergunta, 200)}`);
  if (etapas.length) linhas.push(`etapas: ${etapas.map((e) => `${e.feito ? '✓' : e === proxima ? '→' : '·'} ${e.nome}`).join(' ')}`);
  if (atividade.nota) linhas.push(`nota: ${corta(atividade.nota, 300)}`);
  if (atividade.skill) linhas.push(`skill: releia .harness/skills/${atividade.skill}/SKILL.md (ou cerebro skill ${atividade.skill})`);
  if (atividade.estado === 'bloqueada') linhas.push(`bloqueada: ${corta((atividade.falhas ?? []).join(' | '), 300)}. Diga ao usuário o que falta.`);
  else linhas.push(proxima ? `próximo passo: ${proxima.nome}` : 'todas as etapas feitas: rode o pronto e feche.');
  return linhas.join('\n');
};
