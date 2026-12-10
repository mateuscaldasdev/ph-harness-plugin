// Medidor do chat: quanto da janela o chat ocupa agora, lido do histórico da sessão (transcript).
// Sem chute: vale o último uso registrado pelo Claude (entrada + cache lido + cache criado + saída).
// Sem histórico legível, sem uso registrado ou logo depois de compactar: devolve null (nada trava).
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PEDACO = 512 * 1024;

// linhas do fim do arquivo para trás, lendo só o necessário
function* linhasDoFim(caminho) {
  const tamanho = statSync(caminho).size;
  const fd = openSync(caminho, 'r');
  try {
    let fim = tamanho;
    let resto = Buffer.alloc(0); // corte em bytes: um acento partido entre pedaços não se perde
    while (fim > 0) {
      const inicio = Math.max(0, fim - PEDACO);
      const lido = Buffer.alloc(fim - inicio);
      readSync(fd, lido, 0, lido.length, inicio);
      let buf = Buffer.concat([lido, resto]);
      let corte = buf.lastIndexOf(0x0a);
      while (corte >= 0) {
        const linha = buf.subarray(corte + 1).toString('utf8');
        if (linha.trim()) yield linha;
        buf = buf.subarray(0, corte);
        corte = buf.lastIndexOf(0x0a);
      }
      resto = buf;
      fim = inicio;
    }
    const primeira = resto.toString('utf8');
    if (primeira.trim()) yield primeira;
  } finally {
    closeSync(fd);
  }
}

// linhas do começo do arquivo, lendo só o necessário (o histórico chega a 200 MB)
function* linhasDoComeco(caminho, maxBytes = 64 * 1024 * 1024) {
  const fd = openSync(caminho, 'r');
  try {
    let resto = Buffer.alloc(0);
    let pos = 0;
    while (pos < maxBytes) {
      const lido = Buffer.alloc(PEDACO);
      const n = readSync(fd, lido, 0, PEDACO, pos);
      if (n <= 0) break;
      pos += n;
      let buf = Buffer.concat([resto, lido.subarray(0, n)]);
      let corte = buf.indexOf(0x0a);
      while (corte >= 0) {
        const linha = buf.subarray(0, corte).toString('utf8');
        if (linha.trim()) yield linha;
        buf = buf.subarray(corte + 1);
        corte = buf.indexOf(0x0a);
      }
      resto = buf;
    }
    if (pos < maxBytes && resto.toString('utf8').trim()) yield resto.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

// tamanho real do início do chat: o que entrou na PRIMEIRA resposta do chat principal
// (entrada + cache lido + cache criado, sem a saída); null se não dá para saber
export const inicioDoChat = (caminho) => {
  if (!caminho || !existsSync(caminho)) return null;
  try {
    for (const linha of linhasDoComeco(caminho)) {
      if (!linha.includes('"usage"')) continue;
      let e;
      try { e = JSON.parse(linha); } catch { continue; }
      const u = e.message?.usage;
      if (e.type !== 'assistant' || e.isSidechain || !u || e.message?.model === '<synthetic>') continue;
      const total = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      if (total > 0) return total;
    }
  } catch {
    return null;
  }
  return null;
};

// o mesmo, nos históricos mais recentes do projeto (~/.claude/projects/<pasta>/*.jsonl): { tokens, arquivo } ou null
export const inicioDoProjeto = (casa, projeto, tentativas = 5) => {
  const dir = join(casa, '.claude', 'projects', projeto.replace(/[^A-Za-z0-9]/g, '-'));
  if (!existsSync(dir)) return null;
  const recentes = readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => [join(dir, f), statSync(join(dir, f)).mtimeMs])
    .sort((a, b) => b[1] - a[1])
    .slice(0, tentativas);
  for (const [arquivo] of recentes) {
    const tokens = inicioDoChat(arquivo);
    if (tokens) return { tokens, arquivo };
  }
  return null;
};

const usoTotal = (u) => (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);

// tokens que o chat principal ocupa agora; null se não dá para saber
export const tokensDoChat = (caminho) => {
  if (!caminho || !existsSync(caminho)) return null;
  try {
    for (const linha of linhasDoFim(caminho)) {
      let e;
      try { e = JSON.parse(linha); } catch { continue; }
      if (e.type === 'system' && e.subtype === 'compact_boundary') return null; // compactou depois do último uso
      if (e.type !== 'assistant' || e.isSidechain) continue;
      const u = e.message?.usage;
      if (!u || e.message?.model === '<synthetic>') continue;
      const total = usoTotal(u);
      if (total > 0) return total;
    }
  } catch {
    return null;
  }
  return null;
};

// { tokens, janela, fracao, pct } ou null
export const medir = (caminho, janela = 200000) => {
  const tokens = tokensDoChat(caminho);
  if (tokens == null || !(janela > 0)) return null;
  const fracao = tokens / janela;
  return { tokens, janela, fracao, pct: Math.round(fracao * 100) };
};

const historicos = (caminho) => {
  const dir = caminho.replace(/\.jsonl$/i, '');
  if (dir === caminho || !existsSync(dir)) return [caminho];
  const dentro = readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.jsonl')).map((f) => join(dir, String(f)));
  return [caminho, ...dentro];
};

// tokens gastos no chat desde o começo, subagentes incluídos: { total, novos, relidos } ou null.
// A mesma resposta aparece em várias linhas do histórico: conta uma vez, pelo id.
export const gasto = (caminho) => {
  if (!caminho || !existsSync(caminho)) return null;
  const vistos = new Set();
  let novos = 0;
  let relidos = 0;
  try {
    for (const arquivo of historicos(caminho)) {
      for (const linha of linhasDoFim(arquivo)) {
        if (!linha.includes('"usage"')) continue;
        let e;
        try { e = JSON.parse(linha); } catch { continue; }
        const u = e.message?.usage;
        if (e.type !== 'assistant' || !u || e.message.model === '<synthetic>') continue;
        const id = e.message.id ?? e.uuid;
        if (id != null && vistos.has(id)) continue;
        vistos.add(id);
        novos += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
        relidos += u.cache_read_input_tokens ?? 0;
      }
    }
  } catch {
    return null;
  }
  return novos + relidos > 0 ? { total: novos + relidos, novos, relidos } : null;
};

export const curto = (n) => {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace('.', ',')} mi`;
  if (n >= 1000) return `${Math.round(n / 1000)} mil`;
  return String(n);
};

const GOMOS = 10;
const JANELA_GRANDE = 1000000;

// a linha que o usuário vê a cada mensagem; null quando não há nada medido.
// Chat acima da janela do config: o modelo é o de janela grande.
export const linhaDoChat = (caminho, janela = 200000) => {
  const tokens = tokensDoChat(caminho);
  const g = gasto(caminho);
  const partes = [];
  if (tokens != null && janela > 0) {
    const cabe = tokens > janela ? Math.max(janela, JANELA_GRANDE) : janela;
    const fracao = Math.min(1, tokens / cabe);
    const cheios = Math.min(GOMOS, Math.max(tokens > 0 ? 1 : 0, Math.round(fracao * GOMOS)));
    partes.push(`${'▰'.repeat(cheios)}${'▱'.repeat(GOMOS - cheios)} ${Math.round(fracao * 100)}% da janela (${curto(tokens)} de ${curto(cabe)})`);
  }
  if (g) partes.push(`${curto(g.total)} tokens gastos no chat (${curto(g.novos)} novos, ${curto(g.relidos)} relidos)`);
  return partes.length ? partes.join(' · ') : null;
};

// limite do config: acima de 1 é número de tokens do chat (vale para qualquer janela); até 1 é fração
// da janela, e aí medida acima da janela (config com a janela errada) não o alcança: sem chute, nada trava
const alcancou = (medida, limite) => (limite > 1 ? medida.tokens >= limite : medida.fracao <= 1 && medida.fracao >= limite);
export const rotuloLimite = (limite) => (limite > 1 ? curto(limite) : `${Math.round(limite * 100)}% da janela`);
export const LIMITES = { emendar: 80000, aviso: 110000, fechar: 140000 };

// faixa do chat contra os limites do config: livre · emendar · aviso · fechar
export const faixa = (medida, limites = {}) => {
  if (!medida) return 'livre';
  const { fechar, aviso, emendar } = { ...LIMITES, ...limites };
  if (alcancou(medida, fechar)) return 'fechar';
  if (alcancou(medida, aviso)) return 'aviso';
  if (alcancou(medida, emendar)) return 'emendar';
  return 'livre';
};

const NAO_TEXTO = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.pdf', '.ipynb']);

// Read de arquivo grande inteiro (sem offset nem limit): devolve o nº de linhas se passa do limite; senão null
export const leituraGrande = (args = {}, maxLinhas = 400) => {
  const arquivo = args.file_path;
  if (!arquivo || args.offset != null || args.limit != null || args.pages != null) return null;
  if (NAO_TEXTO.has(extname(arquivo).toLowerCase())) return null;
  try {
    if (!statSync(arquivo).isFile()) return null;
    const texto = readFileSync(arquivo, 'utf8');
    const linhas = texto.split('\n').length - (texto.endsWith('\n') ? 1 : 0);
    return linhas > maxLinhas ? linhas : null;
  } catch {
    return null;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [caminho, janela] = process.argv.slice(2);
  const m = medir(caminho, Number(janela) || undefined);
  process.stdout.write(m ? `${m.pct}% (${m.tokens} de ${m.janela} tokens)\n` : 'sem medida (histórico ilegível ou recém-compactado)\n');
}
