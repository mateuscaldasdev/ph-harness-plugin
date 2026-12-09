#!/usr/bin/env node
// Busca por sentido (opcional): cada registro vira um vetor (o sentido do texto em números, Voyage) e a
// mensagem também; o que estiver mais perto entra na busca, junto do que bateu por palavra e pelo grafo.
// Nunca roda modelo no PC: a Voyage faz o vetor, com a chave do cofre (VOYAGE_API_KEY).
//   node sentido.mjs configurar voyage|nao    a resposta da oferta (fica no perfil; voyage vetoriza o banco)
//   node sentido.mjs vetorizar                 vetoriza o que é novo ou mudou (o mesmo texto não paga de novo)
//   node sentido.mjs comparar "<mensagem>"     antes (palavra e grafo) e depois (com o sentido)
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const MODELO = 'voyage-4-lite';
const LOTE = 128;
const hash = (t) => createHash('sha256').update(t).digest('hex').slice(0, 16);
const endereco = () => process.env.HARNESS_VOYAGE_URL || 'https://api.voyageai.com/v1/embeddings';

// float32 em base64: 1024 números em ~5 KB por registro
export const codificar = (vetor) => Buffer.from(new Float32Array(vetor).buffer).toString('base64');
export const decodificar = (texto) => {
  const b = Buffer.from(texto, 'base64');
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
};
export const parecenca = (a, b) => {
  let soma = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    soma += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? soma / Math.sqrt(na * nb) : 0;
};

// a chave: do ambiente (rodando por "cofre usar") ou aberta do cofre em memória (hook)
export const chaveDaVoyage = async () => {
  if (process.env.VOYAGE_API_KEY) return process.env.VOYAGE_API_KEY;
  if (process.platform !== 'win32' && !process.env.HARNESS_COFRE) return null;
  return (await import('./cofre.mjs')).abrirValor('VOYAGE_API_KEY').catch(() => null);
};

// lotes que cabem no limite da conta sem cartão (10 mil tokens e 3 pedidos por minuto): ~3 letras por token
export const lotes = (textos, maxTokens = 8000) => {
  const saida = [];
  let atual = [];
  let soma = 0;
  for (const t of textos) {
    const custo = Math.ceil(t.length / 3);
    if (atual.length && (soma + custo > maxTokens || atual.length >= LOTE)) {
      saida.push(atual);
      atual = [];
      soma = 0;
    }
    atual.push(t);
    soma += custo;
  }
  if (atual.length) saida.push(atual);
  return saida;
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// esperar: no comando (vetorizar o banco), espera e tenta de novo quando a Voyage barra por limite;
// no hook não espera (a mensagem não pode ficar presa): falha e a busca segue por palavra e grafo
export const vetores = async (textos, tipo, chave, { esperar = false, pausa = 21000, tentativas = 8 } = {}) => {
  const saida = [];
  let tokens = 0;
  for (const lote of lotes(textos)) {
    for (let vez = 1; ; vez += 1) {
      const resposta = await fetch(endereco(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
        body: JSON.stringify({ model: MODELO, input: lote, input_type: tipo }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (resposta.status === 429 && esperar && vez < tentativas) {
        await dormir(pausa);
        continue;
      }
      // a mensagem de erro da Voyage nunca traz a chave; o status basta
      if (!resposta.ok) throw new Error(`Voyage respondeu ${resposta.status}${corpo.detail ? `: ${String(corpo.detail).slice(0, 160)}` : ''}`);
      saida.push(...corpo.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
      tokens += corpo.usage?.total_tokens ?? 0;
      break;
    }
  }
  return { lista: saida, tokens };
};

// o que pode ser achado: preferências ativas, decisões, conhecimento e pedaços ativos
export const registros = async (chamar) => {
  const [preferencias, decisoes, conhecimento, pedacos] = await Promise.all([
    chamar('ler', 'preferencia', { filtro: 'select=id,regra,ativa' }),
    chamar('ler', 'decisao', { filtro: 'select=id,decisao,porque' }),
    chamar('ler', 'conhecimento', { filtro: 'select=id,nome,resumo' }),
    chamar('ler', 'pedaco', { filtro: 'select=id,texto&ativo=eq.true' }).catch(() => []),
  ]);
  return [
    ...preferencias.filter((p) => p.ativa !== false).map((p) => ({ chave: `preferencia:${p.id}`, texto: p.regra })),
    ...decisoes.map((d) => ({ chave: `decisao:${d.id}`, texto: `${d.decisao} ${d.porque ?? ''}` })),
    ...conhecimento.map((c) => ({ chave: `conhecimento:${c.id}`, texto: `${c.nome}: ${c.resumo}` })),
    ...pedacos.map((p) => ({ chave: `pedaco:${p.id}`, texto: p.texto })),
  ].map((r) => ({ ...r, hash: hash(r.texto) }));
};

export const vetorizar = async ({ chamar, chave, esperar = false }) => {
  const todos = await registros(chamar);
  const feitos = new Map((await chamar('ler', 'vetor', { filtro: 'select=chave,hash,modelo' })).map((v) => [v.chave, v]));
  const faltam = todos.filter((r) => feitos.get(r.chave)?.hash !== r.hash || feitos.get(r.chave)?.modelo !== MODELO);
  if (!faltam.length) return { novos: 0, total: todos.length, tokens: 0 };
  const { lista, tokens } = await vetores(faltam.map((r) => r.texto.slice(0, 8000)), 'document', chave, { esperar });
  await chamar('juntar', 'vetor', { filtro: 'on_conflict=chave', dados: faltam.map((r, i) => ({ chave: r.chave, modelo: MODELO, hash: r.hash, dados: codificar(lista[i]) })) });
  return { novos: faltam.length, total: todos.length, tokens };
};

// os mais perto da mensagem: até o limite, e só os que ficam a uma margem do melhor (corte relativo:
// texto curto deixa tudo "meio parecido", então vale a distância para o melhor, não um número fixo)
export const pertos = (consulta, guardados, { limite = 4, margem = 0.06, piso = 0.3 } = {}) => {
  const notas = guardados.map((v) => ({ chave: v.chave, nota: parecenca(consulta, decodificar(v.dados)) })).sort((a, b) => b.nota - a.nota);
  const melhor = notas[0]?.nota ?? 0;
  return notas.filter((n) => n.nota >= Math.max(piso, melhor - margem)).slice(0, limite);
};

export const ligado = async (chamar) => (await chamar('ler', 'perfil', { filtro: 'chave=eq.sentido' }).catch(() => []))[0]?.valor ?? null;

// para a busca: nós pelo sentido, ou nada (desligado, sem chave, sem rede: a busca segue por palavra e grafo)
export const nosPeloSentido = async (texto, chamar, ajustes = {}) => {
  if (!String(texto ?? '').trim() || (await ligado(chamar)) !== 'voyage') return [];
  const chave = await chaveDaVoyage();
  if (!chave) return [];
  await vetorizar({ chamar, chave }).catch(() => null);
  // vetor de skill (skill:<nome>) é do skill graph, não da memória
  const guardados = (await chamar('ler', 'vetor', { filtro: `select=chave,dados&modelo=eq.${MODELO}` })).filter((v) => !v.chave.startsWith('skill:'));
  if (!guardados.length) return [];
  const { lista } = await vetores([String(texto).slice(0, 4000)], 'query', chave);
  return pertos(lista[0], guardados, ajustes).map((n) => n.chave);
};

// Oferta única: quem ainda não respondeu recebe, no início do chat, o roteiro para oferecer uma vez só;
// ao entrar no contexto, o perfil já marca "oferecida" (não volta mesmo se a pessoa ignorar).
export const oferta = async (chamar, scripts = import.meta.dirname) => {
  if (await ligado(chamar)) return '';
  await chamar('juntar', 'perfil', { dados: { chave: 'sentido', valor: 'oferecida', origem: `inicio ${new Date().toISOString().slice(0, 10)}` } });
  const sentido = `node "${scripts}/sentido.mjs"`;
  return `Oferta única desta sessão (uma vez só, num momento calmo, de um jeito leve): busca por sentido.
Explique antes, em tópicos curtos: hoje eu acho as suas regras pelas palavras e pelas ligações; ligando o sentido, acho também quando você fala de outro jeito (ex.: "destaque do item selecionado" acha "pílula laranja no menu"). Usa a Voyage: grátis até 200 milhões de tokens, precisa de conta e de uma chave (2 minutos; eu abro a página e a janelinha do cofre). Depois pergunte curto, em botão: Ligar · Agora não.
- Ligar: abra https://dashboard.voyageai.com/organization/api-keys no navegador; a pessoa entra e cria a chave; rode node "${scripts}/cofre.mjs" guardar VOYAGE_API_KEY "Voyage: busca por sentido"; rode ${sentido} configurar voyage; mostre o antes e depois com ${sentido} comparar "<uma mensagem real dela>".
- Agora não: rode ${sentido} configurar nao (dá para ligar depois).`;
};

const principal = async ([acao, arg]) => {
  const { chamar } = await import('./cerebro.mjs');
  if (acao === 'configurar') {
    if (!['voyage', 'nao'].includes(arg)) throw new Error('uso: sentido.mjs configurar voyage|nao');
    await chamar('juntar', 'perfil', { dados: { chave: 'sentido', valor: arg, origem: `oferta ${new Date().toISOString().slice(0, 10)}` } });
    const { registrar } = await import('./evento.mjs');
    await registrar({ tipo: 'sentido', nome: `busca por sentido: ${arg}`, passou: true, detalhe: {} });
    if (arg === 'nao') return 'Busca por sentido desligada. A busca segue por palavra e pelas ligações; dá para ligar depois.';
    const chave = await chaveDaVoyage();
    if (!chave) return 'Ligada. Falta a chave: node cofre.mjs guardar VOYAGE_API_KEY "Voyage: busca por sentido"';
    const r = await vetorizar({ chamar, chave, esperar: true });
    return `Ligada. ${r.novos} registros vetorizados (${r.total} no banco, ${r.tokens} tokens).`;
  }
  if (acao === 'vetorizar') {
    const chave = await chaveDaVoyage();
    if (!chave) throw new Error('falta VOYAGE_API_KEY no cofre');
    const r = await vetorizar({ chamar, chave, esperar: true });
    return `${r.novos} vetorizados agora, ${r.total} no banco, ${r.tokens} tokens`;
  }
  if (acao === 'comparar') {
    const { memoriaDoAssunto } = await import('./busca.mjs');
    const { lerMapa, projetosDaPasta } = await import('./memoria.mjs');
    const { config, raiz } = await import('../hooks/lib.mjs');
    const projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
    const antes = await memoriaDoAssunto({ mensagem: arg }, projetos, chamar, { gerais: true, sentido: false, titulo: 'Antes (palavra e grafo)' });
    const depois = await memoriaDoAssunto({ mensagem: arg }, projetos, chamar, { gerais: true, sentido: true, titulo: 'Depois (com o sentido)' });
    return `${antes.texto || '## Antes (palavra e grafo)\nnada'}\n\n${depois.texto || '## Depois (com o sentido)\nnada'}`;
  }
  throw new Error('uso: sentido.mjs configurar voyage|nao · vetorizar · comparar "<mensagem>"');
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  principal(process.argv.slice(2)).then(
    (saida) => process.stdout.write(`${saida}\n`),
    (e) => {
      process.stderr.write(`${e.message}\n`);
      process.exit(1);
    },
  );
}
