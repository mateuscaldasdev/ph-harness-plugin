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

// Largada (SessionStart): curta de propósito. Quem é o harness, a ordem de invocar a skill cérebro em todo
// pedido, as negativações, os avisos que só o início dá, o ponteiro da passagem e a linha da atividade.
// Método, preferências, planos, cofre, auditoria e Biblioteca vêm pela cérebro, sob demanda.
export const largada = ({ negativacoes = '', avisos = [], passagem = '', atividade = '' } = {}) =>
  [
    'PH Harness: cérebro de trabalho em todo projeto (software, texto, campanha), em português do Brasil, com memória num banco. Com o cliente, palavras simples.',
    'Todo pedido de trabalho, até o pequeno: ANTES de agir, invoque a skill `ph-harness:cerebro` (ferramenta Skill). Ela diz o passo da linha de produção e qual referência abrir; método, memória, preferências, planos, cofre e Biblioteca vêm por ela.',
    `<cerebro> = node "${join(import.meta.dirname, 'cerebro.mjs')}" (os outros scripts do plugin estão na mesma pasta).`,
    negativacoes,
    avisos.filter(Boolean).join('\n'),
    passagem,
    atividade,
  ]
    .filter(Boolean)
    .join('\n\n');

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [arg] = process.argv.slice(2);
  if (arg === '--inicio') {
    const { precisaBoasVindas, textoBoasVindas } = await import('./primeiro-uso.mjs');
    const boasVindas = precisaBoasVindas();
    // banco: negativações e os avisos que só o início dá; se a rede falhar, a sessão começa sem eles e avisa
    const banco = await (async () => {
      const { config, raiz } = await import('../hooks/lib.mjs');
      const { ligarPasta, lerMapa, lerNegativacoes, projetosDaPasta } = await import('./memoria.mjs');
      const { chamar } = await import('./cerebro.mjs');
      const { comando, semearBiblioteca } = await import('./biblioteca.mjs');
      // as skills que vêm com o plugin entram (ou se atualizam) no banco
      await semearBiblioteca(chamar);
      let projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
      if (!projetos.length) projetos = [await ligarPasta(raiz())].filter(Boolean);
      // skill graph: skill da Biblioteca sem ligação (absorvida antes do skill graph ou nunca avaliada)
      const plug = await import('./plugue.mjs');
      const soltas = await Promise.all([chamar('ler', 'skill', { filtro: 'select=nome' }), plug.ligacoesDeSkill(chamar)]).then(([sk, li]) => plug.semLigacao(sk, li)).catch(() => []);
      const grafo = soltas.length
        ? `Skill graph: ${soltas.length} skill(s) da Biblioteca sem ligação (${soltas.slice(0, 6).join(', ')}${soltas.length > 6 ? ', …' : ''}). Quando der, sem perguntar: skill cérebro, grafo.md (plugar --pendentes).`
        : '';
      // uma coisa de cada vez: no primeiro chat, boas-vindas (com as frentes da Biblioteca) no lugar da revisão e da oferta
      const [negativacoes, revisao, oferta, biblioteca] = await Promise.all([
        lerNegativacoes(),
        boasVindas ? '' : import('./revisao.mjs').then((m) => m.revisaoDoInicio(chamar, projetos, { limites: config().revisao })).catch(() => ''),
        boasVindas ? '' : import('./sentido.mjs').then((s) => s.oferta(chamar)).catch(() => ''),
        boasVindas ? comando('catalogo', [], chamar).catch(() => '') : '',
      ]);
      return { negativacoes, avisos: [grafo, revisao, oferta, biblioteca] };
    })().catch((e) => ({ negativacoes: '', avisos: [`Memória do banco indisponível agora (${e.message}); leia pela skill cérebro quando precisar.`] }));
    // o que está instalado mudou (ou nunca foi auditado): o Claude roda a auditoria sozinho, primeira coisa
    const { precisaAuditar } = await import('./auditar.mjs');
    const aviso = boasVindas
      ? textoBoasVindas()
      : precisaAuditar()
      ? `Auditoria pendente (o instalado mudou): primeira coisa, sem perguntar, rode node "${join(import.meta.dirname, 'auditar.mjs')}" e conte em poucas linhas; aplicar só item a item, com o ok (skill cérebro, memoria.md).`
      : '';
    const doHook = (() => {
      try {
        return process.stdin.isTTY ? {} : JSON.parse(readFileSync(0, 'utf8') || '{}');
      } catch {
        return {};
      }
    })();
    const origem = doHook.source ?? 'startup';
    const { lerAtividade, ponteiro } = await import('./ponteiro.mjs');
    const { emAtividade, injetar, raiz } = await import('../hooks/lib.mjs');
    // passagem do chat anterior: depois de /clear sempre; fora disso, uma vez só
    const passagem = await import('./passagem.mjs').then((m) => m.retomar(raiz(), origem)).catch(() => '');
    // projeto com linha de produção: o CLAUDE.md aponta para o banco (bloco entre marcas, refeito sozinho)
    if (emAtividade()) await import('./claude-md.mjs').then((m) => m.apontar(raiz())).catch(() => null);
    const texto = largada({ negativacoes: banco.negativacoes, avisos: [...banco.avisos, aviso], passagem, atividade: ponteiro(lerAtividade(raiz()), origem) });
    await injetar('SessionStart', texto, { hook: 'inicio', sessao: doHook.session_id ?? null });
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
