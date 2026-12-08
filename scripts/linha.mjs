// Regras da linha de produção, sem efeito colateral (o hook pronto aplica).
//   recepção/entrevista/decupagem: conversa livre com o cliente (ficha não aprovada)
//   produção (ficha aprovada): não para até o fim; só pausa se estiver aguardando o cliente
//   fim: toda etapa com entrega e prova, inspeção aprovada, prova final e lints
import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

export const temEntrega = (raiz, caminho) => {
  if (!caminho) return false;
  const p = resolve(raiz, caminho); // absoluto vale: a central entrega em outras pastas
  if (!existsSync(p)) return false;
  const s = statSync(p);
  return s.isDirectory() ? readdirSync(p).length > 0 : s.size > 0;
};

// devolve { acao: 'livre' | 'barrar' | 'pronta', regra?, motivo?, como?, falhas? }
export const avaliarParada = (atividade, { raiz, rodar, inspecao, lintar }) => {
  if (!atividade || atividade.estado !== 'andando') return { acao: 'livre' };
  const linhaNova = 'ficha' in atividade;
  if (linhaNova && atividade.aprovada !== true) return { acao: 'livre' };
  if (atividade.aguardando?.pergunta) return { acao: 'livre' };

  const etapas = atividade.etapas ?? [];
  if (linhaNova) {
    const pendente = etapas.find((e) => !e.feito);
    if (pendente) {
      return {
        acao: 'barrar',
        regra: 'linha',
        motivo: `ficha aprovada: o trabalho segue até o fim. Próxima etapa: ${pendente.nome}.`,
        como: 'siga a etapa. Travou de vez? pergunte ao cliente por botão (AskUserQuestion) para entender e contornar; se precisar esperar a resposta, grave "aguardando": {"pergunta": "..."} na atividade.',
      };
    }
  }

  const falhas = [];
  for (const e of etapas.filter((x) => x.feito)) {
    if (linhaNova && !temEntrega(raiz, e.entrega)) falhas.push(`etapa "${e.nome}": entrega ${e.entrega ?? '(sem caminho)'} não existe ou está vazia`);
    for (const p of e.prova ?? []) {
      const f = rodar(p);
      if (f) falhas.push(`etapa "${e.nome}": ${f}`);
    }
  }
  if (linhaNova) {
    const criterios = atividade.ficha?.criterios ?? [];
    if (!inspecao) falhas.push('falta a inspeção: chame o subagente ph-harness:inspetor (ele grava .harness/inspecao.json)');
    else {
      const reprovados = (inspecao.criterios ?? []).filter((c) => !c.ok).map((c) => c.criterio);
      const naoVistos = criterios.filter((c) => !(inspecao.criterios ?? []).some((x) => x.criterio === c));
      if (inspecao.aprovada !== true || reprovados.length) falhas.push(`inspeção reprovou: ${reprovados.join('; ') || 'sem aprovação'}`);
      if (naoVistos.length) falhas.push(`inspeção não conferiu: ${naoVistos.join('; ')}`);
    }
  }
  for (const p of atividade.pronto ?? []) {
    const f = rodar(p);
    if (f) falhas.push(f);
  }
  const lints = lintar();
  if (lints.length) falhas.push(`lints da entrega:\n${lints.join('\n')}`);
  return falhas.length ? { acao: 'barrar', regra: 'pronto', motivo: `"${atividade.resultado ?? atividade.ficha?.sai}" ainda não está pronto.`, falhas, como: 'corrija e tente parar de novo.' } : { acao: 'pronta' };
};
