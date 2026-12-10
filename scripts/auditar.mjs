#!/usr/bin/env node
// Auditoria da carga do Claude Code: o que entra na janela de todo chat (descrições de skills,
// comandos e agentes de cada plugin ligado, skills avulsas, CLAUDE.md, memória, MCPs), quanto custa
// e o que foi usado nos últimos dias. Só lê; quem aplica é aplicar.mjs, com o ok do usuário.
//   node auditar.mjs [--dias 30] [--json] [--nao-marcar]   (marca como auditado: some o aviso do início)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { frontmatter } from './biblioteca.mjs';
import { inicioDoProjeto } from './contexto.mjs';

const lerJson = (arq) => { try { return JSON.parse(readFileSync(arq, 'utf8')); } catch { return {}; } };
// skills que vêm com o Claude: padrão mesmo quando o manifesto da conta não diz a origem
export const PADRAO_CLAUDE = new Set(['docx', 'pptx', 'xlsx', 'pdf', 'skill-creator', 'deep-research', 'computer-use']);
const pastas = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);
const arquivos = (dir, ext) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)) : []);
export const tokens = (caracteres) => Math.ceil(caracteres / 4);

// o que fica sempre na janela: nome + descrição
const custoDe = (arquivo, nomePadrao) => {
  const fm = frontmatter(readFileSync(arquivo, 'utf8'));
  const nome = fm.name ?? nomePadrao;
  return { nome, caracteres: nome.length + (fm.description ?? '').length };
};

export const itensDaPasta = (raiz) => [
  ...pastas(join(raiz, 'skills')).filter((d) => existsSync(join(raiz, 'skills', d, 'SKILL.md'))).map((d) => ({ tipo: 'skill', pasta: join(raiz, 'skills', d), ...custoDe(join(raiz, 'skills', d, 'SKILL.md'), d) })),
  ...arquivos(join(raiz, 'commands'), '.md').map((f) => ({ tipo: 'comando', ...custoDe(join(raiz, 'commands', f), basename(f, '.md')) })),
  ...arquivos(join(raiz, 'agents'), '.md').map((f) => ({ tipo: 'agente', ...custoDe(join(raiz, 'agents', f), basename(f, '.md')) })),
];

// plugins ligados: configurações do usuário < projeto < local (a última vence)
export const pluginsLigados = (casa, projeto) => {
  const fontes = [join(casa, '.claude', 'settings.json'), join(projeto, '.claude', 'settings.json'), join(projeto, '.claude', 'settings.local.json')];
  const ligados = {};
  for (const f of fontes) Object.assign(ligados, lerJson(f).enabledPlugins ?? {});
  const instalados = lerJson(join(casa, '.claude', 'plugins', 'installed_plugins.json')).plugins ?? {};
  return Object.entries(ligados)
    .filter(([, on]) => on)
    .map(([id]) => {
      const entradas = instalados[id] ?? [];
      const e = entradas.find((x) => x.scope === 'user') ?? entradas.find((x) => x.projectPath?.toLowerCase() === projeto.toLowerCase()) ?? entradas[0];
      return { id, caminho: e?.installPath ?? null };
    });
};

export const slugProjeto = (projeto) => projeto.replace(/[^A-Za-z0-9]/g, '-');

export const inventario = (casa = homedir(), projeto = process.env.CLAUDE_PROJECT_DIR || process.cwd()) => {
  const itens = [];
  for (const { id, caminho } of pluginsLigados(casa, projeto)) {
    if (!caminho || !existsSync(caminho)) {
      itens.push({ origem: 'plugin', plugin: id, tipo: 'plugin', nome: id, caracteres: 0, nota: 'ligado mas não instalado' });
      continue;
    }
    for (const i of itensDaPasta(caminho)) itens.push({ origem: 'plugin', plugin: id, ...i });
    if (existsSync(join(caminho, '.mcp.json'))) for (const nome of Object.keys(lerJson(join(caminho, '.mcp.json')).mcpServers ?? lerJson(join(caminho, '.mcp.json')))) itens.push({ origem: 'plugin', plugin: id, tipo: 'mcp', nome, caracteres: 0 });
    const ganchos = lerJson(join(caminho, 'hooks', 'hooks.json')).hooks ?? {};
    for (const ev of ['SessionStart', 'UserPromptSubmit']) if (ganchos[ev]) itens.push({ origem: 'plugin', plugin: id, tipo: 'hook', nome: `${id} ${ev}`, caracteres: 0, nota: 'injeta texto; tamanho não medido' });
  }
  for (const [origem, dir] of [['avulsa', join(casa, '.claude')], ['projeto', join(projeto, '.claude')]]) {
    for (const i of itensDaPasta(dir)) itens.push({ origem, ...i });
  }
  for (const conta of pastas(join(casa, '.claude', 'skills', 'synced'))) {
    // o manifesto diz de onde veio cada skill: "anthropic-*" é padrão do Claude, o resto a pessoa instalou
    const fontes = new Map((lerJson(join(casa, '.claude', 'skills', 'synced', conta, 'manifest.json')).skills ?? []).map((s) => [s.name, s.source ?? '']));
    for (const d of pastas(join(casa, '.claude', 'skills', 'synced', conta))) {
      const arq = join(casa, '.claude', 'skills', 'synced', conta, d, 'SKILL.md');
      if (!existsSync(arq)) continue;
      const item = custoDe(arq, d);
      itens.push({ origem: 'conta', tipo: 'skill', ...item, padrao: String(fontes.get(item.nome) ?? '').startsWith('anthropic') || PADRAO_CLAUDE.has(item.nome) });
    }
  }
  const contexto = [
    ['CLAUDE.md global', join(casa, '.claude', 'CLAUDE.md')],
    ['CLAUDE.md do projeto', join(projeto, 'CLAUDE.md')],
    ['CLAUDE.md em .claude', join(projeto, '.claude', 'CLAUDE.md')],
    ['CLAUDE.local.md', join(projeto, 'CLAUDE.local.md')],
    ['MEMORY.md', join(casa, '.claude', 'projects', slugProjeto(projeto), 'memory', 'MEMORY.md')],
  ];
  for (const [nome, arq] of contexto) if (existsSync(arq)) itens.push({ origem: 'arquivo', tipo: 'contexto', nome, arquivo: arq, caracteres: statSync(arq).size });
  const conf = lerJson(join(casa, '.claude.json'));
  const mcps = [...Object.keys(conf.mcpServers ?? {}).map((n) => [n, 'usuário']), ...Object.keys(conf.projects?.[projeto]?.mcpServers ?? {}).map((n) => [n, 'projeto']), ...Object.keys(lerJson(join(projeto, '.mcp.json')).mcpServers ?? {}).map((n) => [n, '.mcp.json'])];
  for (const [nome, escopo] of mcps) itens.push({ origem: 'mcp', tipo: 'mcp', nome, escopo, caracteres: 0 });
  // custo real dos servidores MCP (nomes das ferramentas adiadas + instruções), medido no último chat
  const hist = ultimoHistorico(casa, projeto);
  if (hist) {
    for (const [servidor, medida] of cargaMcp(readFileSync(hist, 'utf8').split('\n'))) {
      const item = itens.find((i) => i.tipo === 'mcp' && normalizarMcp(i.nome) === servidor);
      if (item) Object.assign(item, medida);
      // conector (claude_ai_*) a pessoa liga; o resto vem com o app do Claude (navegador, artifacts, IDE): padrão
      else if (servidor.startsWith('claude_ai_')) itens.push({ origem: 'conector', tipo: 'mcp', nome: servidor, ...medida });
      else itens.push({ origem: 'app', tipo: 'mcp', nome: servidor, ...medida, padrao: true });
    }
  }
  return itens;
};

// "claude.ai Gmail" (instruções) e "mcp__claude_ai_Gmail__x" (ferramenta) viram a mesma chave
export const normalizarMcp = (nome) => nome.replace(/[^A-Za-z0-9-]/g, '_');

// refaz o estado final das listas que o Claude Code anexa ao chat (deltas de ferramentas e instruções)
export const cargaMcp = (linhas) => {
  const ferramentas = new Map();
  const instrucoes = new Map();
  for (const l of linhas) {
    if (!l.includes('_delta"')) continue;
    let a;
    try {
      a = JSON.parse(l).attachment;
    } catch {
      continue;
    }
    if (a?.type === 'deferred_tools_delta') {
      (a.addedNames ?? []).forEach((n, i) => ferramentas.set(n, a.addedLines?.[i] ?? n));
      for (const n of a.removedNames ?? []) ferramentas.delete(n);
    } else if (a?.type === 'mcp_instructions_delta') {
      (a.addedNames ?? []).forEach((n, i) => instrucoes.set(normalizarMcp(n), a.addedBlocks?.[i] ?? ''));
      for (const n of a.removedNames ?? []) instrucoes.delete(normalizarMcp(n));
    }
  }
  const carga = new Map();
  const somar = (s, ferr, chars) => {
    const atual = carga.get(s) ?? { ferramentas: 0, caracteres: 0 };
    carga.set(s, { ferramentas: atual.ferramentas + ferr, caracteres: atual.caracteres + chars });
  };
  for (const [nome, linha] of ferramentas) {
    const m = nome.match(/^mcp__(.+?)__/);
    if (m) somar(m[1], 1, linha.length + 1);
  }
  for (const [s, bloco] of instrucoes) somar(s, 0, bloco.length);
  return carga;
};

export const ultimoHistorico = (casa, projeto) => {
  const maisNovo = (dirs) =>
    dirs
      .flatMap((d) => arquivos(d, '.jsonl').map((f) => join(d, f)))
      .map((f) => [f, statSync(f).mtimeMs])
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const base = join(casa, '.claude', 'projects');
  return maisNovo([join(base, slugProjeto(projeto))]) ?? maisNovo(pastas(base).map((p) => join(base, p)));
};

// uso nos históricos (~/.claude/projects/*/*.jsonl) dos últimos N dias
export const contarUso = (linhas, uso = new Map()) => {
  const mais = (k) => uso.set(k, (uso.get(k) ?? 0) + 1);
  for (const l of linhas) {
    for (const m of l.matchAll(/"name":"Skill","input":\{"skill":"([^"]+)"/g)) mais(`skill:${m[1]}`);
    for (const m of l.matchAll(/<command-name>\/?([^<\s]+)<\/command-name>/g)) mais(`skill:${m[1]}`);
    for (const m of l.matchAll(/"subagent_type":"([^"]+)"/g)) mais(`agente:${m[1]}`);
    for (const m of l.matchAll(/"name":"mcp__([^"]+?)__[^"]+","input"/g)) mais(`mcp:${m[1]}`);
    // skill lida direto pelo arquivo (o método manda ler o poteto-mode) ou injetada da biblioteca
    for (const m of l.matchAll(/"name":"Read","input":\{"file_path":"[^"]*?skills(?:\\\\|\/)+([^\\/"]+)(?:\\\\|\/)+SKILL\.md"/g)) mais(`skill:${m[1]}`);
    for (const m of l.matchAll(/cerebro\.mjs\\?"? skill ([\w-]+)/g)) mais(`skill:${m[1]}`);
  }
  return uso;
};

export const usoRecente = (casa = homedir(), dias = 30) => {
  const limite = Date.now() - dias * 86_400_000;
  const uso = new Map();
  const projetosMcp = new Map();
  const base = join(casa, '.claude', 'projects');
  for (const p of pastas(base)) {
    for (const f of arquivos(join(base, p), '.jsonl')) {
      const arq = join(base, p, f);
      if (statSync(arq).mtimeMs < limite) continue;
      const texto = readFileSync(arq, 'utf8');
      contarUso(texto.split('\n'), uso);
      // em que projetos cada MCP foi usado (para propor desligar só onde não serve)
      for (const m of texto.matchAll(/"name":"mcp__([^"]+?)__[^"]+","input"/g)) {
        if (!projetosMcp.has(m[1])) projetosMcp.set(m[1], new Set());
        projetosMcp.get(m[1]).add(p.toLowerCase());
      }
    }
  }
  uso.projetosMcp = projetosMcp;
  return uso;
};

// chave de uso de cada item, no formato que aparece nos históricos
const prefixoPlugin = (id) => id.split('@')[0];
export const chavesDeUso = (item) => {
  if (item.tipo === 'mcp') return item.origem === 'plugin' ? [`mcp:plugin_${prefixoPlugin(item.plugin)}_${item.nome}`, `mcp:${item.nome}`] : [`mcp:${item.nome}`];
  if (item.tipo === 'agente') return item.plugin ? [`agente:${prefixoPlugin(item.plugin)}:${item.nome}`, `agente:${item.nome}`] : [`agente:${item.nome}`];
  if (item.tipo === 'skill' || item.tipo === 'comando') return item.plugin ? [`skill:${prefixoPlugin(item.plugin)}:${item.nome}`, `skill:${item.nome}`] : [`skill:${item.nome}`, `skill:anthropic-skills:${item.nome}`];
  return [];
};
export const usosDe = (item, uso) => chavesDeUso(item).reduce((s, k) => s + (uso.get(k) ?? 0), 0);

const PROPRIO = 'ph-harness';
// plugins que o método do PH Harness usa: nunca propor tirar
const DEPENDENCIAS = {};
const LIMITE_CONTEXTO = 4000;

// uma proposta por grupo: plugin inteiro, skill avulsa, skill da conta, arquivo de contexto, MCP
// o que o usuário mandou manter: ~/.ph-harness/manter.json, lista de nomes (fica fora do plugin, sobrevive à atualização)
export const listaManter = (casa = homedir()) => {
  const lista = lerJson(join(casa, '.ph-harness', 'manter.json'));
  return new Set(Array.isArray(lista) ? lista.map((n) => String(n).toLowerCase()) : []);
};

export const propor = (itens, uso, projeto = process.env.CLAUDE_PROJECT_DIR || process.cwd(), manter = new Set()) => {
  const aqui = slugProjeto(projeto).toLowerCase();
  const grupos = new Map();
  for (const i of itens) {
    const chave = i.origem === 'plugin' ? `plugin:${i.plugin}` : `${i.origem}:${i.nome}`;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push({ ...i, usos: usosDe(i, uso) });
  }
  const propostas = [];
  for (const [chave, lista] of grupos) {
    const caracteres = lista.reduce((s, i) => s + i.caracteres, 0);
    const usos = lista.reduce((s, i) => s + i.usos, 0);
    const base = { chave, origem: lista[0].origem, nome: lista[0].plugin ?? lista[0].nome, caracteres, tokens: tokens(caracteres), usos, itens: lista.length, padrao: lista.every((i) => i.padrao) };
    let acao, motivo;
    // padrão do Claude não se desliga: tirar é tirar capacidade do harness
    if (base.padrao) [acao, motivo] = ['manter', 'padrão do Claude'];
    else if (manter.has(String(base.nome).toLowerCase())) [acao, motivo] = ['manter', 'você pediu para manter (~/.ph-harness/manter.json)'];
    else if (base.origem === 'plugin' && prefixoPlugin(base.nome) === PROPRIO) [acao, motivo] = ['manter', 'é este plugin'];
    else if (base.origem === 'plugin' && DEPENDENCIAS[prefixoPlugin(base.nome)]) [acao, motivo] = ['manter', DEPENDENCIAS[prefixoPlugin(base.nome)]];
    else if (base.origem === 'plugin') {
      const usados = lista.filter((i) => i.usos > 0).map((i) => i.nome);
      if (!usos) [acao, motivo] = ['desligar-plugin', 'nada dele foi usado no período'];
      else if (usados.length * 3 <= lista.length && lista.some((i) => i.tipo === 'skill')) [acao, motivo] = ['absorver-e-desligar', `usa só ${usados.join(', ')}; o resto ocupa a janela à toa`];
      else [acao, motivo] = ['manter', `em uso (${usados.length} de ${lista.length})`];
    } else if (base.origem === 'avulsa') [acao, motivo] = usos ? ['absorver', 'em uso; pode ir para a biblioteca e sair da janela fixa'] : ['absorver-e-guardar', 'sem uso no período'];
    else if (base.origem === 'projeto') [acao, motivo] = ['manter', 'skill do projeto'];
    else if (base.origem === 'conta') [acao, motivo] = usos ? ['manter', 'em uso'] : ['desligar-na-conta', 'sem uso; desligar em claude.ai > Customize > Skills'];
    else if (base.origem === 'arquivo') [acao, motivo] = caracteres > LIMITE_CONTEXTO ? ['enxugar', `entra inteiro em todo chat; passa de ${LIMITE_CONTEXTO} caracteres`] : ['manter', 'tamanho ok'];
    else if (['mcp', 'conector', 'app'].includes(base.origem)) [acao, motivo] = proporMcp(base, uso.projetosMcp?.get(normalizarMcp(base.nome)), aqui);
    propostas.push({ ...base, acao, motivo });
  }
  return propostas.sort((a, b) => b.tokens - a.tokens);
};

// MCP: as ferramentas são adiadas, mas o nome de cada uma e as instruções do servidor entram em todo chat
const ONDE = {
  mcp: (n) => `claude mcp remove ${n} -s user`,
  conector: () => 'claude.ai > Configurações > Conectores',
  app: () => 'no app ou na extensão que o traz',
};
export const proporMcp = (base, projetos, aqui) => {
  if (base.tokens < 25) return ['manter', 'custo desprezível'];
  if (!base.usos) return [base.origem === 'mcp' ? 'remover-mcp' : 'desligar-conector', `sem uso em 30 dias; desligar: ${ONDE[base.origem](base.nome)}`];
  if (projetos && !projetos.has(aqui)) return ['desligar-neste-projeto', `usado só em ${[...projetos].join(', ')}; aqui, desligue pelo /mcp (vale só para este projeto)`];
  return ['manter', 'em uso neste projeto'];
};

// medida: { tokens } do início real do chat (contexto.mjs, inicioDoProjeto) ou null: não mediu, não inventa
export const relatorio = (propostas, dias, anterior = null, medida = null) => {
  const somar = (lista) => lista.reduce((s, p) => s + p.tokens, 0);
  const total = somar(propostas);
  // padrão do Claude nunca entra no liberável, nem se alguém o marcar com outra proposta
  const economia = somar(propostas.filter((p) => p.acao !== 'manter' && !p.padrao));
  const mexer = `~${total} tokens (plugins, skills, CLAUDE.md, conectores; ~${somar(propostas.filter((p) => p.padrao))} deles são padrão do Claude e ficam) · liberável: ~${economia}`;
  const carga = medida?.tokens
    ? [`Início do chat, medido no histórico deste projeto: ~${medida.tokens} tokens`, `- fixo do Claude Code (não dá para mexer): ~${Math.max(0, medida.tokens - total)} tokens (instruções e ferramentas do próprio Claude Code, a largada dos hooks e a primeira mensagem)`, `- dá para mexer: ${mexer}`]
    : ['Início do chat: não medido (sem histórico legível deste projeto)', `- dá para mexer (estimado): ${mexer}`];
  const linhas = [`## Auditoria da carga (uso nos últimos ${dias} dias)`, ...carga, ...(anterior?.total != null ? [`Antes (auditoria de ${String(anterior.em).slice(0, 10)}): ~${anterior.total} tokens · diferença: ${total - anterior.total >= 0 ? '+' : ''}${total - anterior.total}`] : []), '', '| Item | Origem | Tokens | Usos | Proposta | Por quê |', '|---|---|---|---|---|---|'];
  const padrao = propostas.filter((p) => p.padrao);
  for (const p of propostas.filter((x) => !x.padrao)) linhas.push(`| ${p.nome}${p.itens > 1 ? ` (${p.itens})` : ''} | ${p.origem} | ${p.tokens} | ${p.usos} | ${p.acao} | ${p.motivo} |`);
  if (padrao.length) linhas.push(`| padrão do Claude (${padrao.length}): ${padrao.map((p) => p.nome).join(', ')} | app/conta | ${padrao.reduce((s, p) => s + p.tokens, 0)} | - | manter | vem com o Claude; tirar é tirar capacidade do harness |`);
  linhas.push('', economia ? 'Dá para otimizar: veja as propostas acima.' : 'Já está otimizado: nada a desligar.');
  linhas.push('', 'Nada foi mudado. Aplicar um item (só com o ok do usuário): `node aplicar.mjs desligar-plugin <id>` · `absorver-plugin <id> <skills usadas...>` (guarda na biblioteca e desliga) · `desinstalar-plugin <id>` · `guardar-skill <nome>`. Desfazer: `node aplicar.mjs --desfazer`.');
  return linhas.join('\n');
};

// impressão digital do que está instalado: mudou → vale auditar de novo
export const impressao = (itens) => createHash('sha256').update(itens.map((i) => `${i.origem}|${i.plugin ?? ''}|${i.tipo}|${i.nome}`).sort().join('\n')).digest('hex').slice(0, 16);

const ARQ_AUDITORIA = (casa) => join(casa, '.ph-harness', 'auditoria.json');
export const precisaAuditar = (casa = homedir(), projeto = process.env.CLAUDE_PROJECT_DIR || process.cwd()) => {
  try {
    const atual = impressao(inventario(casa, projeto));
    return lerJson(ARQ_AUDITORIA(casa)).impressao !== atual;
  } catch {
    return false;
  }
};
export const marcarAuditado = (casa, itens, propostas = []) => {
  mkdirSync(join(casa, '.ph-harness'), { recursive: true });
  writeFileSync(ARQ_AUDITORIA(casa), JSON.stringify({ impressao: impressao(itens), em: new Date().toISOString(), total: propostas.reduce((t, x) => t + x.tokens, 0), porItem: Object.fromEntries(propostas.map((x) => [x.nome, x.tokens])) }, null, 2));
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const dias = Number(argv[argv.indexOf('--dias') + 1]) || 30;
  const casa = homedir();
  const itens = inventario(casa);
  const propostas = propor(itens, usoRecente(casa, dias), undefined, listaManter(casa));
  const medida = inicioDoProjeto(casa, process.env.CLAUDE_PROJECT_DIR || process.cwd());
  process.stdout.write(`${argv.includes('--json') ? JSON.stringify({ medida, propostas }, null, 2) : relatorio(propostas, dias, lerJson(ARQ_AUDITORIA(casa)), medida)}\n`);
  if (!argv.includes('--nao-marcar')) marcarAuditado(casa, itens, propostas);
}
