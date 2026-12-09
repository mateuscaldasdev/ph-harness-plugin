// Grafo da memória: nós são registros do banco (preferencia:12, decisao:3, conhecimento:7, pedaco:40),
// arquivos e pastas (arquivo:e:/app/src/dashboard), conceitos (conceito:banner), skills (skill:ig-reel) e
// atividades (atividade:<id>). Ligações na tabela ligacao.
//   pedacos <arquivo> [--projeto id]  quebra o arquivo em pedaços e guarda (o mesmo texto não duplica)
//   ligar '<json>'                    [{"de":"pedaco:40","para":"conceito:banner","tipo":"cita"}, ...]
// O Claude Code monta as ligações de conceito (lê o pedaço e diz do que ele fala); o resto é automático:
// pedaço -> arquivo, regra nova -> pastas abertas na sessão, regra que substitui -> a antiga.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { forma, normalizar } from './busca.mjs';
import { resolverPendentes, TIPOS_SKILL } from './plugue.mjs';

const hash = (t) => createHash('sha256').update(t).digest('hex').slice(0, 16);
export const TEXTO = ['.md', '.txt', '.csv', '.json', '.html', '.htm', '.xml', '.yaml', '.yml', '.ts', '.tsx', '.js', '.mjs', '.py', '.sql', '.css', '.scss'];

// caminho vira nó: absoluto, barra normal, minúsculo (no Windows a caixa não muda o arquivo)
export const noDoArquivo = (caminho) => `arquivo:${resolve(String(caminho)).replace(/\\/g, '/').toLowerCase()}`;
// o arquivo e as pastas dele, da mais funda para a mais rasa (até 3 acima)
export const nosDoArquivo = (caminho) => {
  const nos = [noDoArquivo(caminho)];
  let dir = resolve(String(caminho));
  for (let i = 0; i < 3; i += 1) {
    const acima = dirname(dir);
    if (acima === dir) break;
    dir = acima;
    nos.push(noDoArquivo(dir));
  }
  return nos;
};
export const noDoConceito = (termo) => `conceito:${forma(normalizar(termo).replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, ''))}`;

// pedaços de até ~tamanho caracteres, cortados em título ou parágrafo; cada pedaço leva o título em que está
export const quebrar = (texto, tamanho = 1200) => {
  const blocos = String(texto).replace(/\r\n/g, '\n').split(/\n{2,}|(?=^#{1,6}\s)/m).map((b) => b.trim()).filter(Boolean);
  const pedacos = [];
  let titulo = '';
  let atual = '';
  const fechar = () => {
    if (atual.trim()) pedacos.push(atual.trim());
    atual = '';
  };
  for (const bloco of blocos) {
    if (/^#{1,6}\s/.test(bloco)) {
      fechar();
      titulo = bloco.split('\n')[0].replace(/^#+\s*/, '');
    }
    if (atual && atual.length + bloco.length > tamanho) fechar();
    if (!atual && titulo && !bloco.startsWith('#')) atual = `${titulo}\n`;
    // bloco maior que o tamanho: corta em frases
    if (bloco.length > tamanho) {
      for (const parte of bloco.match(new RegExp(`[\\s\\S]{1,${tamanho}}(?=\\s|$)`, 'g')) ?? [bloco]) {
        atual += parte;
        fechar();
      }
    } else atual += `${atual ? '\n\n' : ''}${bloco}`;
  }
  fechar();
  return pedacos;
};

const chamarPadrao = async () => (await import('./cerebro.mjs')).chamar;

export const pedacos = async (arquivo, { projeto = null, chamar } = {}) => {
  const ch = chamar ?? (await chamarPadrao());
  if (!existsSync(arquivo)) throw new Error(`arquivo não existe: ${arquivo}`);
  if (!TEXTO.includes(extname(arquivo).toLowerCase())) throw new Error(`só texto (${TEXTO.join(' ')}); PDF ou Word: extraia o texto para .md antes`);
  if (statSync(arquivo).size > 2 * 1024 * 1024) throw new Error('arquivo maior que 2 MB: quebre em partes');
  const origem = noDoArquivo(arquivo).slice('arquivo:'.length);
  const partes = quebrar(readFileSync(arquivo, 'utf8'));
  const linhas = await ch('juntar', 'pedaco', {
    filtro: 'on_conflict=chave',
    dados: partes.map((texto, ordem) => ({ chave: `${origem}#${ordem}`, origem, projeto_id: projeto, ordem, texto, hash: hash(texto), ativo: true })),
  });
  // o arquivo encolheu: os pedaços que sobraram saem da busca (a API não apaga)
  await ch('atualizar', 'pedaco', { filtro: `origem=eq.${encodeURIComponent(origem)}&ordem=gte.${partes.length}`, dados: { ativo: false } });
  await ligar(linhas.map((p) => ({ de: `pedaco:${p.id}`, para: `arquivo:${origem}`, tipo: 'parte-de' })), { chamar: ch, origem: 'pedacos' });
  return linhas.map((p) => ({ id: p.id, ordem: p.ordem, inicio: p.texto.slice(0, 90).replace(/\s+/g, ' ') }));
};

const NO = /^(preferencia|decisao|conhecimento|pedaco):\d+$|^arquivo:.+|^conceito:[a-z0-9-]+$|^skill:[\w.-]+$|^atividade:[\w.-]+$/;

export const ligar = async (lista, { chamar, origem = 'claude' } = {}) => {
  const ch = chamar ?? (await chamarPadrao());
  const dados = (Array.isArray(lista) ? lista : [lista]).map((l) => {
    const para = String(l.para ?? '').startsWith('conceito:') ? noDoConceito(String(l.para).slice(9)) : String(l.para ?? '');
    const de = String(l.de ?? '');
    const tipo = String(l.tipo ?? 'cita');
    if (!NO.test(de) || !NO.test(para)) throw new Error(`ligação inválida: ${de} -> ${para} (nós: preferencia:12 · decisao:3 · conhecimento:7 · pedaco:40 · arquivo:<caminho> · conceito:<palavra> · skill:<nome> · atividade:<id>)`);
    if (de.startsWith('skill:') && para.startsWith('skill:') && !TIPOS_SKILL.includes(tipo)) throw new Error(`entre skills o tipo é ${TIPOS_SKILL.join(' · ')} (veio "${tipo}")`);
    if (tipo === 'sozinha' && (de !== para || !l.motivo)) throw new Error('sozinha: de e para são a mesma skill, com "motivo"');
    return { chave: `${de}|${tipo}|${para}`, de, para, tipo, peso: Number(l.peso ?? 1), origem: l.motivo ? `${origem}: ${String(l.motivo).slice(0, 200)}` : origem };
  });
  if (!dados.length) return [];
  // skill citada tem de existir na Biblioteca
  const skills = [...new Set(dados.flatMap((d) => [d.de, d.para]).filter((n) => n.startsWith('skill:')).map((n) => n.slice(6)))];
  if (skills.length) {
    const existem = new Set((await ch('ler', 'skill', { filtro: `select=nome&nome=in.(${skills.map(encodeURIComponent).join(',')})` })).map((x) => x.nome));
    const faltam = skills.filter((n) => !existem.has(n));
    if (faltam.length) throw new Error(`skill fora da Biblioteca: ${faltam.join(', ')}`);
  }
  const gravadas = await ch('juntar', 'ligacao', { filtro: 'on_conflict=chave', dados });
  // skill avaliada no grafo deixa de estar pendente
  const avaliadas = [...new Set(dados.filter((d) => d.de.startsWith('skill:') && d.para.startsWith('skill:')).flatMap((d) => [d.de, d.para]).map((n) => n.slice(6)))];
  if (avaliadas.length) resolverPendentes(avaliadas);
  return gravadas;
};

// etapa feita: o arquivo entregue fica ligado à skill da etapa e à atividade (a busca acha depois o que foi feito com cada skill)
export const ligarEntregas = async (atividade, raiz, { chamar } = {}) => {
  const feitas = (atividade.etapas ?? []).filter((e) => e.feito === true && e.entrega);
  const lista = feitas.flatMap((e) => {
    const arquivo = noDoArquivo(resolve(raiz, e.entrega));
    return [
      ...(atividade.id ? [{ de: arquivo, para: `atividade:${String(atividade.id).replace(/[^\w.-]/g, '-')}`, tipo: 'entrega-de' }] : []),
      ...(e.skill ? [{ de: arquivo, para: `skill:${e.skill}`, tipo: 'feito-com' }] : []),
    ];
  });
  if (!lista.length) return [];
  // skill que saiu da Biblioteca não impede a ligação com a atividade
  try {
    return await ligar(lista, { chamar, origem: 'etapa' });
  } catch {
    return ligar(lista.filter((l) => l.tipo !== 'feito-com'), { chamar, origem: 'etapa' });
  }
};

// regra nova nasce ligada às pastas dos arquivos abertos na sessão (as últimas 5)
export const ligarAosArquivos = async (chave, arquivos = [], { chamar } = {}) => {
  const pastas = [...new Set(arquivos.slice(-5).map((a) => noDoArquivo(dirname(a))))];
  return ligar(pastas.map((para) => ({ de: chave, para, tipo: 'nasceu-em' })), { chamar, origem: 'sessao' });
};

const emLista = (nos) => nos.filter((n) => !n.includes(',')).map(encodeURIComponent).join(',');

// um passo no grafo: o que liga aos conceitos buscados, ao arquivo (e pastas) e aos registros já achados
export const vizinhos = async ({ buscados = [], arquivo = null, chaves = [] }, chamar) => {
  const alvos = [...buscados.map(noDoConceito), ...(arquivo ? nosDoArquivo(arquivo) : [])];
  const consultas = [];
  if (alvos.length) consultas.push(chamar('ler', 'ligacao', { filtro: `select=de,para,tipo,peso&para=in.(${emLista(alvos)})` }));
  if (chaves.length) {
    consultas.push(chamar('ler', 'ligacao', { filtro: `select=de,para,tipo,peso&de=in.(${emLista(chaves)})` }));
    consultas.push(chamar('ler', 'ligacao', { filtro: `select=de,para,tipo,peso&para=in.(${emLista(chaves)})` }));
  }
  const ligacoes = (await Promise.all(consultas)).flat();
  const registro = /^(preferencia|decisao|conhecimento|pedaco):\d+$/;
  const achados = new Map();
  const somar = (no, peso) => registro.test(no) && !chaves.includes(no) && achados.set(no, (achados.get(no) ?? 0) + Number(peso ?? 1));
  for (const l of ligacoes) {
    if (alvos.includes(l.para)) somar(l.de, l.peso);
    if (chaves.includes(l.de)) somar(l.para, l.peso);
    if (chaves.includes(l.para)) somar(l.de, l.peso);
  }
  return [...achados.entries()].sort((a, b) => b[1] - a[1]).map(([no]) => no);
};
