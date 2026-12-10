#!/usr/bin/env node
// Revisão proativa da memória: uma vez por semana, no começo do chat, a harness lista o que pode ter vencido
// (plano parado, regra sem uso, decisão trocada por outra, "vale até" passado) e o Claude pergunta por botão,
// item a item: vale, atualiza ou arquiva. Arquivar tira da busca e nunca apaga.
//   node revisao.mjs vale <tabela>:<id>       continua valendo (conta como visto agora)
//   node revisao.mjs arquivar <tabela>:<id>   sai da busca e do início do chat; o registro fica
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PADRAO = { dias: 7, planoParado: 14, semUso: 90, maxItens: 10 };
const TABELAS = ['preferencia', 'decisao', 'conhecimento', 'plano'];
const DIA = 24 * 60 * 60 * 1000;

const arquivo = (casa) => join(casa, 'revisao.json');
export const casaPadrao = () => process.env.HARNESS_CASA || join(homedir(), '.ph-harness');

// faz uma semana (ou nunca houve) desde a última revisão mostrada
export const precisaRevisar = ({ casa = casaPadrao(), agora = new Date(), dias = PADRAO.dias } = {}) => {
  try {
    const { em } = JSON.parse(readFileSync(arquivo(casa), 'utf8'));
    return agora - new Date(em) >= dias * DIA;
  } catch {
    return true;
  }
};

export const marcarRevisao = ({ casa = casaPadrao(), agora = new Date(), itens = 0 } = {}) => {
  mkdirSync(casa, { recursive: true });
  writeFileSync(arquivo(casa), JSON.stringify({ em: agora.toISOString(), itens }, null, 2));
};

const diasDesde = (quando, agora) => (quando ? Math.floor((agora - new Date(quando)) / DIA) : Infinity);
const arquivada = (x) => x.arquivado === true || x.arquivado === 1;

// só o que bate num critério de vencido; o que está valendo fica de fora
export const vencidos = ({ preferencias = [], decisoes = [], conhecimento = [], planos = [] }, { agora = new Date(), planoParado = PADRAO.planoParado, semUso = PADRAO.semUso } = {}) => {
  const hoje = agora.toISOString().slice(0, 10);
  const venceu = (x) => x.vale_ate && String(x.vale_ate).slice(0, 10) < hoje;
  const itens = [];
  const trocadas = (lista) => new Map(lista.filter((x) => x.substitui).map((x) => [Number(x.substitui), x.id]));
  const prefTrocadas = trocadas(preferencias);
  for (const p of preferencias.filter((x) => !arquivada(x) && x.ativa !== false && x.ativa !== 0)) {
    const chave = `preferencia:${p.id}`;
    const sem = diasDesde(p.visto_em ?? p.criado_em, agora);
    if (venceu(p)) itens.push({ chave, texto: p.regra, motivo: `venceu em ${String(p.vale_ate).slice(0, 10)}` });
    else if (prefTrocadas.has(Number(p.id))) itens.push({ chave, texto: p.regra, motivo: `trocada pela #${prefTrocadas.get(Number(p.id))}` });
    else if (sem >= semUso) itens.push({ chave, texto: p.regra, motivo: `regra sem uso há ${sem} dias` });
  }
  const decTrocadas = trocadas(decisoes);
  for (const d of decisoes.filter((x) => !arquivada(x))) {
    const chave = `decisao:${d.id}`;
    if (venceu(d)) itens.push({ chave, texto: d.decisao, motivo: `venceu em ${String(d.vale_ate).slice(0, 10)}` });
    else if (decTrocadas.has(Number(d.id))) itens.push({ chave, texto: d.decisao, motivo: `trocada pela #${decTrocadas.get(Number(d.id))}` });
  }
  for (const c of conhecimento.filter((x) => !arquivada(x))) {
    const chave = `conhecimento:${c.id}`;
    const sem = diasDesde(c.visto_em ?? c.atualizado_em, agora);
    if (venceu(c)) itens.push({ chave, texto: `${c.nome}: ${c.resumo}`, motivo: `venceu em ${String(c.vale_ate).slice(0, 10)}` });
    else if (sem >= semUso) itens.push({ chave, texto: `${c.nome}: ${c.resumo}`, motivo: `sem uso há ${sem} dias` });
  }
  for (const p of planos.filter((x) => x.estado === 'andando' || x.estado === 'parado')) {
    const parado = diasDesde(p.atualizado_em ?? p.criado_em, agora);
    if (parado >= planoParado) itens.push({ chave: `plano:${p.id}`, texto: p.titulo, motivo: `plano parado há ${parado} dias` });
  }
  return itens;
};

// lê o banco no alcance: preferências de todos (são da pessoa), o resto só dos projetos desta pasta
export const lerParaRevisao = async (chamar, projetos = []) => {
  const emProjeto = projetos.length ? `projeto_id=in.(${projetos.map(encodeURIComponent).join(',')})` : null;
  const ler = (tabela, filtro) => chamar('ler', tabela, { filtro }).catch(() => []);
  const [preferencias, decisoes, conhecimento, planos] = await Promise.all([
    ler('preferencia', 'order=id'),
    emProjeto ? ler('decisao', `${emProjeto}&order=id`) : [],
    emProjeto ? ler('conhecimento', `${emProjeto}&order=id`) : [],
    emProjeto ? ler('plano', `${emProjeto}&order=id`) : [],
  ]);
  return { preferencias, decisoes, conhecimento, planos };
};

const comando = join(import.meta.dirname, 'revisao.mjs');
export const textoDaRevisao = (itens, maxItens = PADRAO.maxItens, projetos = []) => {
  if (!itens.length) return '';
  const mostrados = itens.slice(0, maxItens);
  // uma linha na largada: as chaves e o motivo; o texto está no banco, o como fazer na skill cérebro (memoria.md)
  return `Revisão semanal da memória (${itens.length} item(ns) que podem ter vencido${itens.length > mostrados.length ? `, os ${mostrados.length} primeiros` : ''}): ${mostrados.map((i) => `${i.chave} · ${i.motivo}`).join('; ')}. Pergunte por botão, um por vez (o texto de cada um: node "${comando}" listar${projetos.length ? ` ${projetos.join(' ')}` : ''}; depois vale|arquivar <chave>).`;
};

// para o início do chat: uma vez por semana; mostrada, fica marcada (lista vazia também conta)
export const revisaoDoInicio = async (chamar, projetos, { casa = casaPadrao(), agora = new Date(), limites = {} } = {}) => {
  const l = { ...PADRAO, ...limites };
  if (!precisaRevisar({ casa, agora, dias: l.dias })) return '';
  const itens = vencidos(await lerParaRevisao(chamar, projetos), { agora, ...l });
  marcarRevisao({ casa, agora, itens: itens.length });
  return textoDaRevisao(itens, l.maxItens, projetos);
};

const lerChave = (chave) => {
  const [tabela, id] = String(chave ?? '').split(':');
  if (!TABELAS.includes(tabela) || !/^\d+$/.test(id ?? '')) throw new Error(`chave inválida: ${chave} (ex.: preferencia:12, plano:3)`);
  return { tabela, id };
};

// vale: conta como visto agora (plano: atualizado agora, volta a contar os 14 dias)
export const manter = async (chave, chamar, agora = new Date()) => {
  const { tabela, id } = lerChave(chave);
  const dados = tabela === 'plano' ? { atualizado_em: agora.toISOString(), visto_em: agora.toISOString() } : { visto_em: agora.toISOString() };
  return chamar('atualizar', tabela, { filtro: `id=eq.${id}`, dados });
};

// arquivar: sai da busca e do início do chat; o registro fica no banco
export const arquivar = async (chave, chamar) => {
  const { tabela, id } = lerChave(chave);
  return chamar('atualizar', tabela, { filtro: `id=eq.${id}`, dados: tabela === 'plano' ? { estado: 'arquivado' } : { arquivado: true } });
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [acao, chave] = process.argv.slice(2);
  const { chamar } = await import('./cerebro.mjs');
  try {
    if (acao === 'vale') {
      const r = await manter(chave, chamar);
      process.stdout.write(r.length ? `${chave} continua valendo.\n` : `${chave} não encontrado.\n`);
    } else if (acao === 'arquivar') {
      const r = await arquivar(chave, chamar);
      process.stdout.write(r.length ? `${chave} arquivado: saiu da busca, o registro fica no banco.\n` : `${chave} não encontrado.\n`);
    } else if (acao === 'listar') {
      const itens = vencidos(await lerParaRevisao(chamar, process.argv.slice(3)));
      process.stdout.write(`${itens.map((i) => `- ${i.chave} · ${i.motivo} · ${String(i.texto ?? '').slice(0, 140)}`).join('\n') || 'Nada vencido.'}\n`);
    } else {
      process.stdout.write('uso: node revisao.mjs vale <tabela>:<id> | arquivar <tabela>:<id> | listar [projeto...]\n');
      process.exit(1);
    }
  } catch (e) {
    process.stdout.write(`${e.message}\n`);
    process.exit(1);
  }
}
