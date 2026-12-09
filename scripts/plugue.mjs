// Skill graph: as skills da Biblioteca ligadas entre si (tabela ligacao, nó skill:<nome>).
//   alimenta    A -> B: o que A entrega é o que B recebe (a ordem da linha de produção)
//   semelhante  A ~ B: fazem a mesma coisa; na cadeia uma é alternativa da outra, nunca etapa a mais
//   junto-com   A + B: valem juntas na mesma etapa (ex.: poteto-mode com a skill de código)
//   sozinha     A: avaliada e sem par na Biblioteca (com o motivo)
// A harness acha as candidatas (palavras do manifesto e, com a Voyage, o sentido); a IA, seguindo a skill
// cérebro, decide e grava. Skill absorvida fica pendente até ser ligada: o hook não deixa o turno acabar.
// O plugue é o bloco Gatilho → ação que acompanha a skill na etapa: o jeito PH Harness de trabalhar com ela.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { forma, termos } from './busca.mjs';
import { nomesDeCredencial } from './credencial.mjs';

export const TIPOS_SKILL = ['alimenta', 'semelhante', 'junto-com', 'sozinha'];
export const SIMETRICOS = ['semelhante', 'junto-com'];
export const noDaSkill = (nome) => `skill:${nome}`;
const nomeDoNo = (no) => String(no).slice('skill:'.length);

// palavras que todo manifesto tem e não dizem do que a skill trata
const COMUNS = new Set(['pronto', 'pronta', 'houver', 'texto', 'arquivo', 'cliente', 'quem', 'skill', 'use', 'usar', 'quando', 'pedido', 'entrega', 'recebe', 'md'].map(forma));
const formas = (texto) => new Set(termos(texto).map(forma).filter((f) => f.length >= 3 && !COMUNS.has(f)));
const textoDe = (s) => [s.nome.replace(/[-_]/g, ' '), s.descricao, s.entrega?.o_que, s.entrega?.arquivo?.replace(/\.\w+$/, '')].filter(Boolean).join(' ');

// raridade de cada palavra na Biblioteca: "instagram" em toda skill de post não diz nada
export const raridade = (skills) => {
  const conta = new Map();
  for (const s of skills) for (const f of formas(textoDe(s))) conta.set(f, (conta.get(f) ?? 0) + 1);
  return new Map([...conta].map(([f, n]) => [f, Math.log(1 + skills.length / n)]));
};

// semelhança por palavras (Dice com peso de raridade); a mesma entrega (mesmo arquivo ou mesmo "o que") soma forte
export const semelhanca = (a, b, idf = new Map()) => {
  const fa = formas(textoDe(a));
  const fb = formas(textoDe(b));
  const w = (f) => idf.get(f) ?? 1;
  const soma = (c) => [...c].reduce((t, f) => t + w(f), 0);
  const comum = soma([...fa].filter((f) => fb.has(f)));
  const dice = soma(fa) + soma(fb) ? (2 * comum) / (soma(fa) + soma(fb)) : 0;
  const mesmaEntrega = (a.entrega?.arquivo && a.entrega.arquivo === b.entrega?.arquivo) || (a.entrega?.o_que && a.entrega.o_que === b.entrega?.o_que);
  return Math.min(1, dice + (mesmaEntrega ? 0.4 : 0));
};

// semelhança pelo sentido (Voyage), quando a pessoa ligou: vetor de cada skill (chave skill:<nome>) guardado
// no banco e refeito só quando o texto muda. Sem chave ou sem rede: mapa vazio, fica só a palavra.
export const parecencasDasSkills = async (skills, chamar, { esperar = false } = {}) => {
  try {
    const sentido = await import('./sentido.mjs');
    if ((await sentido.ligado(chamar)) !== 'voyage') return new Map();
    const chave = await sentido.chaveDaVoyage();
    if (!chave) return new Map();
    const textos = skills.map((x) => ({ chave: noDaSkill(x.nome), texto: textoDe(x), hash: createHash('sha256').update(textoDe(x)).digest('hex').slice(0, 16) }));
    const feitos = new Map((await chamar('ler', 'vetor', { filtro: 'select=chave,hash,modelo,dados' })).filter((v) => v.chave.startsWith('skill:')).map((v) => [v.chave, v]));
    const faltam = textos.filter((t) => feitos.get(t.chave)?.hash !== t.hash || feitos.get(t.chave)?.modelo !== sentido.MODELO);
    if (faltam.length) {
      const { lista } = await sentido.vetores(faltam.map((t) => t.texto.slice(0, 8000)), 'document', chave, { esperar });
      const novos = faltam.map((t, i) => ({ chave: t.chave, modelo: sentido.MODELO, hash: t.hash, dados: sentido.codificar(lista[i]) }));
      await chamar('juntar', 'vetor', { filtro: 'on_conflict=chave', dados: novos });
      for (const v of novos) feitos.set(v.chave, v);
    }
    const vet = new Map(textos.map((t) => [t.chave.slice(6), sentido.decodificar(feitos.get(t.chave).dados)]));
    const mapa = new Map();
    for (const a of vet.keys()) for (const b of vet.keys()) if (a < b) mapa.set(`${a}|${b}`, sentido.parecenca(vet.get(a), vet.get(b)));
    return mapa;
  } catch {
    return new Map();
  }
};

// encaixe A -> B: quanto do que A entrega aparece no que B recebe
export const encaixe = (a, b) => {
  const entrega = formas([a.entrega?.o_que, a.entrega?.arquivo?.replace(/\.\w+$/, '')].filter(Boolean).join(' '));
  const recebe = formas((b.recebe ?? []).join(' '));
  if (!entrega.size || !recebe.size) return 0;
  return [...entrega].filter((f) => recebe.has(f)).length / entrega.size;
};

// candidatas a ligação de uma skill: as que se parecem e as que encaixam antes ou depois dela.
// parecencas (opcional): Map "a|b" -> nota pelo sentido (Voyage), que entra junto da nota por palavras
export const candidatas = (alvo, todas, { ligadas = new Set(), parecencas = new Map(), minSemelhanca = 0.25, minEncaixe = 0.34, limite = 4 } = {}) => {
  const outras = todas.filter((s) => s.nome !== alvo.nome);
  const ja = (de, tipo, para) => ligadas.has(`${de}|${tipo}|${para}`) || (SIMETRICOS.includes(tipo) && ligadas.has(`${para}|${tipo}|${de}`));
  const sentido = (b) => parecencas.get(`${alvo.nome}|${b.nome}`) ?? parecencas.get(`${b.nome}|${alvo.nome}`) ?? 0;
  const idf = raridade(todas);
  const lista = [];
  for (const b of outras) {
    const nota = Math.max(semelhanca(alvo, b, idf), sentido(b) >= 0.75 ? sentido(b) - 0.4 : 0);
    if (nota >= minSemelhanca && !ja(noDaSkill(alvo.nome), 'semelhante', noDaSkill(b.nome)))
      lista.push({ de: noDaSkill(alvo.nome), para: noDaSkill(b.nome), tipo: 'semelhante', nota: Number(nota.toFixed(2)), porque: `fazem coisa parecida (${b.entrega?.o_que ?? b.descricao.slice(0, 60)})` });
    const depois = encaixe(alvo, b);
    if (depois >= minEncaixe && !ja(noDaSkill(alvo.nome), 'alimenta', noDaSkill(b.nome)))
      lista.push({ de: noDaSkill(alvo.nome), para: noDaSkill(b.nome), tipo: 'alimenta', nota: Number(depois.toFixed(2)), porque: `entrega "${alvo.entrega?.o_que}" e ${b.nome} recebe "${(b.recebe ?? []).join('; ')}"` });
    const antes = encaixe(b, alvo);
    if (antes >= minEncaixe && !ja(noDaSkill(b.nome), 'alimenta', noDaSkill(alvo.nome)))
      lista.push({ de: noDaSkill(b.nome), para: noDaSkill(alvo.nome), tipo: 'alimenta', nota: Number(antes.toFixed(2)), porque: `${b.nome} entrega "${b.entrega?.o_que}" e esta recebe "${(alvo.recebe ?? []).join('; ')}"` });
  }
  const porTipo = Map.groupBy(lista.sort((x, y) => y.nota - x.nota), (c) => c.tipo);
  return [...porTipo.values()].flatMap((l) => l.slice(0, limite));
};

// ligações entre skills, lidas do banco
export const ligacoesDeSkill = async (chamar) => (await chamar('ler', 'ligacao', { filtro: 'select=de,para,tipo,peso&de=like.skill:*' })).filter((l) => l.de.startsWith('skill:') && l.para.startsWith('skill:'));

// vizinhança de uma skill no grafo
export const vizinhanca = (nome, ligacoes) => {
  const no = noDaSkill(nome);
  const pega = (filtro, lado) => [...new Set(ligacoes.filter(filtro).map((l) => nomeDoNo(l[lado])))];
  const outro = (l) => (l.de === no ? l.para : l.de);
  return {
    antes: pega((l) => l.tipo === 'alimenta' && l.para === no, 'de'),
    depois: pega((l) => l.tipo === 'alimenta' && l.de === no, 'para'),
    semelhantes: [...new Set(ligacoes.filter((l) => l.tipo === 'semelhante' && (l.de === no || l.para === no)).map((l) => nomeDoNo(outro(l))))].filter((n) => n !== nome),
    junto: [...new Set(ligacoes.filter((l) => l.tipo === 'junto-com' && (l.de === no || l.para === no)).map((l) => nomeDoNo(outro(l))))].filter((n) => n !== nome),
  };
};

// cadeia que passa por uma skill: sobe pelas que a alimentam (a de maior peso) e desce pelas que ela alimenta.
// Semelhantes saem como alternativa da mesma etapa; nunca duas semelhantes como etapas seguidas.
export const cadeiaDe = (nome, ligacoes) => {
  const peso = (l) => Number(l.peso ?? 1);
  const melhor = (lista) => [...lista].sort((a, b) => peso(b) - peso(a))[0];
  const vistos = new Set([nome]);
  const semelhantesDe = (n) => new Set(vizinhanca(n, ligacoes).semelhantes);
  const bloqueado = (n) => vistos.has(n) || [...vistos].some((v) => semelhantesDe(v).has(n));
  const subir = [];
  let atual = nome;
  for (;;) {
    const l = melhor(ligacoes.filter((x) => x.tipo === 'alimenta' && x.para === noDaSkill(atual) && !bloqueado(nomeDoNo(x.de))));
    if (!l) break;
    atual = nomeDoNo(l.de);
    vistos.add(atual);
    subir.unshift(atual);
  }
  const descer = [];
  atual = nome;
  for (;;) {
    const l = melhor(ligacoes.filter((x) => x.tipo === 'alimenta' && x.de === noDaSkill(atual) && !bloqueado(nomeDoNo(x.para))));
    if (!l) break;
    atual = nomeDoNo(l.para);
    vistos.add(atual);
    descer.push(atual);
  }
  return [...subir, nome, ...descer].map((n) => ({ nome: n, ...vizinhanca(n, ligacoes) }));
};

// cadeias de uma frente: começa em cada skill da frente que nada alimenta (e que alimenta alguma)
export const cadeiasDaFrente = (skills, ligacoes) => {
  const nomes = new Set(skills.map((s) => s.nome));
  const temEntrada = (n) => ligacoes.some((l) => l.tipo === 'alimenta' && l.para === noDaSkill(n) && nomes.has(nomeDoNo(l.de)));
  const temSaida = (n) => ligacoes.some((l) => l.tipo === 'alimenta' && l.de === noDaSkill(n));
  return skills.filter((s) => !temEntrada(s.nome) && temSaida(s.nome)).map((s) => cadeiaDe(s.nome, ligacoes));
};

// a skill que melhor casa com o pedido (palavras do pedido no nome e na descrição)
export const skillDoPedido = (pedido, skills) => {
  const buscados = termos(pedido).map(forma);
  const nota = (s) => {
    const fs = formas(textoDe(s));
    return buscados.filter((b) => fs.has(b)).length + (buscados.includes(forma(s.nome)) ? 2 : 0);
  };
  const [melhor] = skills.map((s) => ({ s, n: nota(s) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  return melhor?.s ?? null;
};

export const formatarCadeia = (cadeia, skills) => {
  const porNome = new Map(skills.map((s) => [s.nome, s]));
  return cadeia
    .map((etapa, i) => {
      const s = porNome.get(etapa.nome) ?? {};
      const extra = [etapa.semelhantes.length ? `ou: ${etapa.semelhantes.join(', ')}` : '', etapa.junto.length ? `junto: ${etapa.junto.join(', ')}` : ''].filter(Boolean).join(' · ');
      return `${i + 1}. ${etapa.nome}: recebe ${(s.recebe ?? []).join('; ') || 'nada'} ⇒ entrega ${s.entrega?.o_que ?? '?'}${s.entrega?.arquivo ? ` → ${s.entrega.arquivo}` : ''}${extra ? ` (${extra})` : ''}`;
    })
    .join('\n');
};

// --- pendentes: skill absorvida e ainda não avaliada no grafo -------------------------------------
const casaPadrao = () => process.env.HARNESS_CASA || join(homedir(), '.ph-harness');
const arqPendentes = (casa = casaPadrao()) => join(casa, 'skills-sem-ligacao.json');
export const lerPendentes = (casa) => {
  try {
    return existsSync(arqPendentes(casa)) ? JSON.parse(readFileSync(arqPendentes(casa), 'utf8')) : { nomes: [], bloqueios: 0 };
  } catch {
    return { nomes: [], bloqueios: 0 };
  }
};
const salvar = (estado, casa) => {
  if (!estado.nomes.length) return rmSync(arqPendentes(casa), { force: true });
  mkdirSync(casa ?? casaPadrao(), { recursive: true });
  writeFileSync(arqPendentes(casa), JSON.stringify(estado));
};
export const marcarPendentes = (nomes, casa) => {
  const atual = lerPendentes(casa);
  salvar({ nomes: [...new Set([...atual.nomes, ...nomes])], bloqueios: 0 }, casa);
};
export const resolverPendentes = (nomes, casa) => {
  const atual = lerPendentes(casa);
  salvar({ ...atual, nomes: atual.nomes.filter((n) => !nomes.includes(n)) }, casa);
};
export const contarBloqueioPendentes = (casa) => {
  const atual = lerPendentes(casa);
  salvar({ ...atual, bloqueios: (atual.bloqueios ?? 0) + 1 }, casa);
  return (atual.bloqueios ?? 0) + 1;
};
export const soltarPendentes = (casa) => rmSync(arqPendentes(casa), { force: true });

// skills da Biblioteca sem nenhuma ligação de skill (para quem atualizou o plugin com a Biblioteca cheia)
export const semLigacao = (skills, ligacoes) => {
  const ligadas = new Set(ligacoes.flatMap((l) => [nomeDoNo(l.de), nomeDoNo(l.para)]));
  return skills.map((s) => s.nome).filter((n) => !ligadas.has(n));
};

// --- plugue próprio: o mesmo formato da skill procedural ---------------------------------------------
export const conferirPlugue = (texto) => {
  const t = String(texto ?? '');
  const bloco = t.split(/\*\*Gatilho → ação\*\*/)[1];
  const linhas = bloco?.match(/^\s*-\s+[^\n]*\S\s+→\s+\S[^\n]*$/gm) ?? [];
  return linhas.length ? [] : ['[plugue] sem o bloco **Gatilho → ação** com linhas "- situação → ação"'];
};

// --- o bloco que acompanha a skill na etapa -------------------------------------------------------
const lista = (nomes) => nomes.map((n) => `\`${n}\``).join(', ');
export const bloco = (skill, { viz = { antes: [], depois: [], semelhantes: [], junto: [] }, memoria = '', feitos = [], scripts = import.meta.dirname, porNome = new Map() } = {}) => {
  const p = (nome) => `node "${join(scripts, nome).replaceAll('\\', '/')}"`;
  const credenciais = nomesDeCredencial([skill.corpo, ...Object.values(skill.arquivos ?? {})].join('\n'));
  const entrega = skill.entrega?.o_que ? `${skill.entrega.o_que}${skill.entrega.arquivo ? ` (${skill.entrega.arquivo})` : ''}` : 'a entrega da etapa';
  const provas = (skill.pronto ?? []).map((x) => x.nome);
  const g = [
    `- Antes de começar → leia a memória do assunto abaixo (já buscada pela harness); faltou algo → \`${p('cerebro.mjs')} buscar "<assunto>"\``,
    viz.antes.length
      ? `- Recebe ${(skill.recebe ?? []).join('; ') || 'a entrada da etapa'} → use a entrega da etapa anterior (${lista(viz.antes)}: ${viz.antes.map((n) => porNome.get(n)?.entrega?.o_que).filter(Boolean).join('; ') || 'ver a atividade'}); sem essa etapa, peça ao cliente só o que falta`
      : `- Recebe ${(skill.recebe ?? []).join('; ') || 'nada'} → confira na ficha e na etapa anterior; o que faltar vira pergunta por botão (uma por vez)`,
    ...credenciais.map((n) => `- Precisa de ${n} → \`${p('cofre.mjs')} usar ${n} -- <comando>\` (falta: a janelinha abre); nunca leia, escreva ou peça o valor`),
    `- O cliente decide algo → grave na hora: \`${p('cerebro.mjs')} gravar decisao '{"projeto_id":"...","quem":"...","decisao":"...","porque":"..."}'\``,
    `- O cliente diz como prefere → \`${p('correcao.mjs')} preferir '{"regra":"..."}'\`; corrigiu → \`${p('correcao.mjs')} negar '{"regra":"...","trava":"..."}'\``,
    `- Chegou arquivo novo (md, txt, csv) → \`${p('cerebro.mjs')} pedacos "<arquivo>"\` e ligue cada pedaço aos conceitos (\`cerebro ligar\`)`,
    ...(viz.junto.length ? [`- Vale junto com ${lista(viz.junto)} → injete também: \`${p('cerebro.mjs')} skill <nome>\``] : []),
    ...(viz.semelhantes.length ? [`- Parecida com ${lista(viz.semelhantes)} → use uma só nesta etapa; a outra é alternativa, não etapa a mais`] : []),
    `- Entrega pronta → grave ${entrega} no arquivo da etapa, nunca só no chat${viz.depois.length ? `; a próxima é ${lista(viz.depois)} (recebe ${viz.depois.map((n) => (porNome.get(n)?.recebe ?? []).join('; ')).filter(Boolean).join(' | ') || 'esta entrega'})` : ''}`,
    `- Antes de dar a etapa por feita → rode a prova${provas.length ? ` (${provas.join(', ')})` : ''} da etapa em .harness/atividade.json e marque \`feito: true\` com a nota; a harness liga a entrega a esta skill no grafo`,
  ];
  return [
    '---',
    `## Como trabalhar com esta skill no PH Harness (cérebro)`,
    'A skill acima é o conteúdo técnico, intacto. Este bloco é o jeito de trabalhar: cumpra cada gatilho.',
    '',
    '**Gatilho → ação**',
    ...g,
    '',
    feitos.length ? `Já feito com esta skill: ${feitos.slice(0, 5).join(' · ')}` : 'Já feito com esta skill: nada ainda.',
    '',
    memoria || 'Memória do assunto: nada no banco para esta skill e este pedido.',
    ...(skill.plugue ? ['', `### Gatilhos próprios de ${skill.nome}`, skill.plugue.trim()] : []),
  ].join('\n');
};

// arquivos entregues com a skill (ligação feito-com)
export const feitosCom = async (nome, chamar) =>
  (await chamar('ler', 'ligacao', { filtro: `select=de,criado_em&tipo=eq.feito-com&para=eq.${encodeURIComponent(noDaSkill(nome))}&order=criado_em.desc` }).catch(() => []))
    .map((l) => l.de.replace(/^arquivo:/, ''));
