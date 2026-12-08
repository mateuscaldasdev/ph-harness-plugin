#!/usr/bin/env node
// Aplica UM item da auditoria, só depois do ok do usuário. Tudo reversível: cada ação grava o
// desfazer em ~/.ph-harness/desfazer.json.
//   node aplicar.mjs desligar-plugin <id@marketplace>
//   node aplicar.mjs guardar-skill <nome> [--frente <id>]   (absorve na biblioteca e tira de ~/.claude/skills)
//   node aplicar.mjs absorver-plugin <id> [skill...] [--frente <id>] [--uso-proprio]  (guarda as skills escolhidas e desliga o plugin)
//   node aplicar.mjs desinstalar-plugin <id>   (claude plugin uninstall; desfazer reinstala)
//   node aplicar.mjs --desfazer          (desfaz a última ação)
//   node aplicar.mjs --listar
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const lerJson = (arq, padrao) => {
  try {
    return JSON.parse(readFileSync(arq, 'utf8'));
  } catch {
    return padrao;
  }
};
const gravarJson = (arq, dado) => {
  mkdirSync(dirname(arq), { recursive: true });
  writeFileSync(arq, JSON.stringify(dado, null, 2) + '\n');
};

export const caminhos = (casa) => ({
  settings: join(casa, '.claude', 'settings.json'),
  skills: join(casa, '.claude', 'skills'),
  guardadas: join(casa, '.ph-harness', 'guardadas'),
  desfazer: join(casa, '.ph-harness', 'desfazer.json'),
});

const registrar = (casa, passo) => {
  const c = caminhos(casa);
  const pilha = lerJson(c.desfazer, []);
  pilha.push({ ...passo, em: new Date().toISOString() });
  gravarJson(c.desfazer, pilha);
};

// desliga onde ele está ligado: no projeto, pelo settings.local.json (pessoal, vence o versionado);
// só no usuário, pelo settings.json do usuário
export const desligarPlugin = (casa, id, projeto = process.env.CLAUDE_PROJECT_DIR || process.cwd()) => {
  const doProjeto = [join(projeto, '.claude', 'settings.json'), join(projeto, '.claude', 'settings.local.json')];
  const ligadoNoProjeto = doProjeto.some((f) => lerJson(f, {}).enabledPlugins?.[id] === true);
  const arquivo = ligadoNoProjeto ? doProjeto[1] : caminhos(casa).settings;
  const conf = existsSync(arquivo) ? lerJson(arquivo, null) : {};
  if (!conf) throw new Error(`${arquivo} ilegível; nada mudado`);
  const antes = conf.enabledPlugins?.[id];
  if (antes === false) return `${id} já está desligado em ${arquivo}.`;
  if (existsSync(arquivo)) copyFileSync(arquivo, `${arquivo}.ph-harness.bak`);
  conf.enabledPlugins = { ...(conf.enabledPlugins ?? {}), [id]: false };
  gravarJson(arquivo, conf);
  registrar(casa, { acao: 'desligar-plugin', id, arquivo, antes: antes ?? null });
  return `${id} desligado em ${arquivo}${ligadoNoProjeto ? ' (só neste projeto)' : ' (em todo projeto)'}. Vale no próximo chat.`;
};

export const guardarSkill = (casa, nome, { absorver = true, frente } = {}) => {
  const c = caminhos(casa);
  const origem = join(c.skills, nome);
  if (!existsSync(join(origem, 'SKILL.md'))) throw new Error(`não há ${join(origem, 'SKILL.md')}`);
  if (absorver) {
    const args = [join(aqui, 'cerebro.mjs'), 'absorver', origem, '--origem', '~/.claude/skills'];
    if (frente) args.push('--frente', frente);
    const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`não absorveu na biblioteca; nada mudado.\n${r.stderr || r.stdout}`);
  }
  const destino = join(c.guardadas, nome);
  if (existsSync(destino)) throw new Error(`já existe ${destino}; nada mudado`);
  mkdirSync(c.guardadas, { recursive: true });
  renameSync(origem, destino);
  registrar(casa, { acao: 'guardar-skill', nome, de: origem, para: destino });
  return `${nome} na biblioteca e fora da janela fixa (pasta em ${destino}). Use com: cerebro skill ${nome}.`;
};

// ---- esponja: absorver skills de um plugin e tirá-lo da janela ----
const PERMISSIVA = /\b(MIT|Apache|BSD|ISC|MPL|Unlicense|CC0|CC-BY|0BSD)\b/i;

export const instalacao = (casa, id) => {
  const entradas = lerJson(join(casa, '.claude', 'plugins', 'installed_plugins.json'), {}).plugins?.[id] ?? [];
  const e = entradas.find((x) => x.scope === 'user') ?? entradas[0];
  if (!e?.installPath) throw new Error(`${id} não está instalado`);
  return e;
};

export const licencaDoPlugin = (raiz) => {
  for (const f of [join(raiz, '.claude-plugin', 'plugin.json'), join(raiz, 'plugin.json')]) {
    const lic = lerJson(f, {}).license;
    if (lic) return String(lic);
  }
  const arq = join(raiz, 'LICENSE');
  if (!existsSync(arq)) return null;
  const texto = readFileSync(arq, 'utf8');
  return texto.match(PERMISSIVA)?.[0] ?? texto.split('\n')[0].trim();
};

export const podeAbsorver = (licenca, usoProprio) => (licenca && PERMISSIVA.test(licenca)) || usoProprio;

export const absorverDoPlugin = (casa, id, nomes, { frente, usoProprio = false, projeto, absorver = true } = {}) => {
  const { installPath, version } = instalacao(casa, id);
  const licenca = licencaDoPlugin(installPath);
  if (!podeAbsorver(licenca, usoProprio)) throw new Error(`${id}: licença ${licenca ?? 'não declarada'} não permite cópia; só dá para desligar (ou --uso-proprio, se for só seu)`);
  const disponiveis = existsSync(join(installPath, 'skills')) ? readdirSync(join(installPath, 'skills')).filter((d) => existsSync(join(installPath, 'skills', d, 'SKILL.md'))) : [];
  const faltam = nomes.filter((n) => !disponiveis.includes(n));
  if (faltam.length) throw new Error(`${id} não tem: ${faltam.join(', ')} (tem: ${disponiveis.join(', ')})`);
  const saida = [];
  if (absorver && nomes.length) {
    const args = [join(aqui, 'cerebro.mjs'), 'absorver', ...nomes.map((n) => join(installPath, 'skills', n)), '--origem', `${id}@${version ?? '?'}`, '--licenca', licenca ?? 'uso próprio'];
    if (frente) args.push('--frente', frente);
    const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`não absorveu; nada mudado.\n${r.stderr || r.stdout}`);
    saida.push(r.stdout.trim());
  }
  saida.push(desligarPlugin(casa, id, projeto));
  return saida.join('\n');
};

const binClaude = () => process.env.CLAUDE_BIN || 'claude';

// escopo de projeto: o CLI precisa rodar na pasta do projeto
const rodarClaude = (args, cwd) => spawnSync(binClaude(), args, { encoding: 'utf8', cwd, shell: process.platform === 'win32' && !process.env.CLAUDE_BIN });

export const desinstalarPlugin = (casa, id, { executar = rodarClaude } = {}) => {
  const { scope, projectPath } = instalacao(casa, id);
  const r = executar(['plugin', 'uninstall', id, '--scope', scope ?? 'user'], projectPath);
  if (r.status !== 0) throw new Error(`não desinstalou: ${r.stderr || r.stdout}`);
  registrar(casa, { acao: 'desinstalar-plugin', id, scope: scope ?? 'user', projectPath: projectPath ?? null });
  return `${id} desinstalado (${scope ?? 'user'}). Desfazer reinstala: claude plugin install ${id} --scope ${scope ?? 'user'}.`;
};

// MCP do usuário usado em um projeto só: passa a valer só lá (escopo local, no ~/.claude.json).
// O valor tem token: muda de lugar dentro do mesmo arquivo e nunca é impresso nem copiado para fora.
const gravarAtomico = (arq, dado) => {
  const tmp = `${arq}.ph-harness.tmp`;
  writeFileSync(tmp, JSON.stringify(dado, null, 2));
  renameSync(tmp, arq);
};

export const moverMcp = (casa, nome, projeto, { de = 'usuario' } = {}) => {
  const arq = join(casa, '.claude.json');
  const conf = lerJson(arq, null);
  if (!conf) throw new Error('~/.claude.json ilegível; nada mudado');
  const chave = Object.keys(conf.projects ?? {}).find((k) => k.toLowerCase().replaceAll('\\', '/') === projeto.toLowerCase().replaceAll('\\', '/'));
  if (!chave) throw new Error(`o projeto ${projeto} não aparece no ~/.claude.json (abra um chat nele antes)`);
  const alvo = conf.projects[chave];
  if (de === 'usuario') {
    if (!conf.mcpServers?.[nome]) throw new Error(`${nome} não é MCP do usuário`);
    if (alvo.mcpServers?.[nome]) throw new Error(`${chave} já tem um ${nome}; nada mudado`);
    alvo.mcpServers = { ...(alvo.mcpServers ?? {}), [nome]: conf.mcpServers[nome] };
    delete conf.mcpServers[nome];
  } else {
    if (!alvo.mcpServers?.[nome]) throw new Error(`${chave} não tem ${nome}`);
    if (conf.mcpServers?.[nome]) throw new Error(`já há um ${nome} no usuário; nada mudado`);
    conf.mcpServers = { ...(conf.mcpServers ?? {}), [nome]: alvo.mcpServers[nome] };
    delete alvo.mcpServers[nome];
  }
  gravarAtomico(arq, conf);
  if (de === 'usuario') registrar(casa, { acao: 'mover-mcp', nome, projeto: chave });
  return de === 'usuario' ? `${nome} agora vale só em ${chave} (sai dos outros projetos no próximo chat).` : `${nome} voltou a valer em todo projeto.`;
};

export const desfazer = (casa, { executar } = {}) => desfazerPasso(casa, executar);

const desfazerPasso = (casa, executar = rodarClaude) => {
  const c = caminhos(casa);
  const pilha = lerJson(c.desfazer, []);
  const passo = pilha.pop();
  if (!passo) return 'Nada para desfazer.';
  if (passo.acao === 'desligar-plugin') {
    const arquivo = passo.arquivo ?? c.settings;
    const conf = lerJson(arquivo, {});
    conf.enabledPlugins = { ...(conf.enabledPlugins ?? {}) };
    if (passo.antes === null) delete conf.enabledPlugins[passo.id];
    else conf.enabledPlugins[passo.id] = passo.antes;
    gravarJson(arquivo, conf);
  } else if (passo.acao === 'desinstalar-plugin') {
    const r = executar(['plugin', 'install', passo.id, '--scope', passo.scope], passo.projectPath ?? undefined);
    if (r.status !== 0) throw new Error(`não reinstalou: ${r.stderr || r.stdout}`);
  } else if (passo.acao === 'mover-mcp') {
    moverMcp(casa, passo.nome, passo.projeto, { de: 'projeto' });
  } else if (passo.acao === 'guardar-skill') {
    if (existsSync(passo.de)) throw new Error(`${passo.de} já existe; resolva à mão`);
    renameSync(passo.para, passo.de);
  }
  gravarJson(c.desfazer, pilha);
  return `Desfeito: ${passo.acao} ${passo.id ?? passo.nome}.`;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [acao, alvo, ...resto] = process.argv.slice(2);
  const casa = homedir();
  const frente = resto.includes('--frente') ? resto[resto.indexOf('--frente') + 1] : undefined;
  try {
    if (acao === '--desfazer') console.log(desfazer(casa));
    else if (acao === '--listar') console.log(JSON.stringify(lerJson(caminhos(casa).desfazer, []), null, 2));
    else if (acao === 'desligar-plugin' && alvo) console.log(desligarPlugin(casa, alvo));
    else if (acao === 'guardar-skill' && alvo) console.log(guardarSkill(casa, alvo, { frente }));
    else if (acao === 'absorver-plugin' && alvo) console.log(absorverDoPlugin(casa, alvo, resto.filter((a, i) => !a.startsWith('--') && !resto[i - 1]?.startsWith('--frente')), { frente, usoProprio: resto.includes('--uso-proprio') }));
    else if (acao === 'desinstalar-plugin' && alvo) console.log(desinstalarPlugin(casa, alvo));
    else if (acao === 'mover-mcp' && alvo && resto[0]) console.log(moverMcp(casa, alvo, resto[0]));
    else {
      console.error('uso: aplicar.mjs desligar-plugin <id> | absorver-plugin <id> [skill...] [--frente <id>] [--uso-proprio] | desinstalar-plugin <id> | mover-mcp <nome> <pasta-do-projeto> | guardar-skill <nome> [--frente <id>] | --desfazer | --listar');
      process.exit(2);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
