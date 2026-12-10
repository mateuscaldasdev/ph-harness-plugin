// Busca por valor na memória, determinística: mesma mensagem, mesmo resultado.
// Termos da mensagem (sem acento, sem palavras vazias) pontuados contra o texto de cada registro.
// O hook de leitura usa isto a cada mensagem; o Claude refina depois, se precisar.

const VAZIAS = new Set(
  'que para com uma uns umas por mais mas como isso isto esse essa este esta aqui ali voce voces ele ela eles elas nos seu sua seus suas meu minha meus minhas tem ter ser sao esta estao vai vou foi era sobre entre quando onde qual quais quem porque pois tambem ainda agora depois antes sempre todo toda todos todas cada algo nada muito pouco bem pode fazer faz feito dos das nas nos pelo pela pelos pelas num numa ate the and faca facam fazer faz faco crie cria criar escreva escreve escrever adicione adiciona adicionar coloque coloca colocar mude muda mudar ajuste ajusta ajustar troque troca trocar veja ver olha olhe deixe deixa preciso precisa quero queria favor agora hoje amanha ontem novo nova novos novas outro outra mesmo mesma coisa coisas assim entao tipo cara gente pode podia consegue pronto certo ok roda rode rodar nao use usa usar bom dia sim pra pro sem via tem ver vai foi uma dos das nas nos por que com mas seu sua meu sei abre abrir abra aberto confere conferir confira atualizei atualiza atualizar atualizado vamos bora parte configura configurar configure tenta tentar verifica verificar olhar olha mostra mostrar manda mandar chama chamar'.split(' '),
);

// preferência que começa por nunca/não é negativação (banco sem a coluna tipo ainda: deduz pelo texto)
export const NEGACAO = /^\s*(\d{2}\/\d{2}\s*·\s*)?(nunca|não|nao|jamais)(?=[^\p{L}\p{N}_]|$)(?!\s+(existe|existem|há|ha|é|e|tem)(?=[^\p{L}\p{N}_]|$))/iu;
export const tipoDe = (p) => p.tipo ?? (NEGACAO.test(p.regra ?? '') ? 'nunca' : 'faca');

export const normalizar = (texto) =>
  String(texto ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export const termos = (texto) => [...new Set(normalizar(texto).match(/[a-z0-9][a-z0-9-]{2,}/g) ?? [])].filter((t) => !VAZIAS.has(t));

// mesma forma para plural e gênero: "botoes"/"botao", "posts"/"post", "roxa"/"roxo", "telas"/"tela"
export const forma = (t) => {
  let f = t.replace(/oes$|aes$/, 'ao').replace(/ns$/, 'm');
  if (f.length >= 4) f = f.replace(/s$/, '');
  if (f.length >= 4) f = f.replace(/[ao]$/, '');
  return f;
};
// palavra longa casa também pela raiz (menos 3 letras): "legendas" acha "legenda", "perguntas" acha "pergunta";
// curta não ("pagina" não acha "paginacao", "funcionamento" não acha "funcionalidade")
// só no sentido da mensagem: "commit" não acha "commitar" (o inverso traria "pagina" -> "paginacao"); a busca por significado cobre
const casam = (b, r) => forma(b) === forma(r) || (b.length >= 7 && r.startsWith(b.slice(0, b.length - 3)));
const acertos = (buscados, texto) => {
  const doRegistro = termos(texto);
  return buscados.filter((b) => doRegistro.some((r) => casam(b, r)));
};
export const pontuar = (buscados, texto) => acertos(buscados, texto).length;

// peso de cada termo pela raridade em tudo o que pode entrar: termo raro diz mais do assunto que "tela".
// Toda regra com acerto concorre; a ordem é pelo peso somado e o limite do grupo segura o volume.
export const pesos = (buscados, textos) => {
  const listas = textos.map((t) => acertos(buscados, t));
  return new Map(buscados.map((b) => [b, Math.log(1 + textos.length / Math.max(1, listas.filter((l) => l.includes(b)).length))]));
};

// chave de cada registro no banco e no grafo: preferencia:12 · decisao:3 · conhecimento:7 · pedaco:4
export const chave = (tabela, item) => `${tabela}:${item.id}`;

// relevância de um item = soma dos pesos dos termos da mensagem que ele casa.
// nota mínima: acerto só num termo que aparece em quase tudo não traz a regra (ruído de mensagem curta).
// cobertura: com 2 termos ou mais, o item precisa cobrir essa fração do peso da mensagem (um termo solto não basta).
// fora: o que já entrou nesta sessão não entra de novo.
const melhores = (lista, buscados, texto, limite, { peso = new Map(), minimo = 0, cobertura = 0, fora = new Set(), tabela }) => {
  const total = buscados.reduce((s, b) => s + (peso.get(b) ?? 1), 0);
  const corte = buscados.length >= 2 ? Math.max(minimo, cobertura * total) : minimo;
  return lista
    .filter((item) => !fora.has(chave(tabela, item)))
    .map((item) => ({ item, pontos: acertos(buscados, texto(item)).reduce((s, b) => s + (peso.get(b) ?? 1), 0) }))
    .filter((x) => x.pontos > 0 && x.pontos >= corte)
    .sort((a, b) => b.pontos - a.pontos || Number(b.item.id ?? 0) - Number(a.item.id ?? 0))
    .slice(0, limite)
    .map((x) => x.item);
};

// teto por tipo; o hook da mensagem usa o do config (memoria.limites), mais apertado
export const LIMITES = { nunca: 6, faca: 6, decisao: 4, conhecimento: 3, pedaco: 3, ligadas: 4 };

// valendo: não arquivado e sem "vale até" passado (o vencido sai da busca; nada se apaga)
const hojeISO = () => new Date().toISOString().slice(0, 10);
export const valendo = (x, hoje = hojeISO()) => x.arquivado !== true && x.arquivado !== 1 && !(x.vale_ate && String(x.vale_ate).slice(0, 10) < hoje);

// alcance: geral (sem projeto) ou um dos projetos desta pasta; substituída, inativa, arquivada ou vencida não entra
export const noAlcance = (p, projetos) => p.ativa !== false && p.ativa !== 0 && valendo(p) && (!p.projeto_id || projetos.includes(p.projeto_id));

// a busca entregou: grava "visto por último em" (base da revisão de regra sem uso). Falha não atrapalha a busca.
export const marcarVistos = async (chaves, chamar, agora = new Date()) => {
  const porTabela = {};
  for (const k of chaves) {
    const [tabela, id] = k.split(':');
    if (['preferencia', 'decisao', 'conhecimento', 'plano'].includes(tabela) && /^\d+$/.test(id)) (porTabela[tabela] ??= []).push(id);
  }
  await Promise.all(
    Object.entries(porTabela).map(([t, ids]) => chamar('atualizar', t, { filtro: `id=in.(${[...new Set(ids)].join(',')})`, dados: { visto_em: agora.toISOString() } }).catch(() => null)),
  );
};

const VAZIO = { nunca: [], faca: [], decisoes: [], conhecimento: [], pedacos: [] };
const textoDecisao = (d) => `${d.decisao} ${d.porque ?? ''}`;
const textoConhecimento = (c) => `${c.nome} ${c.resumo}`;

// o que pode entrar, já filtrado por alcance (substituída, inativa, de outro projeto ficam fora)
const candidatos = ({ preferencias = [], decisoes = [], conhecimento = [], pedacos = [] }, projetos) => {
  const substituidas = new Set(preferencias.map((p) => p.substitui).filter(Boolean));
  return {
    validas: preferencias.filter((p) => noAlcance(p, projetos) && !substituidas.has(p.id)),
    doProjeto: decisoes.filter((d) => projetos.includes(d.projeto_id) && valendo(d)),
    conhecimento: conhecimento.filter((c) => valendo(c)),
    pedacos: pedacos.filter((p) => p.ativo !== false && p.ativo !== 0 && (!p.projeto_id || projetos.includes(p.projeto_id))),
  };
};

// buscados: termos da mensagem ou do caminho do arquivo
export const escopo = (dados, { mensagem, buscados = termos(mensagem), projetos = [], fora = new Set(), minimo = 0, cobertura = 0 }, limites = LIMITES) => {
  if (!buscados.length) return VAZIO;
  const { validas, doProjeto, conhecimento, pedacos } = candidatos(dados, projetos);
  // raridade medida em tudo o que pode entrar, não em cada grupo (grupo pequeno faria tudo parecer raro)
  const peso = pesos(buscados, [...validas.map((p) => p.regra), ...doProjeto.map(textoDecisao), ...conhecimento.map(textoConhecimento), ...pedacos.map((p) => p.texto)]);
  const de = (tabela) => ({ peso, minimo, cobertura, fora, tabela });
  return {
    nunca: melhores(validas.filter((p) => tipoDe(p) === 'nunca'), buscados, (p) => p.regra, limites.nunca, de('preferencia')),
    faca: melhores(validas.filter((p) => tipoDe(p) !== 'nunca'), buscados, (p) => p.regra, limites.faca, de('preferencia')),
    decisoes: melhores(doProjeto, buscados, textoDecisao, limites.decisao, de('decisao')),
    conhecimento: melhores(conhecimento, buscados, textoConhecimento, limites.conhecimento, de('conhecimento')),
    pedacos: melhores(pedacos, buscados, (p) => p.texto, limites.pedaco, de('pedaco')),
  };
};

export const chavesDe = ({ nunca, faca, decisoes, conhecimento, pedacos = [] }) => [
  ...[...nunca, ...faca].map((p) => chave('preferencia', p)),
  ...decisoes.map((d) => chave('decisao', d)),
  ...conhecimento.map((c) => chave('conhecimento', c)),
  ...pedacos.map((p) => chave('pedaco', p)),
];

// um passo no grafo: o que está ligado ao assunto entra marcado "(ligada)", até o limite
export const juntarLigadas = (achado, nos, dados, { projetos = [], fora = new Set(), via = 'ligada' }, limite = LIMITES.ligadas) => {
  const { validas, doProjeto, conhecimento, pedacos } = candidatos(dados, projetos);
  const porChave = new Map([
    ...validas.map((p) => [chave('preferencia', p), [tipoDe(p) === 'nunca' ? 'nunca' : 'faca', p]]),
    ...doProjeto.map((d) => [chave('decisao', d), ['decisoes', d]]),
    ...conhecimento.map((c) => [chave('conhecimento', c), ['conhecimento', c]]),
    ...pedacos.map((p) => [chave('pedaco', p), ['pedacos', p]]),
  ]);
  const ja = new Set(chavesDe(achado));
  const novo = Object.fromEntries(Object.entries(achado).map(([k, v]) => [k, [...v]]));
  for (const no of nos.filter((n) => porChave.has(n) && !ja.has(n) && !fora.has(n)).slice(0, limite)) {
    const [grupo, item] = porChave.get(no);
    novo[grupo].push({ ...item, via });
  }
  return novo;
};

// caminho de arquivo vira assunto: as últimas pastas e o nome, quebrados em palavras, sem as de código
const DO_CODIGO = new Set(
  'src app apps lib libs index component components componente componentes spec test tests teste testes utils util shared service services module modules main dist public assets plugin plugins script scripts hook hooks pages page core common types tipos styles style mjs cjs tsx jsx json html scss css yaml yml txt'.split(' '),
);
export const termosDoCaminho = (caminho) => {
  const partes = String(caminho ?? '').split(/[\\/]/).filter(Boolean).slice(-4);
  const palavras = partes.join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ');
  return termos(palavras).filter((t) => !DO_CODIGO.has(t));
};

const corta = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const marca = (x) => (x.via ? ` (${x.via})` : '');

export const formatar = ({ nunca, faca, decisoes, conhecimento, pedacos = [] }, titulo = 'Memória para esta mensagem (lida pelo hook)') => {
  const partes = [];
  if (nunca.length) partes.push('Nunca (valem agora):', ...nunca.map((p) => `- #${p.id} ${corta(p.regra, 220)}${p.trava ? '' : ' (sem trava)'}${marca(p)}`));
  if (faca.length) partes.push('Faça assim:', ...faca.map((p) => `- #${p.id} ${corta(p.regra, 220)}${marca(p)}`));
  if (decisoes.length) partes.push('Decisões:', ...decisoes.map((d) => `- #${d.id} ${corta(d.decisao, 220)}${marca(d)}`));
  if (conhecimento.length) partes.push('Conhecimento (leia o texto se precisar):', ...conhecimento.map((c) => `- ${c.nome}: ${corta(c.resumo, 160)}${marca(c)}`));
  if (pedacos.length) partes.push('Trechos de arquivo (o pedaço inteiro: cerebro ler pedaco "id=eq.N"):', ...pedacos.map((p) => `- pedaço ${p.id} de ${p.origem.split('/').slice(-2).join('/')}: ${corta(p.texto.replace(/\s+/g, ' '), 160)}${marca(p)}`));
  return partes.length ? `## ${titulo}\n${partes.join('\n')}` : '';
};

// Leitura por gatilho (mensagem, arquivo, atividade): o que é geral (sem frente nem projeto) já entrou no
// início da sessão; aqui vem o que depende do assunto (preferências de frente e de projeto, decisões,
// conhecimento, trechos de arquivo) e, um passo no grafo, o que está ligado a ele.
// gerais: true traz também as gerais (a busca da recepção, feita pelo comando, olha tudo).
export const memoriaDoAssunto = async ({ mensagem, buscados = termos(mensagem), arquivo = null }, projetos, chamar, { fora = new Set(), minimo = 0, cobertura = 0, gerais = false, titulo, sentido = true, ajustesSentido, limites: tetos } = {}) => {
  const limites = { ...LIMITES, ...tetos };
  if (!buscados.length && !arquivo) return { texto: '', chaves: [] };
  const emProjeto = projetos.length ? `projeto_id=in.(${projetos.map(encodeURIComponent).join(',')})` : null;
  const [todas, decisoes, conhecimento, pedacos] = await Promise.all([
    chamar('ler', 'preferencia', { filtro: 'order=id.desc' }),
    emProjeto ? chamar('ler', 'decisao', { filtro: `${emProjeto}&order=id.desc&limit=200` }) : [],
    emProjeto ? chamar('ler', 'conhecimento', { filtro: emProjeto }) : [],
    chamar('ler', 'pedaco', { filtro: 'select=id,origem,ordem,texto,projeto_id,ativo&ativo=eq.true' }).catch(() => []),
  ]);
  const preferencias = gerais ? todas : todas.filter((p) => p.frente_id || p.projeto_id);
  const dados = { preferencias, decisoes, conhecimento, pedacos };
  let achado = escopo(dados, { buscados, projetos, fora, minimo, cobertura }, limites);
  const { vizinhos } = await import('./grafo.mjs');
  const nos = await vizinhos({ buscados, arquivo, chaves: chavesDe(achado) }, chamar).catch(() => []);
  if (nos.length) achado = juntarLigadas(achado, nos, dados, { projetos, fora }, limites.ligadas);
  // pelo sentido (se a pessoa ligou a Voyage): o que está perto da mensagem, mesmo com outras palavras
  if (sentido) {
    const { nosPeloSentido } = await import('./sentido.mjs');
    const perto = await nosPeloSentido(mensagem ?? buscados.join(' '), chamar, ajustesSentido).catch(() => []);
    if (perto.length) achado = juntarLigadas(achado, perto, dados, { projetos, fora, via: 'sentido' }, limites.ligadas);
  }
  const chaves = chavesDe(achado);
  await marcarVistos(chaves, chamar);
  return { texto: formatar(achado, titulo), chaves };
};

export const memoriaDaMensagem = async (mensagem, projetos, chamar, opcoes) => (await memoriaDoAssunto({ mensagem }, projetos, chamar, opcoes)).texto;
