// Biblioteca de skills: guardadas no banco, fora da instalação do Claude Code. A cabeça vê só o
// catálogo (1 linha por skill) e injeta a skill inteira quando a atividade pede.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import * as plug from './plugue.mjs';

const { conferirPlugue } = plug;

const TEXTO = /\.(md|txt|json|ya?ml|py|mjs|cjs|js|jsx|ts|tsx|mts|cts|rb|go|sh|ps1|toml|csv|html|css|svg)$/i;
const MAX_ARQUIVO = 200_000;

// frontmatter YAML simples: "chave: valor" e blocos dobrados (>-, >, |) com linhas recuadas
export const frontmatter = (texto) => {
  const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const campos = {};
  const linhas = m[1].split(/\r?\n/);
  for (let i = 0; i < linhas.length; i += 1) {
    const kv = linhas[i].match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    let valor = kv[2].trim();
    if (/^[>|][-+]?$/.test(valor)) {
      const bloco = [];
      while (i + 1 < linhas.length && /^\s+\S/.test(linhas[i + 1])) bloco.push(linhas[(i += 1)].trim());
      valor = bloco.join(valor.startsWith('|') ? '\n' : ' ');
    }
    campos[kv[1]] = valor.replace(/^(["'])(.*)\1$/, '$2');
  }
  return campos;
};

const listar = (pasta, base = pasta) =>
  readdirSync(pasta, { withFileTypes: true }).flatMap((d) => {
    const p = join(pasta, d.name);
    if (d.isDirectory()) return d.name === '.git' || d.name === 'node_modules' ? [] : listar(p, base);
    return [relative(base, p).replaceAll('\\', '/')];
  });

// manifesto da skill: o que recebe, o que entrega e como provar que a entrega está certa.
//   {recebe: ["..."], entrega: {o_que, formato, arquivo, secoes?}, prova: [{nome, cmd, requer?}], lints: [...]}
// Na prova, {{ENTREGA}} vira o arquivo da etapa e {{CONFERIR}} o conferidor do plugin.
export const validarManifesto = (m, nome = 'manifesto') => {
  const erros = [];
  if (!Array.isArray(m.recebe)) erros.push('recebe tem de ser uma lista');
  if (!m.entrega || typeof m.entrega !== 'object' || !m.entrega.o_que) erros.push('entrega precisa de o_que');
  if (!Array.isArray(m.prova) || m.prova.some((p) => !p.nome || !p.cmd)) erros.push('prova tem de ser uma lista de {nome, cmd}');
  if (m.entrega?.arquivo && !(m.prova ?? []).length) erros.push('tem entrega em arquivo e nenhuma prova');
  if (m.lints && !Array.isArray(m.lints)) erros.push('lints tem de ser uma lista');
  if (erros.length) throw new Error(`${nome}: ${erros.join('; ')}`);
  return { recebe: m.recebe, entrega: m.entrega, pronto: m.prova, lints: m.lints ?? [] };
};

// pasta de uma skill (com SKILL.md) -> linha da tabela skill
export const lerPastaSkill = (pasta, { origem, frente = null, licenca = null } = {}) => {
  const corpo = readFileSync(join(pasta, 'SKILL.md'), 'utf8');
  const fm = frontmatter(corpo);
  if (!fm.name || !fm.description) throw new Error(`${pasta}: SKILL.md sem name ou description`);
  const arqManifesto = join(pasta, 'manifesto.json');
  const manifesto = existsSync(arqManifesto) ? validarManifesto(JSON.parse(readFileSync(arqManifesto, 'utf8')), arqManifesto) : {};
  // plugue.md: gatilhos próprios desta skill no jeito PH Harness (opcional; mesmo formato Gatilho → ação)
  const arqPlugue = join(pasta, 'plugue.md');
  const plugue = existsSync(arqPlugue) ? readFileSync(arqPlugue, 'utf8') : null;
  if (plugue) {
    const erros = conferirPlugue(plugue);
    if (erros.length) throw new Error(`${arqPlugue}: ${erros.join('; ')}`);
  }
  const arquivos = {};
  const ignorados = [];
  for (const rel of listar(pasta)) {
    if (rel === 'SKILL.md' || rel === 'manifesto.json' || rel === 'plugue.md') continue;
    const p = join(pasta, rel);
    if (TEXTO.test(rel) && statSync(p).size <= MAX_ARQUIVO) arquivos[rel] = readFileSync(p, 'utf8');
    else ignorados.push(rel);
  }
  const lic = licenca ?? (existsSync(join(pasta, 'LICENSE')) ? readFileSync(join(pasta, 'LICENSE'), 'utf8').split('\n')[0].trim() : null);
  return { linha: { nome: fm.name, descricao: fm.description, frente_id: frente, corpo, arquivos, origem: origem ?? pasta, licenca: lic, ...(plugue ? { plugue } : {}), ...manifesto }, ignorados };
};

const CONFERIR = join(import.meta.dirname, 'conferir.mjs').replaceAll('\\', '/');

// a prova que pede um programa (ex.: python3) só vale se ele rodar nesta máquina. "where" não
// basta: no Windows o atalho da Microsoft Store responde "python3" sem ter Python.
export const temComando = (nome) => {
  if (!/^[\w.-]+$/.test(nome)) return false;
  try {
    execSync(`${nome} --version`, { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
};

// recria a pasta da skill dentro da atividade e devolve o texto para o chat
export const materializar = (skill, destino, { existe = temComando } = {}) => {
  mkdirSync(destino, { recursive: true });
  writeFileSync(join(destino, 'SKILL.md'), skill.corpo);
  for (const [rel, conteudo] of Object.entries(skill.arquivos ?? {})) {
    mkdirSync(dirname(join(destino, rel)), { recursive: true });
    writeFileSync(join(destino, rel), conteudo);
  }
  // {{PLUGIN}} = pasta dos scripts do plugin (conferências que mais de uma skill usa, ex.: humano.mjs)
  const trocar = (v) =>
    typeof v === 'string' ? v.replaceAll('{{SKILL}}', destino.replaceAll('\\', '/')).replaceAll('{{CONFERIR}}', CONFERIR).replaceAll('{{PLUGIN}}', dirname(CONFERIR)) : v;
  // no Windows o Python oficial é "python" (ou "py"), não "python3": usa o primeiro nome que roda
  const nomes = { python3: ['python3', 'python', 'py'], python: ['python', 'python3', 'py'] };
  const provas = (skill.pronto ?? []).map((p) => {
    const cmd = trocar(p.cmd);
    if (!p.requer) return { ...p, cmd };
    const achado = (nomes[p.requer] ?? [p.requer]).find((n) => existe(n));
    if (!achado) return { ...p, cmd };
    return { ...p, requer: achado, cmd: cmd.startsWith(`${p.requer} `) ? `${achado}${cmd.slice(p.requer.length)}` : cmd };
  });
  const puladas = provas.filter((p) => p.requer && !existe(p.requer));
  return {
    nome: skill.nome,
    entrega: skill.entrega ?? {},
    pronto: provas.filter((p) => !puladas.includes(p)).map(({ requer, ...p }) => p),
    puladas: puladas.map((p) => `${p.nome} (falta ${p.requer})`),
    lints: skill.lints ?? [],
    texto: [
      `# Skill ${skill.nome} (pasta: ${destino})`,
      'Arquivos citados no texto abaixo estão nessa pasta.',
      '',
      skill.corpo.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ''),
    ].join('\n'),
  };
};

// catálogo para o início da sessão: 1 linha por skill, agrupado por frente. Biblioteca grande
// (> limite) vira resumo por frente com as mais usadas; a lista da frente sai por comando.
export const catalogo = (skills, cerebro, { largura = 90, limite = 20 } = {}) => {
  if (!skills.length) return `Biblioteca vazia. Guardar uma skill: node "${cerebro}" absorver <pasta-com-SKILL.md>.`;
  const curta = (t) => (t.length > largura ? `${t.slice(0, largura - 1)}…` : t);
  const linhas = [`Biblioteca (injete só a da atividade: node "${cerebro}" skill <nome>):`];
  const grupos = Map.groupBy(skills, (s) => s.frente_id ?? 'geral');
  if (skills.length > limite) {
    linhas.push(`Lista de uma frente: node "${cerebro}" catalogo <frente>`);
    for (const [frente, lista] of grupos) {
      const top = [...lista].sort((a, b) => (b.usos ?? 0) - (a.usos ?? 0)).slice(0, 3).map((s) => s.nome);
      linhas.push(`- ${frente} (${lista.length}): ${top.join(', ')}${lista.length > 3 ? ', …' : ''}`);
    }
    return linhas.join('\n');
  }
  for (const [frente, lista] of grupos) {
    linhas.push(`${frente}:`);
    for (const s of lista) linhas.push(`- ${s.nome}: ${curta(s.descricao.split(/(?<=\.)\s/)[0])}`);
  }
  return linhas.join('\n');
};

// lints da entrega: conta ocorrências do padrão (min/max) e mede o tamanho
export const avaliarLints = (texto, lints) =>
  lints.flatMap((l) => {
    const falhas = [];
    if (l.padrao) {
      const n = (texto.match(new RegExp(l.padrao, `g${l.flags ?? 'iu'}`)) ?? []).length;
      const max = l.max ?? (l.min === undefined ? 0 : Infinity);
      if (n > max || n < (l.min ?? 0)) falhas.push(`[${l.regra}] ${l.motivo} (achou ${n})`);
    }
    if (l.maxCaracteres && texto.length > l.maxCaracteres) falhas.push(`[${l.regra}] ${l.motivo} (${texto.length} caracteres)`);
    return falhas;
  });

const raizProjeto = () => process.env.CLAUDE_PROJECT_DIR || process.cwd();

export const descreverEntrega = (e = {}) =>
  e.o_que ? `${e.o_que}${e.formato ? ` (${e.formato})` : ''}${e.secoes?.length ? `; seções: ${e.secoes.join(', ')}` : ''}` : '';

// junta a skill na atividade aberta (.harness/atividade.json), sem repetir. Na linha de produção a
// prova vai para a etapa que usa a skill, com {{ENTREGA}} = arquivo da etapa (o do manifesto, se a
// etapa não tiver). Sem etapa, vai para o pronto da atividade, menos a que depende de {{ENTREGA}}.
export const juntarNaAtividade = (atividade, { nome, pronto = [], lints = [], entrega = {} }) => {
  const porNome = (lista, chave) => [...new Map(lista.map((x) => [x[chave], x])).values()];
  const usaEntrega = (p) => p.cmd.includes('{{ENTREGA}}');
  const naEtapa = Boolean(nome) && (atividade.etapas ?? []).some((e) => e.skill === nome);
  const etapas = (atividade.etapas ?? []).map((e, i) => {
    if (!naEtapa || e.skill !== nome) return e;
    const arquivo = e.entrega ?? (entrega.arquivo ? `entregas/${i + 1}-${entrega.arquivo}` : undefined);
    const provas = arquivo ? pronto.map((p) => ({ ...p, cmd: p.cmd.replaceAll('{{ENTREGA}}', arquivo) })) : pronto.filter((p) => !usaEntrega(p));
    return { ...e, ...(arquivo ? { entrega: arquivo } : {}), ...(!e.formato && entrega.o_que ? { formato: descreverEntrega(entrega) } : {}), prova: porNome([...(e.prova ?? []), ...provas], 'nome') };
  });
  const soltas = naEtapa ? [] : pronto.filter((p) => !usaEntrega(p));
  return {
    ...atividade,
    ...(atividade.etapas ? { etapas } : {}),
    pronto: porNome([...(atividade.pronto ?? []), ...soltas], 'nome'),
    lints: porNome([...(atividade.lints ?? []), ...lints], 'regra'),
  };
};

// skills que vêm com o plugin (plugin/biblioteca/<nome>/): entram no banco do usuário na primeira
// sessão e são atualizadas quando o plugin muda. Skill do usuário com o mesmo nome nunca é sobrescrita.
export const ORIGEM_PLUGIN = 'plugin ph-harness';
export const semearBiblioteca = async (chamar, pasta = join(import.meta.dirname, '..', 'biblioteca')) => {
  if (!existsSync(pasta)) return [];
  const novas = [];
  const existentes = new Map((await chamar('ler', 'skill', { filtro: 'select=nome,origem,corpo,arquivos,pronto,lints,recebe,entrega,descricao,frente_id,plugue' })).map((s) => [s.nome, s]));
  for (const d of readdirSync(pasta, { withFileTypes: true }).filter((x) => x.isDirectory() && existsSync(join(pasta, x.name, 'SKILL.md')))) {
    const { linha } = lerPastaSkill(join(pasta, d.name), { origem: ORIGEM_PLUGIN, frente: null });
    linha.frente_id = frontmatter(linha.corpo).frente || null;
    const atual = existentes.get(linha.nome);
    if (atual && atual.origem !== ORIGEM_PLUGIN) continue;
    // o Postgres devolve o jsonb com as chaves em outra ordem: compara com as chaves ordenadas
    const estavel = (v) => JSON.stringify(v ?? null, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
    const igual = atual && ['corpo', 'arquivos', 'pronto', 'lints', 'recebe', 'entrega', 'descricao', 'frente_id', 'plugue'].every((k) => estavel(atual[k]) === estavel(linha[k]));
    if (igual) continue;
    await chamar('juntar', 'skill', { filtro: 'on_conflict=nome', dados: { ...linha, atualizado_em: new Date().toISOString() } });
    novas.push(linha.nome);
  }
  // skill nova na Biblioteca entra no skill graph: fica pendente até ser avaliada
  const nunca = novas.filter((n) => !existentes.has(n));
  if (nunca.length) plug.marcarPendentes(nunca);
  return novas;
};

// cadeia da decupagem: o que cada skill recebe, entrega e como prova
export const linhaDoManifesto = (s) => {
  if (!s.entrega?.o_que) return `- ${s.nome}: sem manifesto`;
  const ent = descreverEntrega(s.entrega);
  const arq = s.entrega.arquivo ? ` → ${s.entrega.arquivo}` : '';
  const provas = (s.pronto ?? []).map((p) => p.nome).join(', ') || 'nenhuma';
  return `- ${s.nome}: recebe ${(s.recebe ?? []).join('; ') || 'nada'} ⇒ entrega ${ent}${arq} · prova: ${provas}`;
};

// candidatas de cada skill a avaliar, com o roteiro para decidir (a IA decide; a harness só sugere)
export const plugar = async (nomes, chamar) => {
  const todas = await chamar('ler', 'skill', { filtro: 'select=nome,descricao,frente_id,recebe,entrega' });
  const ligacoes = await plug.ligacoesDeSkill(chamar);
  const ligadas = new Set(ligacoes.map((l) => `${l.de}|${l.tipo}|${l.para}`));
  const parecencas = await plug.parecencasDasSkills(todas, chamar);
  const linhas = [
    `Skill graph: ${nomes.length} skill(s) a avaliar. Siga a skill cérebro (passo 2): leia a descrição e o manifesto de cada uma, decida e grave com \`cerebro ligar\`; sem par: \`cerebro plugar <nome> --sozinha "<por quê>"\`. O turno não acaba com skill pendente.`,
  ];
  for (const nome of nomes) {
    const alvo = todas.find((x) => x.nome === nome);
    if (!alvo) continue;
    const viz = plug.vizinhanca(nome, ligacoes);
    const ja = [viz.antes.length && `recebe de ${viz.antes.join(', ')}`, viz.depois.length && `alimenta ${viz.depois.join(', ')}`, viz.semelhantes.length && `parecida com ${viz.semelhantes.join(', ')}`, viz.junto.length && `junto com ${viz.junto.join(', ')}`].filter(Boolean);
    const mesmaFrente = todas.filter((x) => x.nome !== nome && x.frente_id && x.frente_id === alvo.frente_id).map((x) => x.nome);
    linhas.push('', `## ${nome} (${alvo.frente_id ?? 'geral'}): recebe ${(alvo.recebe ?? []).join('; ') || 'nada'} ⇒ entrega ${alvo.entrega?.o_que ?? '?'}`);
    if (ja.length) linhas.push(`já ligada: ${ja.join(' · ')}`);
    const cand = plug.candidatas(alvo, todas, { ligadas, parecencas });
    linhas.push(...(cand.length ? cand.map((c) => `- candidata: {"de":"${c.de}","para":"${c.para}","tipo":"${c.tipo}","peso":${c.nota}} · ${c.porque}`) : ['- nenhuma candidata pela harness: confira a frente e o catálogo']));
    if (mesmaFrente.length) linhas.push(`mesma frente (confira também): ${mesmaFrente.join(', ')}`);
  }
  return linhas.join('\n');
};

// o bloco Gatilho → ação da skill na etapa, com a busca já feita e a vizinhança no grafo
export const plugueDaSkill = async (skill, chamar, { pedido = '', sentido = true } = {}) => {
  const todas = await chamar('ler', 'skill', { filtro: 'select=nome,recebe,entrega' });
  const ligacoes = await plug.ligacoesDeSkill(chamar).catch(() => []);
  let memoria = '';
  try {
    const { memoriaDoAssunto, termos } = await import('./busca.mjs');
    const { lerMapa, projetosDaPasta } = await import('./memoria.mjs');
    const { config, raiz } = await import('../hooks/lib.mjs');
    const projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
    const assunto = `${skill.nome.replace(/[-_]/g, ' ')} ${String(skill.descricao ?? '').split(/(?<=\.)\s/)[0]} ${pedido}`;
    const ajustes = config().memoria ?? {};
    ({ texto: memoria } = await memoriaDoAssunto({ buscados: termos(assunto) }, projetos, chamar, { gerais: true, sentido, cobertura: ajustes.cobertura ?? 0.3, titulo: `Memória do assunto (buscada para ${skill.nome})` }));
  } catch {
    memoria = '';
  }
  return plug.bloco(skill, {
    viz: plug.vizinhanca(skill.nome, ligacoes),
    memoria,
    feitos: await plug.feitosCom(skill.nome, chamar),
    porNome: new Map(todas.map((x) => [x.nome, x])),
  });
};

const opcao = (args, nome) => {
  const i = args.indexOf(nome);
  return i >= 0 ? args[i + 1] : undefined;
};

export const comando = async (acao, args, chamar) => {
  if (acao === 'catalogo') {
    // com frente: a lista inteira dela, sem resumo
    const [frente] = args;
    const filtro = `select=nome,descricao,frente_id,usos&order=frente_id,nome${frente ? `&frente_id=eq.${encodeURIComponent(frente)}` : ''}`;
    const lista = await chamar('ler', 'skill', { filtro });
    return catalogo(lista, join(import.meta.dirname, 'cerebro.mjs'), frente ? { limite: Infinity } : {});
  }
  if (acao === 'absorver') {
    const pastas = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
    if (!pastas.length) throw new Error('uso: cerebro absorver <pasta-com-SKILL.md>... [--frente <id>] [--origem <texto>] [--licenca <texto>]');
    const saida = [];
    const nomes = [];
    for (const pasta of pastas) {
      const { linha, ignorados } = lerPastaSkill(pasta, { frente: opcao(args, '--frente') ?? null, origem: opcao(args, '--origem'), licenca: opcao(args, '--licenca') ?? null });
      await chamar('juntar', 'skill', { filtro: 'on_conflict=nome', dados: { ...linha, atualizado_em: new Date().toISOString() } });
      saida.push(`guardada: ${linha.nome} (${Object.keys(linha.arquivos).length} arquivos${ignorados.length ? `; fora: ${ignorados.join(', ')}` : ''}${linha.plugue ? '; com plugue próprio' : ''})`);
      nomes.push(linha.nome);
    }
    plug.marcarPendentes(nomes);
    return [...saida, '', await plugar(nomes, chamar)].join('\n');
  }
  if (acao === 'skill') {
    const [nome] = args;
    if (!nome) throw new Error('uso: cerebro skill <nome>');
    const [skill] = await chamar('ler', 'skill', { filtro: `nome=eq.${encodeURIComponent(nome)}` });
    if (!skill) throw new Error(`skill "${nome}" não está na biblioteca (veja: cerebro catalogo)`);
    const pastaHarness = join(raizProjeto(), '.harness');
    const injetada = materializar(skill, join(pastaHarness, 'skills', skill.nome));
    const arqAtividade = join(pastaHarness, 'atividade.json');
    let extra = 'sem atividade aberta: crie .harness/atividade.json para a prova e os lints valerem.';
    if (existsSync(arqAtividade)) {
      const atividade = JSON.parse(readFileSync(arqAtividade, 'utf8'));
      const nova = juntarNaAtividade({ ...atividade, skill: atividade.skill ?? skill.nome }, injetada);
      writeFileSync(arqAtividade, JSON.stringify(nova, null, 2));
      const etapas = (nova.etapas ?? []).filter((e) => e.skill === skill.nome);
      extra = etapas.length
        ? `prova da skill na etapa ${etapas.map((e) => `"${e.nome}" (entrega ${e.entrega ?? 'sem caminho'})`).join(', ')}; lints na atividade.`
        : 'prova e lints da skill juntados em .harness/atividade.json (nenhuma etapa usa esta skill).';
    }
    if (injetada.puladas.length) extra += ` Prova pulada nesta máquina: ${injetada.puladas.join(', ')}.`;
    const ent = descreverEntrega(injetada.entrega);
    await chamar('atualizar', 'skill', { filtro: `nome=eq.${encodeURIComponent(nome)}`, dados: { usos: (skill.usos ?? 0) + 1 } }).catch(() => null);
    const sai = existsSync(arqAtividade) ? JSON.parse(readFileSync(arqAtividade, 'utf8')).ficha?.sai ?? '' : '';
    const plugado = await plugueDaSkill(skill, chamar, { pedido: sai });
    return `${injetada.texto}\n\n${plugado}\n\n${ent ? `Entrega desta skill: ${ent}.\n` : ''}(${extra})`;
  }
  if (acao === 'plugar') {
    // --pendentes: as que faltam avaliar (absorvidas agora ou sem nenhuma ligação de skill)
    if (args.includes('--pendentes') || !args.length) {
      const todas = await chamar('ler', 'skill', { filtro: 'select=nome' });
      const nomes = [...new Set([...plug.lerPendentes().nomes, ...plug.semLigacao(todas, await plug.ligacoesDeSkill(chamar))])];
      return nomes.length ? plugar(nomes, chamar) : 'skill graph em dia: toda skill da Biblioteca está avaliada.';
    }
    const i = args.indexOf('--sozinha');
    if (i >= 0) {
      const [nomeSkill] = args;
      const motivo = args[i + 1];
      if (!motivo) throw new Error('uso: cerebro plugar <nome> --sozinha "<por que não liga a nenhuma>"');
      const { ligar } = await import('./grafo.mjs');
      await ligar([{ de: plug.noDaSkill(nomeSkill), para: plug.noDaSkill(nomeSkill), tipo: 'sozinha', motivo }], { chamar, origem: 'plugar' });
      return `${nomeSkill}: avaliada, sem par na Biblioteca (${motivo})`;
    }
    return plugar(args.filter((a) => !a.startsWith('--')), chamar);
  }
  if (acao === 'cadeia') {
    const alvo = args.join(' ').trim();
    if (!alvo) throw new Error('uso: cerebro cadeia <skill | frente | "pedido">');
    const skills = await chamar('ler', 'skill', { filtro: 'select=nome,descricao,frente_id,recebe,entrega' });
    const ligacoes = await plug.ligacoesDeSkill(chamar);
    const cab = 'Cadeia de skills (a entrega de uma é o que a próxima recebe; "ou" é alternativa da mesma etapa, "junto" vale na mesma etapa). Cada linha vira uma etapa da ficha, com "skill": "<nome>".';
    const daFrente = skills.filter((x) => x.frente_id === alvo);
    if (daFrente.length) {
      const cadeias = plug.cadeiasDaFrente(daFrente, ligacoes);
      if (!cadeias.length) return `frente ${alvo}: nenhuma ligação "alimenta" ainda (rode cerebro plugar --pendentes)`;
      return [cab, ...cadeias.map((c, i) => `\nCadeia ${i + 1}:\n${plug.formatarCadeia(c, skills)}`)].join('\n');
    }
    const ancora = skills.find((x) => x.nome === alvo) ?? plug.skillDoPedido(alvo, skills);
    if (!ancora) return 'nenhuma skill da Biblioteca casa com o pedido (veja: cerebro catalogo)';
    return `${cab}\nPonto de partida: ${ancora.nome}\n${plug.formatarCadeia(plug.cadeiaDe(ancora.nome, ligacoes), skills)}`;
  }
  if (acao === 'plugue') {
    // gatilhos próprios de uma skill (do usuário: fica no banco dele)
    const [nomeSkill, arq] = args;
    if (!nomeSkill || !arq || !existsSync(arq)) throw new Error('uso: cerebro plugue <nome> <arquivo.md com **Gatilho → ação**>');
    const texto = readFileSync(arq, 'utf8');
    const erros = conferirPlugue(texto);
    if (erros.length) throw new Error(erros.join('; '));
    const mudou = await chamar('atualizar', 'skill', { filtro: `nome=eq.${encodeURIComponent(nomeSkill)}`, dados: { plugue: texto, atualizado_em: new Date().toISOString() } });
    return mudou?.length ? `plugue de ${nomeSkill} gravado` : `não está na biblioteca: ${nomeSkill}`;
  }
  if (acao === 'manifesto') {
    if (args[0] === 'aplicar') {
      // pasta com <nome>.json: grava recebe, entrega, prova e lints de cada skill
      const pasta = args[1];
      if (!pasta || !existsSync(pasta)) throw new Error('uso: cerebro manifesto aplicar <pasta-com-nome.json>');
      const saida = [];
      for (const arq of readdirSync(pasta).filter((a) => a.endsWith('.json')).sort()) {
        const nomeSkill = arq.replace(/\.json$/, '');
        const m = validarManifesto(JSON.parse(readFileSync(join(pasta, arq), 'utf8')), arq);
        const mudou = await chamar('atualizar', 'skill', { filtro: `nome=eq.${encodeURIComponent(nomeSkill)}`, dados: { ...m, atualizado_em: new Date().toISOString() } });
        saida.push(mudou?.length ? `manifesto: ${nomeSkill}` : `não está na biblioteca: ${nomeSkill}`);
      }
      return saida.join('\n');
    }
    const nomes = args.filter((a) => !a.startsWith('--'));
    const filtro = `select=nome,recebe,entrega,pronto,frente_id&order=frente_id,nome${nomes.length ? `&nome=in.(${nomes.map(encodeURIComponent).join(',')})` : ''}`;
    let lista = await chamar('ler', 'skill', { filtro });
    if (args.includes('--faltando')) lista = lista.filter((s) => !s.entrega?.o_que);
    if (!lista.length) return args.includes('--faltando') ? 'toda skill da biblioteca tem manifesto.' : 'nenhuma skill encontrada.';
    return ['Manifesto (a entrega de uma etapa é o que a seguinte recebe):', ...lista.map(linhaDoManifesto)].join('\n');
  }
  throw new Error(`ação desconhecida: ${acao}`);
};

// todos os arquivos das pastas de entrega contra os lints da atividade (parte do pronto)
export const lintarEntregas = (raiz, pastas, lints) => {
  if (!lints?.length) return [];
  return pastas
    .filter((p) => existsSync(join(raiz, p)))
    .flatMap((p) => listar(join(raiz, p)).map((rel) => `${p}/${rel}`))
    .filter((rel) => TEXTO.test(rel))
    .flatMap((rel) => avaliarLints(readFileSync(join(raiz, rel), 'utf8'), lints).map((f) => `${rel} ${f}`));
};
