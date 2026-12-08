// Busca por valor na memória, determinística: mesma mensagem, mesmo resultado.
// Termos da mensagem (sem acento, sem palavras vazias) pontuados contra o texto de cada registro.
// O hook de leitura usa isto a cada mensagem; o Claude refina depois, se precisar.

const VAZIAS = new Set(
  'que para com uma uns umas por mais mas como isso isto esse essa este esta aqui ali voce voces ele ela eles elas nos seu sua seus suas meu minha meus minhas tem ter ser sao esta estao vai vou foi era sobre entre quando onde qual quais quem porque pois tambem ainda agora depois antes sempre todo toda todos todas cada algo nada muito pouco bem pode fazer faz feito dos das nas nos pelo pela pelos pelas num numa ate the and faca facam fazer faz faco crie cria criar escreva escreve escrever adicione adiciona adicionar coloque coloca colocar mude muda mudar ajuste ajusta ajustar troque troca trocar veja ver olha olhe deixe deixa preciso precisa quero queria favor agora hoje amanha ontem novo nova novos novas outro outra mesmo mesma coisa coisas assim entao tipo cara gente pode podia consegue pronto certo ok roda rode rodar nao use usa usar bom dia sim pra pro sem via tem ver vai foi uma dos das nas nos por que com mas seu sua meu sei'.split(' '),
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

const melhores = (lista, buscados, texto, limite, peso = new Map()) =>
  lista
    .map((item) => ({ item, pontos: acertos(buscados, texto(item)).reduce((s, b) => s + (peso.get(b) ?? 1), 0) }))
    .filter((x) => x.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos || Number(b.item.id ?? 0) - Number(a.item.id ?? 0))
    .slice(0, limite)
    .map((x) => x.item);

const LIMITES = { nunca: 6, faca: 6, decisao: 4, conhecimento: 3 };

// alcance: geral (sem projeto) ou um dos projetos desta pasta; substituída ou inativa não entra
export const noAlcance = (p, projetos) => p.ativa !== false && p.ativa !== 0 && (!p.projeto_id || projetos.includes(p.projeto_id));

export const escopo = ({ preferencias = [], decisoes = [], conhecimento = [] }, { mensagem, projetos = [] }, limites = LIMITES) => {
  const buscados = termos(mensagem);
  if (!buscados.length) return { nunca: [], faca: [], decisoes: [], conhecimento: [] };
  const substituidas = new Set(preferencias.map((p) => p.substitui).filter(Boolean));
  const validas = preferencias.filter((p) => noAlcance(p, projetos) && !substituidas.has(p.id));
  const doProjeto = decisoes.filter((d) => projetos.includes(d.projeto_id));
  const textoDecisao = (d) => `${d.decisao} ${d.porque ?? ''}`;
  const textoConhecimento = (c) => `${c.nome} ${c.resumo}`;
  // raridade medida em tudo o que pode entrar, não em cada grupo (grupo pequeno faria tudo parecer raro)
  const peso = pesos(buscados, [...validas.map((p) => p.regra), ...doProjeto.map(textoDecisao), ...conhecimento.map(textoConhecimento)]);
  return {
    nunca: melhores(validas.filter((p) => tipoDe(p) === 'nunca'), buscados, (p) => p.regra, limites.nunca, peso),
    faca: melhores(validas.filter((p) => tipoDe(p) !== 'nunca'), buscados, (p) => p.regra, limites.faca, peso),
    decisoes: melhores(doProjeto, buscados, textoDecisao, limites.decisao, peso),
    conhecimento: melhores(conhecimento, buscados, textoConhecimento, limites.conhecimento, peso),
  };
};

const corta = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));

export const formatar = ({ nunca, faca, decisoes, conhecimento }) => {
  const partes = [];
  if (nunca.length) partes.push('Nunca (valem agora):', ...nunca.map((p) => `- #${p.id} ${corta(p.regra, 220)}${p.trava ? '' : ' (sem trava)'}`));
  if (faca.length) partes.push('Faça assim:', ...faca.map((p) => `- #${p.id} ${corta(p.regra, 220)}`));
  if (decisoes.length) partes.push('Decisões:', ...decisoes.map((d) => `- #${d.id} ${corta(d.decisao, 220)}`));
  if (conhecimento.length) partes.push('Conhecimento (leia o texto se precisar):', ...conhecimento.map((c) => `- ${c.nome}: ${corta(c.resumo, 160)}`));
  return partes.length ? `## Memória para esta mensagem (lida pelo hook)\n${partes.join('\n')}` : '';
};

// Leitura por mensagem: o que é geral (sem frente nem projeto) já entrou no início da sessão; aqui vem
// o que depende do assunto (preferências de frente e de projeto, decisões, conhecimento).
export const memoriaDaMensagem = async (mensagem, projetos, chamar) => {
  if (!termos(mensagem).length) return '';
  const emProjeto = projetos.length ? `&projeto_id=in.(${projetos.map(encodeURIComponent).join(',')})` : null;
  const [todas, decisoes, conhecimento] = await Promise.all([
    chamar('ler', 'preferencia', { filtro: 'order=id.desc' }),
    emProjeto ? chamar('ler', 'decisao', { filtro: `select=id,decisao,porque,projeto_id${emProjeto}&order=id.desc&limit=200` }) : [],
    emProjeto ? chamar('ler', 'conhecimento', { filtro: `select=id,nome,resumo,projeto_id${emProjeto}` }) : [],
  ]);
  const preferencias = todas.filter((p) => p.frente_id || p.projeto_id);
  return formatar(escopo({ preferencias, decisoes, conhecimento }, { mensagem, projetos }));
};
