// Memória determinística, sem depender de o Claude lembrar:
//   ler     (UserPromptSubmit): a cada mensagem, busca no banco o que vale para o assunto e injeta;
//                               se a mensagem é correção, marca (a correção tem que virar regra).
//   arquivo (PostToolUse de Read/Edit/Write): arquivo aberto pela primeira vez na sessão busca as regras
//                               daquele arquivo, pasta e tela.
//           arquivo trazido na mensagem (documento que existe no disco) vira pedaços no banco, para ligar.
//   fechar  (Stop):             correção ou preferência marcada e não gravada, ou skill absorvida fora do
//                               skill graph, não deixa o turno acabar.
// Credencial colada no chat: guarda só a impressão (a guarda barra usá-la) e manda levar ao cofre.
// A mesma regra não entra duas vezes na sessão. Banco fora do ar: segue sem memória; o hook nunca trava
// o trabalho por causa da rede.
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bloquear, config, entrada, raiz } from './lib.mjs';
import { contarBloqueio, ehCorrecao, limpar, marca, marcar, TIPOS } from '../scripts/correcao.mjs';
import { achar, impressao } from '../scripts/credencial.mjs';
import { registrar } from '../scripts/evento.mjs';
import { anotar, lerSessao } from '../scripts/sessao-memoria.mjs';

const modo = process.argv[2];
const { prompt = '', session_id: sessao = 'sem-sessao', tool_input: args = {} } = entrada();
const { memoria: ajustes = {} } = config();
const comando = `node "${join(import.meta.dirname, '..', 'scripts', 'correcao.mjs')}"`;
const guardarNoCofre = `node "${join(import.meta.dirname, '..', 'scripts', 'cofre.mjs')}" guardar`;

const comPrazo = (promessa, ms) => Promise.race([promessa, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
const responder = (evento, partes) => {
  if (partes.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: evento, additionalContext: partes.join('\n') } }));
  process.exit(0);
};

// busca pelo assunto, sem repetir o que a sessão já recebeu; anota o que entregou
// sentido: só na mensagem (abrir arquivo busca por palavra e grafo; poupa a cota da Voyage)
const buscar = (assunto, titulo, cobertura = ajustes.cobertura ?? 0.3, sentido = true) =>
  comPrazo(
    (async () => {
      const { chamar } = await import('../scripts/cerebro.mjs');
      const { lerMapa, projetosDaPasta } = await import('../scripts/memoria.mjs');
      const { memoriaDoAssunto } = await import('../scripts/busca.mjs');
      const projetos = projetosDaPasta(raiz(), { ...(await lerMapa()), ...config().projetos });
      const fora = new Set(lerSessao(sessao).entregues);
      const achado = await memoriaDoAssunto(assunto, projetos, chamar, { fora, minimo: ajustes.notaMinima ?? 0, cobertura, titulo, sentido, ajustesSentido: ajustes.sentido });
      if (achado.chaves.length) anotar(sessao, { entregues: achado.chaves });
      return achado.texto;
    })().catch(() => ''),
    ajustes.prazoMs ?? 6000,
  );

// arquivo de fora do trabalho (temporário, dependência, configuração do Claude) não é assunto
const foraDoTrabalho = (caminho) => {
  const real = resolve(caminho).toLowerCase();
  return real.startsWith(resolve(tmpdir()).toLowerCase()) || /[\\/](node_modules|\.git|\.claude|\.harness|\.ph-harness)([\\/]|$)/.test(real);
};

// documento citado na mensagem: texto vira pedaços na hora; PDF e Word pedem o texto extraído antes
const DOCUMENTO = /(?:[A-Za-z]:[\\/]|\/)[^\s"'<>|*?]+?\.(md|txt|csv|json|html?|xml|ya?ml|pdf|docx)(?=[\s"'),.;:]|$)/gi;
const trazidos = async (texto) => {
  // citado pelo usuário vale mesmo na pasta temporária; dependência, git e a pasta do cofre nunca
  const caminhos = [...new Set(String(texto).match(DOCUMENTO) ?? [])].filter((c) => existsSync(c) && !/[\\/](node_modules|\.git|\.ph-harness)([\\/]|$)/i.test(c));
  const novos = caminhos.filter((c) => !lerSessao(sessao).arquivos.includes(`trazido:${resolve(c).toLowerCase()}`));
  if (!novos.length) return [];
  anotar(sessao, { arquivos: novos.map((c) => `trazido:${resolve(c).toLowerCase()}`) });
  const cerebro = `node "${join(import.meta.dirname, '..', 'scripts', 'cerebro.mjs')}"`;
  const saida = ['## Arquivo trazido'];
  for (const caminho of novos) {
    if (/\.(pdf|docx)$/i.test(caminho)) {
      saida.push(`- ${caminho}: extraia o texto para um .md ao lado e rode ${cerebro} pedacos "<o .md>"`);
      continue;
    }
    try {
      const { pedacos } = await import('../scripts/grafo.mjs');
      const lista = await pedacos(caminho);
      await registrar({ tipo: 'grafo', nome: 'arquivo trazido', passou: true, sessao, detalhe: { caminho, pedacos: lista.length } });
      saida.push(`- ${caminho}: ${lista.length} pedaços no banco (${lista.map((p) => `pedaco:${p.id}`).join(', ')}).`);
    } catch (e) {
      saida.push(`- ${caminho}: não guardei (${e.message})`);
    }
  }
  saida.push(`Leia os pedaços e ligue cada um aos conceitos de que fala (palavras do assunto, sinônimos que a pessoa usaria): ${cerebro} ligar '[{"de":"pedaco:N","para":"conceito:palavra","tipo":"cita"}]'`);
  return saida;
};

if (modo === 'ler') {
  const partes = [];
  const trecho = ehCorrecao(prompt, ajustes.correcao);
  if (trecho) {
    marcar(sessao, trecho);
    await registrar({ tipo: 'correcao', nome: 'correção detectada', passou: null, sessao, detalhe: { trecho } });
    partes.push(
      `## Correção do usuário ("${trecho}")`,
      `Corrija o que ele pediu e, antes de terminar o turno, transforme em regra que impede repetir:`,
      `${comando} negar '{"regra":"<o que nunca fazer>","trava":"<regra no harness.config.json, lint da skill ou teste que barra>","frente_id":null,"projeto_id":null,"sessao":"${sessao}"}'`,
      `Não era correção (ex.: pedido de mudança no código): ${comando} dispensar "<por quê>" ${sessao}`,
    );
  }
  const preferencia = ehCorrecao(prompt, ajustes.preferencia);
  if (preferencia) {
    marcar(sessao, preferencia, undefined, 'preferencia');
    await registrar({ tipo: 'preferencia', nome: 'preferência detectada', passou: null, sessao, detalhe: { trecho: preferencia } });
    partes.push(
      `## Preferência do usuário ("${preferencia}")`,
      'Grave antes de terminar o turno, com o alcance certo (geral, frente ou projeto); se troca uma antiga, aponte em substitui:',
      `${comando} preferir '{"regra":"<a preferência, curta>","frente_id":null,"projeto_id":null,"substitui":null,"sessao":"${sessao}"}'`,
      `Não era preferência: ${comando} dispensar "<por quê>" ${sessao} preferencia`,
    );
  }
  const coladas = achar(prompt);
  if (coladas.length) {
    anotar(sessao, { vazadas: coladas.map(impressao) });
    await registrar({ tipo: 'trava', nome: 'credencial-no-chat', passou: false, sessao, detalhe: { quantas: coladas.length } });
    partes.push(
      '## Credencial colada no chat',
      'Não use, não repita, não grave e não mostre esse valor: a guarda barra qualquer ferramenta que o carregue.',
      `Diga ao usuário que a chave ficou exposta no histórico: revogar no painel do serviço e criar outra. Depois abra a janelinha do cofre para a nova: ${guardarNoCofre} NOME_DA_CHAVE "para que serve"`,
    );
  }
  partes.push(...(await trazidos(prompt)));
  const lido = await buscar({ mensagem: prompt });
  if (lido) partes.push(lido);
  responder('UserPromptSubmit', partes);
}


if (modo === 'arquivo') {
  const caminho = args.file_path ?? args.notebook_path;
  if (!caminho || foraDoTrabalho(caminho)) process.exit(0);
  const chave = resolve(caminho).toLowerCase();
  if (lerSessao(sessao).arquivos.includes(chave)) process.exit(0);
  anotar(sessao, { arquivos: [chave] });
  const { termosDoCaminho } = await import('../scripts/busca.mjs');
  const lido = await buscar({ buscados: termosDoCaminho(caminho), arquivo: caminho }, `Memória deste arquivo (${caminho.split(/[\\/]/).slice(-2).join('/')}, lida pelo hook)`, ajustes.coberturaArquivo ?? 0.25, false);
  responder('PostToolUse', lido ? [lido] : []);
}

if (modo === 'fechar') {
  // skill absorvida fica fora do skill graph até ser avaliada (ligada ou "sozinha" com motivo)
  const { contarBloqueioPendentes, lerPendentes, soltarPendentes } = await import('../scripts/plugue.mjs');
  const pendentes = lerPendentes().nomes;
  if (pendentes.length) {
    if (contarBloqueioPendentes() > (ajustes.maxBloqueios ?? 3)) {
      soltarPendentes();
      await registrar({ tipo: 'skill', nome: 'skill sem ligação ignorada', passou: false, sessao, detalhe: { nomes: pendentes } });
    } else {
      const cerebro = `node "${join(import.meta.dirname, '..', 'scripts', 'cerebro.mjs')}"`;
      await registrar({ tipo: 'trava', nome: 'skill-sem-ligacao', passou: false, sessao, detalhe: { nomes: pendentes } });
      bloquear(
        'skill-sem-ligacao',
        `skill absorvida e ainda fora do skill graph: ${pendentes.join(', ')}.`,
        `${cerebro} plugar --pendentes, decida com a skill cérebro e grave com ${cerebro} ligar '[...]'; sem par: ${cerebro} plugar <nome> --sozinha "<por quê>"`,
      );
    }
  }
  const aberta = TIPOS.map((tipo) => marca(sessao, undefined, tipo)).find(Boolean);
  if (!aberta) process.exit(0);
  const { tipo } = aberta;
  const vezes = contarBloqueio(sessao, undefined, tipo);
  // teto contra laço: depois de N avisos, solta e fica registrado que foi ignorada
  if (vezes > (ajustes.maxBloqueios ?? 3)) {
    limpar(sessao, undefined, tipo);
    await registrar({ tipo, nome: `${tipo === 'preferencia' ? 'preferência' : 'correção'} ignorada`, passou: false, sessao, detalhe: { trecho: aberta.trecho, bloqueios: vezes - 1 } });
    process.exit(0);
  }
  if (tipo === 'preferencia') {
    await registrar({ tipo: 'trava', nome: 'preferencia-sem-gravar', passou: false, sessao, detalhe: { trecho: aberta.trecho } });
    bloquear(
      'preferencia-sem-gravar',
      `o usuário disse uma preferência ("${aberta.trecho}") e ela ainda não está no banco.`,
      `${comando} preferir '{"regra":"...","sessao":"${sessao}"}' · ou, se não era: ${comando} dispensar "<por quê>" ${sessao} preferencia`,
    );
  }
  await registrar({ tipo: 'trava', nome: 'correcao-sem-regra', passou: false, sessao, detalhe: { trecho: aberta.trecho } });
  bloquear(
    'correcao-sem-regra',
    `o usuário corrigiu ("${aberta.trecho}") e a correção ainda não virou regra.`,
    `${comando} negar '{"regra":"...","trava":"...","sessao":"${sessao}"}' · ou, se não era correção: ${comando} dispensar "<por quê>" ${sessao}`,
  );
}
