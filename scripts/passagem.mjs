// Passagem: o registro da sessão antes de limpar o chat. Sem ela completa (feito, falta, próximo passo)
// e com correção ou preferência sem gravar, a harness não libera o pedido de /clear.
// Triagem: conversa solta (tipo "solta") fecha com uma linha; chat com conteúdo (tipo "conteudo", o padrão)
// leva cada item ao banco (preferência, decisão, plano começado, conhecimento) antes de liberar o /clear.
// Fica em .harness/passagem.json (o chat novo começa com ela) e na tabela sessao do banco.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { marca, TIPOS } from './correcao.mjs';

const OBRIGATORIOS = { feito: 'o que foi feito', falta: 'o que falta', proximo: 'o próximo passo' };
const LISTAS = ['decisoes', 'preferencias', 'arquivos', 'planos', 'conhecimento'];
const ESTADOS_PLANO = ['andando', 'parado', 'feito', 'arquivado'];

const texto = (v) => (typeof v === 'string' ? v.trim() : '');
const ehSolta = (p) => p.tipo === 'solta';

// item já gravado antes (só referência): {id: N} ou o número
const jaNoBanco = (i) => typeof i === 'number' || (i && typeof i === 'object' && i.id != null && Object.keys(i).length === 1);

// cada item que vai ao banco, já no formato da tabela (sem projeto nem origem)
const ITENS = {
  preferencias: { tabela: 'preferencia', ler: (i) => (typeof i === 'string' ? { regra: i } : { regra: texto(i.regra), vale_ate: i.vale_ate }), ok: (x) => x.regra, falta: 'preferência sem regra' },
  decisoes: { tabela: 'decisao', ler: (i) => (typeof i === 'string' ? { decisao: i } : { decisao: texto(i.decisao), porque: i.porque, vale_ate: i.vale_ate, substitui: i.substitui }), ok: (x) => x.decisao, falta: 'decisão sem texto' },
  planos: {
    tabela: 'plano',
    ler: (i) => (typeof i === 'string' ? { titulo: i, estado: 'andando' } : { titulo: texto(i.titulo), nota: i.nota, estado: i.estado ?? 'andando' }),
    ok: (x) => x.titulo && ESTADOS_PLANO.includes(x.estado),
    falta: `plano sem título ou com estado fora de ${ESTADOS_PLANO.join('/')}`,
  },
  conhecimento: {
    tabela: 'conhecimento',
    ler: (i) => ({ nome: texto(i?.nome), resumo: texto(i?.resumo), texto: texto(i?.texto) || texto(i?.resumo), vale_ate: i?.vale_ate }),
    ok: (x) => x.nome && x.resumo,
    falta: 'conhecimento sem nome ou resumo',
  },
};

// itens a gravar: [{lista, tabela, dados}]
export const itensDaPassagem = (p = {}) =>
  Object.entries(ITENS).flatMap(([lista, def]) => (Array.isArray(p[lista]) ? p[lista] : []).filter((i) => !jaNoBanco(i)).map((i) => ({ lista, tabela: def.tabela, dados: def.ler(i) })));

// o que falta para a passagem estar completa (lista vazia = completa)
export const faltasDaPassagem = (p = {}) => {
  if (p.tipo != null && !['solta', 'conteudo'].includes(p.tipo)) return ['tipo: "solta" (conversa sem conteúdo) ou "conteudo"'];
  if (ehSolta(p)) {
    const faltas = texto(p.feito) ? [] : ['uma linha do que foi a conversa (feito)'];
    if (itensDaPassagem(p).length) faltas.push('conversa solta não leva itens ao banco: use tipo "conteudo"');
    return faltas;
  }
  const faltas = Object.entries(OBRIGATORIOS).filter(([k]) => !texto(p[k])).map(([, nome]) => nome);
  for (const k of LISTAS) if (p[k] != null && !Array.isArray(p[k])) faltas.push(`${k} tem que ser lista`);
  for (const { lista, dados } of itensDaPassagem(p)) if (!ITENS[lista].ok(dados)) faltas.push(ITENS[lista].falta);
  return [...new Set(faltas)];
};

// correção ou preferência marcada nesta sessão e ainda não gravada no banco
export const pendenciasDaSessao = (sessao, casa) => TIPOS.map((tipo) => marca(sessao, casa, tipo)).filter(Boolean);

const arquivo = (raiz) => join(raiz, '.harness', 'passagem.json');

export const lerPassagem = (raiz) => {
  try {
    return existsSync(arquivo(raiz)) ? JSON.parse(readFileSync(arquivo(raiz), 'utf8')) : null;
  } catch {
    return null;
  }
};

const contaGravados = (p) => Object.values(p.gravados ?? {}).reduce((s, ids) => s + (Array.isArray(ids) ? ids.filter((id) => id != null).length : 0), 0);

// passagem válida desta sessão: completa, sem pendência aberta e, com conteúdo, com os itens no banco
export const passagemValida = (raiz, sessao, casa) => {
  const p = lerPassagem(raiz);
  if (!p || p.sessao !== sessao) return false;
  if (faltasDaPassagem(p).length || pendenciasDaSessao(sessao, casa).length) return false;
  return contaGravados(p) >= itensDaPassagem(p).length;
};

const resumoCurto = (t) => (t.length > 110 ? `${t.slice(0, 109)}…` : t);
const hash = (t) => createHash('sha1').update(String(t).toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
const slug = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// leva os itens ao banco; o mesmo item numa outra passagem atualiza, não duplica (origem)
const levarAoBanco = async (itens, projeto, chamar) => {
  if (!itens.length) return {};
  if (!(await chamar('ler', 'projeto', { filtro: `id=eq.${encodeURIComponent(projeto)}` })).length) await chamar('gravar', 'projeto', { dados: { id: projeto, nome: projeto } });
  const gravados = {};
  for (const { tabela, dados } of itens) {
    const limpo = Object.fromEntries(Object.entries(dados).filter(([, v]) => v != null && v !== ''));
    const linha = {
      preferencia: () => ({ ...limpo, tipo: 'faca', projeto_id: projeto, resumo: resumoCurto(limpo.regra), origem: `passagem:${projeto}:${hash(limpo.regra)}` }),
      decisao: () => ({ ...limpo, projeto_id: projeto, quem: 'usuário', origem: `passagem:${projeto}:${hash(limpo.decisao)}` }),
      plano: () => ({ ...limpo, projeto_id: projeto, origem: `plano:${projeto}:${slug(limpo.titulo)}`, atualizado_em: new Date().toISOString() }),
      conhecimento: () => ({ ...limpo, projeto_id: projeto, tipo: 'projeto', origem: `passagem:${projeto}:${slug(limpo.nome)}`, atualizado_em: new Date().toISOString() }),
    }[tabela]();
    const [r] = await chamar('juntar', tabela, { filtro: 'on_conflict=origem', dados: linha });
    (gravados[tabela] ??= []).push(r?.id ?? null);
  }
  return gravados;
};

const comPrazo = (promessa, ms = 4000) => Promise.race([promessa, new Promise((_, falha) => setTimeout(() => falha(new Error('banco não respondeu')), ms).unref())]);

export const gravarPassagem = async (dados, { raiz, sessao, casa, chamar, agora = new Date() } = {}) => {
  const sess = sessao ?? dados.sessao ?? null;
  if (!sess) return { ok: false, faltas: ['a sessão (session_id, vem no aviso do hook)'] };
  const faltas = faltasDaPassagem(dados);
  const pendentes = pendenciasDaSessao(sess, casa).map((m) => `${m.tipo === 'preferencia' ? 'preferência' : 'correção'} sem gravar: "${m.trecho}"`);
  if (faltas.length || pendentes.length) return { ok: false, faltas, pendentes };
  const solta = ehSolta(dados);
  const passagem = solta ? { tipo: 'solta', feito: texto(dados.feito), sessao: sess, em: agora.toISOString() } : { tipo: 'conteudo', ...dados, sessao: sess, em: agora.toISOString() };
  if (!solta) for (const k of LISTAS) passagem[k] = passagem[k] ?? [];
  const projeto = dados.projeto_id ?? raiz.split(/[\\/]/).filter(Boolean).pop();
  const gravar = chamar ?? (await import('./cerebro.mjs')).chamar;
  // com conteúdo: os itens vão ao banco antes; sem banco, a passagem não vale (o longo prazo ficaria vazio)
  const itens = itensDaPassagem(passagem);
  if (itens.length) {
    try {
      passagem.gravados = await comPrazo(levarAoBanco(itens, projeto, gravar), 8000);
    } catch (e) {
      return { ok: false, faltas: [], pendentes: [`itens não foram ao banco (${e.message}): tente de novo`] };
    }
  }
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(arquivo(raiz), JSON.stringify(passagem, null, 2));
  let banco = false;
  try {
    await comPrazo(gravar('gravar', 'sessao', { dados: { projeto_id: projeto, resumo: passagem } }));
    banco = true;
  } catch {
    banco = false; // o arquivo basta para a retomada; os itens já estão no banco
  }
  return { ok: true, passagem, banco, itens: itens.length };
};

// Rede de segurança: limpou sem passagem, ela sai do histórico (pedidos do usuário, atividade, arquivos editados).
const corta = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
export const pedidoDoUsuario = (e) => {
  if (e.type !== 'user' || e.isSidechain || e.isMeta) return null;
  const c = e.message?.content;
  const texto = typeof c === 'string' ? c : Array.isArray(c) && !c.some((x) => x.type === 'tool_result') ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
  const limpo = texto.replace(/<(system-reminder|ide_[\w-]+|local-command-[\w-]+|command-[\w-]+)>[\s\S]*?<\/\1>/g, '').trim();
  return limpo || null;
};

export const passagemDoHistorico = (historico, atividade = null) => {
  let linhas = [];
  try {
    linhas = readFileSync(historico, 'utf8').split('\n');
  } catch {
    return null;
  }
  const pedidos = [];
  const arquivos = new Set();
  for (const l of linhas) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const pedido = pedidoDoUsuario(e);
    if (pedido) pedidos.push(corta(pedido.replace(/\s+/g, ' '), 200));
    if (e.type === 'assistant' && !e.isSidechain) {
      for (const c of e.message?.content ?? []) {
        if (c.type === 'tool_use' && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name)) arquivos.add(c.input?.file_path ?? c.input?.notebook_path);
      }
    }
  }
  if (!pedidos.length) return null;
  const proxima = (atividade?.etapas ?? []).find((e) => !e.feito);
  // nada editado e nenhuma atividade aberta: conversa solta, uma linha basta
  const aberta = atividade && ['andando', 'bloqueada'].includes(atividade.estado);
  if (!arquivos.size && !aberta) return { automatica: true, tipo: 'solta', feito: `conversa sem trabalho: ${pedidos.slice(-3).join(' | ')}` };
  return {
    automatica: true,
    feito: `chat limpo sem passagem; pedidos do usuário: ${pedidos.slice(-8).join(' | ')}`,
    falta: proxima ? `etapa "${proxima.nome}" da atividade ${atividade.id}` : atividade && ['andando', 'bloqueada'].includes(atividade.estado) ? `fechar a atividade ${atividade.id}` : 'não registrado (passagem automática)',
    proximo: proxima ? proxima.nome : 'confirmar com o usuário onde parou',
    decisoes: [],
    preferencias: [],
    arquivos: [...arquivos].filter(Boolean).slice(-30),
  };
};

// texto para o início do chat: o que a sessão anterior deixou
export const textoDaPassagem = (p) => {
  if (!p) return '';
  if (p.tipo === 'solta') return `## Chat anterior (${String(p.em ?? '').slice(0, 16).replace('T', ' ')}): conversa solta, nada a retomar\n${corta(String(p.feito), 200)}`;
  // ponteiro, não cópia: o que foi ao banco aparece pelo número; arquivos e commit, pelo caminho
  const NOMES = { decisao: 'decisão', preferencia: 'preferência', plano: 'plano', conhecimento: 'conhecimento' };
  const noBanco = Object.entries(p.gravados ?? {}).flatMap(([t, ids]) => (ids ?? []).filter((id) => id != null).map((id) => `${NOMES[t] ?? t} #${id}`));
  const referidos = Object.entries(ITENS).flatMap(([lista, def]) => (p[lista] ?? []).filter(jaNoBanco).map((i) => `${NOMES[def.tabela]} #${i?.id ?? i}`));
  const arquivos = p.arquivos ?? [];
  const olhar = [
    ...arquivos.slice(-3),
    ...(arquivos.length > 3 ? [`+${arquivos.length - 3} arquivo(s)`] : []),
    ...(texto(p.commit) ? [`commit ${p.commit}`] : []),
    ...noBanco,
    ...referidos,
  ];
  return [
    `Passagem do chat anterior (${String(p.em ?? '').slice(0, 16).replace('T', ' ')}${p.automatica ? ', montada sozinha do histórico: confira com o usuário' : ''}): .harness/passagem.json`,
    `feito: ${corta(String(p.feito), 160)}`,
    `próximo passo: ${corta(String(p.proximo), 120)}`,
    ...(olhar.length ? [`onde olhar: ${corta(olhar.join(' · '), 300)}`] : []),
  ].join('\n');
};

// entra no início do chat depois de /clear (ou de compactar) e, fora disso, uma vez só
export const retomar = (raiz, origem = 'startup') => {
  const p = lerPassagem(raiz);
  if (!p) return '';
  const depoisDeLimpar = origem === 'clear' || origem === 'compact';
  if (!depoisDeLimpar && p.retomadaEm) return '';
  if (!p.retomadaEm) writeFileSync(arquivo(raiz), JSON.stringify({ ...p, retomadaEm: new Date().toISOString() }, null, 2));
  return textoDaPassagem(p);
};

export const USO = `uso: node passagem.mjs gravar '<json>' <sessao>
  conversa solta (nada a levar): {"tipo":"solta","feito":"uma linha"}
  chat com conteúdo: {"feito":"...","falta":"...","proximo":"...","arquivos":[],"commit":"<hash, se houve>",
    "preferencias":["regra" | {"id":N} já gravada],"decisoes":["texto" | {"decisao","porque","vale_ate","substitui":N}],
    "planos":[{"titulo","estado":"andando|parado|feito|arquivado","nota"}],"conhecimento":[{"nome","resumo","texto","vale_ate"}]}`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, json, sessao] = process.argv.slice(2);
  const raiz = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (cmd !== 'gravar' || !json) {
    process.stdout.write(`${USO}\n`);
    process.exit(1);
  }
  const r = await gravarPassagem(JSON.parse(json), { raiz, sessao });
  if (!r.ok) {
    process.stdout.write(`passagem NÃO gravada.\n${[...(r.faltas ?? []).map((f) => `falta: ${f}`), ...(r.pendentes ?? [])].join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`passagem gravada${r.itens ? `, ${r.itens} item(ns) levados ao banco` : ''}${r.banco ? ' (arquivo e banco)' : ' (arquivo; sessão fora do banco)'}. Peça ao usuário para rodar /clear.\n`);
}
