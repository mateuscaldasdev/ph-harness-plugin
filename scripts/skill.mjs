#!/usr/bin/env node
// Acha o SKILL.md de uma skill instalada em plugin (as que só abrem por barra), para o agente ler.
//   node plugin/scripts/skill.mjs <nome>     -> caminho absoluto do SKILL.md
//   node plugin/scripts/skill.mjs --inicio   -> contexto do hook SessionStart
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const raizes = (casa = homedir()) => [join(casa, '.claude', 'plugins', 'cache'), join(casa, '.claude', 'plugins', 'marketplaces')];

const varrer = (pasta, nome, achados, fundo = 0) => {
  if (fundo > 7 || !existsSync(pasta)) return achados;
  for (const item of readdirSync(pasta, { withFileTypes: true })) {
    if (!item.isDirectory() || item.name === 'node_modules' || item.name === '.git') continue;
    const sub = join(pasta, item.name);
    const alvo = join(sub, 'SKILL.md');
    if (item.name === nome && existsSync(alvo)) achados.push(alvo);
    else varrer(sub, nome, achados, fundo + 1);
  }
  return achados;
};

export const acharSkill = (nome, pastas = raizes()) => {
  const achados = pastas.flatMap((p) => varrer(p, nome, []));
  // o cache (instalado) vem antes do marketplace; dentro dele, o mais novo
  return achados.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
};

// O método do harness vai no contexto de início, com os caminhos absolutos dos scripts do plugin
// (o Bash do agente não conhece CLAUDE_PLUGIN_ROOT).
export const metodo = () =>
  readFileSync(join(import.meta.dirname, '..', 'metodo.md'), 'utf8')
    .replaceAll('{{CEREBRO}}', join(import.meta.dirname, 'cerebro.mjs'))
    .replaceAll('{{SKILL}}', join(import.meta.dirname, 'skill.mjs'))
    .replaceAll('{{AUDITAR}}', join(import.meta.dirname, 'auditar.mjs'))
    .replaceAll('{{APLICAR}}', join(import.meta.dirname, 'aplicar.mjs'))
    .replaceAll('{{CORRECAO}}', join(import.meta.dirname, 'correcao.mjs'))
    .replaceAll('{{COFRE}}', join(import.meta.dirname, 'cofre.mjs'))
    .replaceAll('{{SCRIPTS}}', import.meta.dirname);

// o poteto-mode não fica mais pendurado no início: mora na biblioteca e entra quando a atividade é de código
export const contextoInicial = () => metodo();

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [arg] = process.argv.slice(2);
  if (arg === '--inicio') {
    // memória do banco: se a rede falhar, a sessão começa só com o método e avisa
    const memoria = await (async () => {
      const { config, raiz } = await import('../hooks/lib.mjs');
      const { ligarPasta, lerMapa, lerMemoria, montarResumo, projetosDaPasta } = await import('./memoria.mjs');
      const { chamar } = await import('./cerebro.mjs');
      const { comando, semearBiblioteca } = await import('./biblioteca.mjs');
      // as skills que vêm com o plugin entram (ou se atualizam) no banco antes do catálogo
      await semearBiblioteca(chamar);
      let projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
      if (!projetos.length) projetos = [await ligarPasta(raiz())].filter(Boolean);
      const [memoria, biblioteca] = await Promise.all([lerMemoria(projetos), comando('catalogo', [], chamar).catch((e) => `Biblioteca indisponível (${e.message}).`)]);
      // skill graph: skill da Biblioteca sem ligação (absorvida antes do skill graph ou nunca avaliada)
      const plug = await import('./plugue.mjs');
      const soltas = await Promise.all([chamar('ler', 'skill', { filtro: 'select=nome' }), plug.ligacoesDeSkill(chamar)]).then(([sk, li]) => plug.semLigacao(sk, li)).catch(() => []);
      const grafo = soltas.length
        ? `
Skill graph: ${soltas.length} skill(s) da Biblioteca sem ligação (${soltas.slice(0, 6).join(', ')}${soltas.length > 6 ? ', …' : ''}). Quando der, sem perguntar: node "${join(import.meta.dirname, 'cerebro.mjs')}" plugar --pendentes e siga a skill cérebro (ph-harness:cerebro).`
        : '';
      return `${biblioteca}${grafo}

${montarResumo(memoria, join(import.meta.dirname, 'cerebro.mjs'))}`;
    })().catch((e) => `Memória do banco indisponível agora (${e.message}); leia com o cérebro quando precisar.`);
    // o que está instalado mudou (ou nunca foi auditado): o Claude roda a auditoria sozinho, primeira coisa
    // primeiro chat de quem instalou: boas-vindas no lugar da auditoria (uma coisa de cada vez)
    const { precisaBoasVindas, textoBoasVindas } = await import('./primeiro-uso.mjs');
    const { precisaAuditar } = await import('./auditar.mjs');
    const aviso = precisaBoasVindas()
      ? `\n\n${textoBoasVindas()}`
      : precisaAuditar()
      ? `\n\nAuditoria pendente: o que está instalado mudou desde a última. Primeira coisa da sessão, sem perguntar, rode node "${join(import.meta.dirname, 'auditar.mjs')}" e diga ao usuário em poucas linhas: já está otimizado, ou o que achou e quanto libera. Padrão do Claude fica. Aplicar continua item a item, com o ok dele.`
      : '';
    // atividade aberta: o ponteiro vem por último (é o que mais importa depois de /clear ou de compactar)
    const origem = (() => {
      try {
        return process.stdin.isTTY ? 'startup' : (JSON.parse(readFileSync(0, 'utf8') || '{}').source ?? 'startup');
      } catch {
        return 'startup';
      }
    })();
    const { lerAtividade, ponteiro } = await import('./ponteiro.mjs');
    const { emAtividade, raiz } = await import('../hooks/lib.mjs');
    const atual = ponteiro(lerAtividade(raiz()), origem);
    // projeto com linha de produção: o CLAUDE.md aponta para o banco (bloco entre marcas, refeito sozinho)
    if (emAtividade()) await import('./claude-md.mjs').then((m) => m.apontar(raiz())).catch(() => null);
    // cofre: só os nomes do que está guardado; o valor nunca entra no contexto
    const cofre = await import('./cofre.mjs').then((m) => m.resumo()).catch(() => '');
    // busca por sentido: oferecida uma vez só, depois das boas-vindas (uma coisa de cada vez)
    const oferta = precisaBoasVindas()
      ? ''
      : await Promise.all([import('./sentido.mjs'), import('./cerebro.mjs')]).then(([s, c]) => s.oferta(c.chamar)).catch(() => '');
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `${contextoInicial()}\n\n${memoria}${cofre ? `\n\n${cofre}` : ''}${aviso}${oferta ? `\n\n${oferta}` : ''}${atual ? `\n\n${atual}` : ''}` } }));
  } else if (arg) {
    const caminho = acharSkill(arg);
    if (!caminho) {
      process.stderr.write(`skill "${arg}" não encontrada nos plugins instalados\n`);
      process.exit(1);
    }
    process.stdout.write(`${caminho}\n`);
  } else {
    process.stderr.write('uso: node skill.mjs <nome> | --inicio\n');
    process.exit(1);
  }
}
