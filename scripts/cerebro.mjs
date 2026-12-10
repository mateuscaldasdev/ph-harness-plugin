#!/usr/bin/env node
// Memória do cérebro. Padrão: banco num arquivo no PC (banco-local.mjs), sem nada para instalar.
// Com HARNESS_API_URL: o banco do próprio usuário num servidor, pela API HTTP (PostgREST, subido pelo
// instalar-banco.mjs); serve também na nuvem, onde o proxy só deixa sair HTTP(S). O token vem de
// HARNESS_API_TOKEN ou, na nuvem, do "segredo de rede" do ambiente. Nenhum dos dois apaga.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

// No PC o plugin roda em qualquer projeto: sem HARNESS_API_URL definida, lê ~/.ph-harness/env
// (KEY=valor, fora de todo repositório). Variável definida, mesmo vazia, vence o arquivo.
export const carregarEnv = (ambiente = process.env, arquivo = ambiente.HARNESS_ENV_FILE || join(homedir(), '.ph-harness', 'env')) => {
  if (ambiente.HARNESS_API_URL !== undefined || !existsSync(arquivo)) return ambiente;
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*(HARNESS_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && ambiente[m[1]] === undefined) ambiente[m[1]] = m[2];
  }
  return ambiente;
};
carregarEnv();

export const TABELAS = ['frente', 'projeto', 'decisao', 'preferencia', 'atividade', 'verificacao', 'licao', 'sessao', 'conhecimento', 'skill', 'perfil', 'evento', 'pedaco', 'ligacao', 'vetor', 'plano'];

const AJUDA = `uso:
  cerebro ping
  cerebro ler <tabela> [filtro]            ex.: ler decisao "projeto_id=eq.ph-harness&order=id.desc&limit=5"
  cerebro gravar <tabela> '<json>'         ex.: gravar licao '{"erro":"...","trava":"...","onde":"..."}'
  cerebro atualizar <tabela> <filtro> '<json>'
  cerebro catalogo                          skills da biblioteca, 1 linha cada
  cerebro skill <nome>                      injeta a skill na atividade (pasta + pronto + lints)
  cerebro absorver <pasta>... [--frente <id>] [--origem <texto>]   guarda skill(s) na biblioteca
  cerebro manifesto [nome...] [--faltando]  o que cada skill recebe, entrega e como prova
  cerebro manifesto aplicar <pasta>         grava os manifestos <nome>.json no banco
  cerebro plugar [nome...|--pendentes]      skill graph: candidatas a ligação (semelhante, alimenta, junto-com) para avaliar
  cerebro plugar <nome> --sozinha "<por quê>"   avaliada, sem par na Biblioteca
  cerebro cadeia <skill | frente | "pedido">   skills em ordem pelas ligações (as etapas da ficha)
  cerebro plugue <nome> <arquivo.md>        gatilhos próprios da skill (formato Gatilho → ação)
  cerebro buscar "<assunto>" [--arquivo <caminho>]   o que o banco tem do assunto (recepção, etapa)
  cerebro memoria                           perfil, preferências gerais, última sessão e planos começados desta pasta
  cerebro pedacos <arquivo> [--projeto <id>]   quebra o arquivo em pedaços no banco (o mesmo texto não duplica)
  cerebro ligar '[{"de":"pedaco:40","para":"conceito:banner","tipo":"cita"}]'   liga nós do grafo
  cerebro projeto <id> <repositorio> ["nome"]   liga o repositório git (nome do remoto origin) ao projeto
  cerebro banco aqui                        copia o banco para <projeto>/.harness/cerebro.db (não apaga o original)
banco: por padrão um arquivo no PC: <projeto>/.harness/cerebro.db se existir, senão ~/.ph-harness/cerebro.db. Banco num servidor seu (Docker):
  node "${join(import.meta.dirname, 'instalar-banco.mjs')}" --servidor --url https://...
tabelas: ${TABELAS.join(', ')}`;

export const pedido = (acao, tabela, { filtro = '', dados, ambiente = process.env } = {}) => {
  const base = (ambiente.HARNESS_API_URL || '').replace(/\/+$/, '');
  if (!base) throw new Error('falta HARNESS_API_URL no ambiente');
  if (!TABELAS.includes(tabela)) throw new Error(`tabela desconhecida: ${tabela}`);
  const metodo = { ler: 'GET', gravar: 'POST', atualizar: 'PATCH', juntar: 'POST' }[acao];
  if (!metodo) throw new Error(`ação desconhecida: ${acao}`);
  if (acao === 'atualizar' && !filtro) throw new Error('atualizar sem filtro mudaria a tabela inteira');
  const preferir = acao === 'juntar' ? 'resolution=merge-duplicates,return=representation' : 'return=representation';
  return {
    url: `${base}/${tabela}${filtro ? `?${filtro.replace(/^\?/, '')}` : ''}`,
    metodo,
    cabecalhos: {
      ...(ambiente.HARNESS_API_TOKEN ? { Authorization: `Bearer ${ambiente.HARNESS_API_TOKEN}` } : {}),
      Accept: 'application/json',
      ...(metodo === 'GET' ? {} : { 'Content-Type': 'application/json', Prefer: preferir }),
    },
    corpo: dados === undefined ? undefined : JSON.stringify(dados),
  };
};

// Na nuvem a saída é por proxy (HTTPS_PROXY), e é o proxy que põe o token. O fetch do Node só usa
// o proxy com NODE_USE_ENV_PROXY=1, lido na partida; sem ele, refaz a chamada num processo filho.
export const precisaDoProxy = (ambiente = process.env) =>
  Boolean(ambiente.HTTPS_PROXY || ambiente.https_proxy) && ambiente.NODE_USE_ENV_PROXY !== '1';

const peloFilho = async (acao, tabela, { filtro, dados }) => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [fileURLToPath(import.meta.url), '__chamar', JSON.stringify({ acao, tabela, filtro, dados })],
    { env: { ...process.env, NODE_USE_ENV_PROXY: '1' }, timeout: 20_000 },
  ).catch((e) => {
    throw new Error(String(e.stderr || e.message).split('\n')[0]);
  });
  return stdout.trim() ? JSON.parse(stdout) : null;
};

export const modoLocal = (ambiente = process.env) => !ambiente.HARNESS_API_URL;

export const chamar = async (acao, tabela, opcoes = {}) => {
  if (modoLocal(opcoes.ambiente ?? process.env)) {
    const { chamarLocal } = await import('./banco-local.mjs');
    return chamarLocal(acao, tabela, opcoes);
  }
  if (precisaDoProxy(opcoes.ambiente ?? process.env)) return peloFilho(acao, tabela, opcoes);
  const p = pedido(acao, tabela, opcoes);
  const r = await fetch(p.url, { method: p.metodo, headers: p.cabecalhos, body: p.corpo, signal: AbortSignal.timeout(15_000) });
  const texto = await r.text();
  if (!r.ok) throw new Error(`API ${r.status}: ${texto.slice(0, 300)}`);
  return texto ? JSON.parse(texto) : null;
};

// Usado pelo hook pronto: grava a atividade e o resultado de cada comando do pronto.
// A atividade da linha não traz "resultado" (traz a ficha) e pode citar projeto ou frente que o banco
// ainda não tem: o projeto nasce com o nome dado; frente desconhecida fica vazia.
export const registrarAtividade = async (atividade, falhas = [], ambiente = process.env, pasta = process.env.CLAUDE_PROJECT_DIR || process.cwd()) => {
  const fechada = ['pronta', 'bloqueada', 'cancelada'].includes(atividade.estado);
  let projeto = atividade.projeto;
  if (projeto) {
    const [existe] = await chamar('ler', 'projeto', { ambiente, filtro: `select=id&id=eq.${encodeURIComponent(projeto)}` });
    if (!existe) await chamar('gravar', 'projeto', { ambiente, dados: { id: projeto, nome: projeto } });
  } else projeto = await (await import('./memoria.mjs')).ligarPasta(pasta);
  if (!projeto) return false;
  const frente = atividade.frente ? (await chamar('ler', 'frente', { ambiente, filtro: `select=id&id=eq.${encodeURIComponent(atividade.frente)}` }))[0]?.id ?? null : null;
  await chamar('juntar', 'atividade', {
    ambiente,
    dados: {
      id: atividade.id,
      projeto_id: projeto,
      frente_id: frente,
      resultado: atividade.resultado ?? atividade.ficha?.sai ?? atividade.id,
      skill: atividade.skill ?? null,
      pronto: atividade.pronto ?? [],
      estado: atividade.estado,
      tentativas: atividade.tentativas ?? 0,
      fechado_em: fechada ? new Date().toISOString() : null,
    },
  });
  const falhou = (nome) => falhas.find((f) => f.startsWith(`${nome}:`));
  const linhas = (atividade.pronto ?? []).map(({ nome }) => ({
    atividade_id: atividade.id,
    regra: nome,
    passou: !falhou(nome),
    evidencia: falhou(nome)?.slice(0, 2000) ?? 'passou',
  }));
  if (linhas.length) await chamar('gravar', 'verificacao', { ambiente, dados: linhas });
  // etapa feita: a entrega fica ligada à skill e à atividade no grafo
  await (await import('./grafo.mjs')).ligarEntregas(atividade, pasta, { chamar: (a, t, o = {}) => chamar(a, t, { ...o, ambiente }) }).catch(() => null);
  return true;
};

const principal = async ([acao, tabela, ...resto]) => {
  if (!acao || acao === 'ajuda') return AJUDA;
  if (acao === 'ping') {
    const projetos = await chamar('ler', 'projeto', { filtro: 'select=id' });
    const onde = modoLocal() ? `arquivo no PC (${(await import('./banco-local.mjs')).caminhoDoBanco()})` : process.env.HARNESS_API_URL;
    return `ok, banco: ${onde}. Projetos: ${projetos.map((p) => p.id).join(', ') || 'nenhum'}`;
  }
  if (acao === 'banco' && tabela === 'aqui') {
    const { raiz } = await import('../hooks/lib.mjs');
    const { origem, destino, gitignore } = (await import('./banco-local.mjs')).trazerParaProjeto(raiz());
    return `banco copiado de ${origem} para ${destino} (o original ficou)${gitignore ? '; .gitignore ganhou /.harness/cerebro.db*' : ''}. Daqui em diante, nesta pasta, o harness usa o novo.`;
  }
  if (acao === '__chamar') {
    const { acao: a, tabela: t, filtro, dados } = JSON.parse(tabela);
    return JSON.stringify(await chamar(a, t, { filtro, dados }));
  }
  if (['catalogo', 'skill', 'absorver', 'manifesto', 'plugar', 'cadeia', 'plugue'].includes(acao)) {
    const { comando } = await import('./biblioteca.mjs');
    return comando(acao, [tabela, ...resto].filter((x) => x !== undefined), chamar);
  }
  if (acao === 'projeto') {
    const [repositorio, nome] = resto;
    if (!tabela || !repositorio) throw new Error('uso: cerebro projeto <id> <repositorio> ["nome"]');
    // projeto que já existe só ganha o repositório (e o nome, se veio); senão nasce
    const mudou = await chamar('atualizar', 'projeto', { filtro: `id=eq.${tabela}`, dados: { repositorio, ...(nome ? { nome } : {}) } });
    const linhas = mudou?.length ? mudou : await chamar('gravar', 'projeto', { dados: { id: tabela, repositorio, nome: nome ?? tabela } });
    return JSON.stringify(linhas);
  }
  if (acao === 'buscar') {
    // a busca da recepção e de cada etapa: tudo o que vale para o assunto, gerais incluídas, sem cortar o já visto
    const args = [tabela, ...resto].filter((x) => x !== undefined);
    const i = args.indexOf('--arquivo');
    const arquivo = i >= 0 ? args.splice(i, 2)[1] : null;
    const { memoriaDoAssunto, termos, termosDoCaminho } = await import('./busca.mjs');
    const { lerMapa, projetosDaPasta } = await import('./memoria.mjs');
    const { config, raiz } = await import('../hooks/lib.mjs');
    const projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
    const buscados = [...new Set([...termos(args.join(' ')), ...(arquivo ? termosDoCaminho(arquivo) : [])])];
    const { texto } = await memoriaDoAssunto({ buscados, arquivo }, projetos, chamar, { gerais: true, titulo: 'Memória do assunto (cerebro buscar)' });
    // skill citada pelo nome: o que já foi entregue com ela (grafo da entrega)
    const citadas = (await chamar('ler', 'skill', { filtro: 'select=nome' })).map((s) => s.nome).filter((n) => args.join(' ').toLowerCase().split(/[^\w.-]+/).includes(n.toLowerCase()));
    const { feitosCom } = await import('./plugue.mjs');
    const feitos = (await Promise.all(citadas.map(async (n) => ({ n, lista: await feitosCom(n, chamar) })))).filter((x) => x.lista.length);
    const extra = feitos.map((x) => `Já feito com ${x.n}: ${x.lista.slice(0, 5).join(' · ')}`).join('\n');
    return [texto, extra].filter(Boolean).join('\n\n') || 'nada no banco para este assunto';
  }
  if (acao === 'memoria') {
    // o que saiu da largada, sob demanda: perfil, preferências gerais, última sessão, planos começados
    const { lerMapa, lerMemoria, montarResumo, projetosDaPasta } = await import('./memoria.mjs');
    const { config, raiz } = await import('../hooks/lib.mjs');
    const projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
    return montarResumo(await lerMemoria(projetos), fileURLToPath(import.meta.url));
  }
  if (acao === 'pedacos') {
    const args = [tabela, ...resto].filter((x) => x !== undefined);
    const i = args.indexOf('--projeto');
    const projeto = i >= 0 ? args.splice(i, 2)[1] : null;
    const { pedacos } = await import('./grafo.mjs');
    const lista = await pedacos(args[0], { projeto, chamar });
    return [`${lista.length} pedaços guardados. Ligue cada um aos conceitos de que fala (cerebro ligar):`, ...lista.map((p) => `- pedaco:${p.id} (${p.ordem}) ${p.inicio}`)].join('\n');
  }
  if (acao === 'ligar') {
    const { ligar } = await import('./grafo.mjs');
    return `${(await ligar(JSON.parse(tabela), { chamar })).length} ligações gravadas`;
  }
  if (acao === 'registrar') return String(await registrarAtividade(JSON.parse(readFileSync(tabela, 'utf8'))));
  const [a, b] = resto;
  const opcoes = acao === 'ler' ? { filtro: a } : acao === 'gravar' ? { dados: JSON.parse(a) } : { filtro: a, dados: JSON.parse(b) };
  return JSON.stringify(await chamar(acao, tabela, opcoes), null, 2);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  principal(process.argv.slice(2)).then(
    (saida) => process.stdout.write(`${saida}\n`),
    (erro) => {
      process.stderr.write(`${erro.message}\n${AJUDA}\n`);
      process.exit(1);
    },
  );
}
