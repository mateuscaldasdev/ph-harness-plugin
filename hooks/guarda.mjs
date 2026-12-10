// PreToolUse: barra o que não tem volta antes de executar.
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { bloquear, casa, config, entrada } from './lib.mjs';
import { registrar } from '../scripts/evento.mjs';

const { tool_name: ferramenta, tool_input: args = {}, session_id: sessao = null, transcript_path: historico = null } = entrada();
const barrar = async (regra, motivo, como) => {
  await registrar({ tipo: 'trava', nome: regra, passou: false, sessao, detalhe: { ferramenta, motivo } });
  bloquear(regra, motivo, como);
};
const { guarda, contexto: limites = {} } = config();

const alvo = [args.command, args.file_path, args.path, args.pattern, args.glob].filter(Boolean).join(' ');

if (casa(guarda.segredos, alvo) && !casa(guarda.segredosPermitidos, alvo)) {
  await barrar('segredo', `${ferramenta} tocaria um arquivo de segredo.`, 'use o segredo pelo ambiente; nunca leia nem escreva o arquivo.');
}

// arquivo grande inteiro enche o chat: ler o trecho ou buscar
if (ferramenta === 'Read') {
  const { leituraGrande } = await import('../scripts/contexto.mjs');
  const maximo = limites.maxLinhasLeitura ?? 400;
  const linhas = leituraGrande(args, maximo);
  if (linhas) await barrar('leitura-grande', `${args.file_path} tem ${linhas} linhas (máximo ${maximo} lidas de uma vez).`, 'leia o trecho que importa (offset e limit) ou busque com Grep.');
}

// pergunta de botão é curta: a explicação vem antes, no texto, em tópicos
if (ferramenta === 'AskUserQuestion') {
  const maximo = guarda.perguntaMax ?? 200;
  const longa = (args.questions ?? []).find((q) => String(q.question ?? '').length > maximo);
  if (longa) await barrar('pergunta-longa', `a pergunta tem ${String(longa.question).length} caracteres (máximo ${maximo}).`, 'explique antes, no texto, em tópicos; a pergunta fica curta (com base nisso: A, B ou C?).');
}

// credencial: a colada no chat não sai em ferramenta nenhuma; comando só a usa pelo cofre
{
  const { carregaVazada, escritaNoComando, lidaForaDoCofre } = await import('../scripts/credencial.mjs');
  const { lerSessao } = await import('../scripts/sessao-memoria.mjs');
  const tudo = JSON.stringify(args);
  const vazadas = sessao ? lerSessao(sessao).vazadas : [];
  const usarCofre = 'guarde no cofre (janelinha) e use com: node cofre.mjs usar NOME -- <comando>';
  if (carregaVazada(tudo, vazadas)) await barrar('credencial-colada', 'a credencial colada no chat iria para uma ferramenta.', `não use esse valor: o usuário revoga e cria outra; ${usarCofre}`);
  if (ferramenta === 'Bash' || ferramenta === 'PowerShell') {
    const livres = guarda.credenciaisLivres ?? [];
    const escrita = escritaNoComando(args.command, livres);
    if (escrita) await barrar('credencial-no-comando', `${escrita} com o valor escrito no comando ficaria no histórico.`, usarCofre);
    const lida = lidaForaDoCofre(args.command, livres);
    if (lida) await barrar('credencial-fora-do-cofre', `o comando lê ${lida} fora do cofre.`, usarCofre);
  }
}

// Caminho que passa pela pasta do cofre: é ela, está dentro dela ou está acima dela (ex.: a pasta do usuário).
// Não é lista de grafias: cada caminho é expandido (~, $HOME, ${env:USERPROFILE}, %USERPROFILE%, /c/) e comparado.
const pastaCofre = resolve(dirname(process.env.HARNESS_COFRE || join(homedir(), '.ph-harness', 'cofre.json')));
const variavel = (nome) => {
  if (/^home$/i.test(nome)) return process.env.HOME || homedir();
  const chave = Object.keys(process.env).find((k) => k.toLowerCase() === nome.toLowerCase());
  return chave ? process.env[chave] : null;
};
const expandir = (bruto) => {
  let p = String(bruto).replace(/^["']|["']$/g, '');
  p = p.replace(/^~(?=[\\/]|$)/, homedir());
  p = p.replace(/\$\{(?:env:)?(\w+)\}|\$env:(\w+)|\$(\w+)|%(\w+)%/gi, (tudo, a, b, c, d) => variavel(a || b || c || d) ?? tudo);
  p = p.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:/').replace(/^([a-zA-Z]:)$/, '$1/');
  return p;
};
const passaPeloCofre = (bruto) => {
  let p = expandir(bruto);
  if (/[$%]/.test(p)) return false; // variável desconhecida: não dá para saber
  // curinga: vale a pasta onde ele está (ela pode casar com .ph-harness)
  const curinga = p.search(/[*?[]/);
  if (curinga >= 0) {
    const corte = Math.max(p.lastIndexOf('/', curinga), p.lastIndexOf('\\', curinga));
    if (corte < 0) return false;
    p = p.slice(0, corte + 1);
  }
  if (!/^([a-zA-Z]:)?[\\/]/.test(p) && !p.startsWith('.')) return false;
  const base = resolve(p);
  const subir = relative(base, pastaCofre);
  const descer = relative(pastaCofre, base);
  const acima = !subir || (!subir.startsWith('..') && !isAbsolute(subir));
  const dentro = !descer.startsWith('..') && !isAbsolute(descer);
  return acima || dentro;
};

if ((ferramenta === 'Grep' || ferramenta === 'Glob') && args.path && passaPeloCofre(args.path)) {
  await barrar('segredo', `${ferramenta} em ${args.path} passaria pela pasta do cofre.`, 'busque numa pasta de projeto, não na pasta do usuário.');
}

if ((ferramenta === 'Bash' || ferramenta === 'PowerShell') && args.command) {
  const cmd = String(args.command);
  // busca recursiva de conteúdo, ou leitura com curinga
  const busca = /(^|[\s|;&(])(grep|egrep|fgrep)\b[^|;&]*\s(-\w*[rR]\w*|--recursive|--dereference-recursive)\b/i.test(cmd)
    || /(^|[\s|;&(])(rg|ag|ack)(\.exe)?\s/i.test(cmd)
    || /(^|[\s|;&(])findstr\b[^|;&]*\s\/s\b/i.test(cmd)
    || /(-Recurse\b|\s-r\b)[\s\S]*\b(Select-String|sls|Get-Content|gc|cat|type)\b|\b(Select-String|sls)\b[\s\S]*-Recurse\b/i.test(cmd)
    || /(^|[\s|;&(])(gci|ls|dir|Get-ChildItem)\b[^|;&]*-Recurse\b/i.test(cmd);
  const leitura = /(^|[\s|;&(])(grep|egrep|fgrep|rg|ag|ack|findstr|Select-String|sls|cat|type|gc|Get-Content|head|tail|less|more|strings|xxd|od|sed|awk|cp|copy|Copy-Item|tar|zip|Compress-Archive)\b/i.test(cmd);
  const tokens = cmd.match(/"[^"]*"|'[^']*'|[^\s|;&()<>=,]+/g) ?? [];
  const passa = tokens.filter((t) => !/^-/.test(t)).find((t) => {
    const tem = /[*?[]/.test(t);
    return (busca || (leitura && tem)) && passaPeloCofre(t);
  });
  if (passa) {
    await barrar('segredo', `${ferramenta} buscaria ou leria a partir de ${passa}, que passa pela pasta do cofre.`, 'busque numa pasta de projeto, não na pasta do usuário.');
  }
}

if (ferramenta === 'Bash' || ferramenta === 'PowerShell') {
  // todas as regras que o comando pega: liberar uma (push na main com ok) não libera outra (push forçado)
  const pegas = guarda.bash.filter((r) => casa(r.padrao, args.command ?? ''));
  // a que não se libera barra antes: o ok não é gasto num comando que vai ser barrado de qualquer jeito
  const fixa = pegas.find((r) => !r.ok);
  if (fixa) await barrar(fixa.regra, fixa.motivo, 'o usuário executa ele mesmo, se quiser.');
  for (const regra of pegas) {
    // liberável: o ok do usuário (última mensagem dele ou botão depois dela) libera uma vez
    const { okDoUsuario, gastarOk } = await import('../scripts/ok.mjs');
    const ok = historico ? okDoUsuario(historico, regra.ok) : null;
    if (ok && gastarOk(regra.regra, ok.chave)) {
      await registrar({ tipo: 'trava', nome: regra.regra, passou: true, sessao, detalhe: { ferramenta, liberado: 'ok do usuário', texto: ok.texto.slice(0, 200) } });
      continue;
    }
    await barrar(regra.regra, `${regra.motivo}${ok ? ' (o ok da última mensagem já foi usado)' : ''}`, 'peça o ok do usuário no chat (ele escreve, por exemplo, "pode dar push na main") ou ele executa.');
  }
}
