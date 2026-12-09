// PostToolUse (Edit/Write): reprova o arquivo recém-editado pelos critérios determinísticos.
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { avaliarLints } from '../scripts/biblioteca.mjs';
import { bloquear, casa, config, emAtividade, entrada, raiz } from './lib.mjs';
import { registrar } from '../scripts/evento.mjs';

if (!emAtividade()) process.exit(0);

const { tool_input: args = {}, session_id: sessao = null } = entrada();
const arquivo = args.file_path;
if (!arquivo || !existsSync(arquivo)) process.exit(0);

const { qualidade: q } = config();
const caminho = relative(raiz(), arquivo).replaceAll('\\', '/');
const ext = extname(arquivo);
const texto = readFileSync(arquivo, 'utf8');
const ehTeste = /(\.test|\.spec)\.|(^|\/)test\//.test(caminho);
const falhas = [];

if (q.extensoesCodigo.includes(ext)) {
  const linhas = texto.split('\n').length;
  const teto = ehTeste ? q.maxLinhasTeste : q.maxLinhasArquivo;
  if (linhas > teto) falhas.push(`[tamanho] ${linhas} linhas (teto ${teto}): divida por responsabilidade`);
  for (const r of q.proibidos) {
    if (r.so && !r.so.includes(ext)) continue;
    if (r.excetoTeste && ehTeste) continue;
    if (casa(r.padrao, texto, 'm')) falhas.push(`[${r.regra}] ${r.motivo}`);
  }
}

if (q.texto.pastas.some((p) => caminho.startsWith(`${p}/`))) {
  for (const r of q.texto.proibidos) if (casa(r.padrao, texto, 'u')) falhas.push(`[${r.regra}] ${r.motivo}`);
  // lints que a skill da atividade trouxe (cerebro skill <nome>)
  const arqAtividade = join(raiz(), config().pronto.arquivo);
  if (existsSync(arqAtividade)) falhas.push(...avaliarLints(texto, JSON.parse(readFileSync(arqAtividade, 'utf8')).lints ?? []));
}

// skill procedural (procedimento: true): todo passo com gatilho → ação
if (/(^|\/)SKILL\.md$/.test(caminho)) {
  const { conferirProcedimento, ehProcedural } = await import('../scripts/procedimento.mjs');
  if (ehProcedural(texto)) falhas.push(...conferirProcedimento(texto));
}

await registrar({ tipo: 'lint', nome: caminho, passou: !falhas.length, sessao, detalhe: { falhas } });
if (falhas.length) bloquear('qualidade', `${caminho}\n- ${falhas.join('\n- ')}`, 'corrija a causa no arquivo; não cale a regra.');
