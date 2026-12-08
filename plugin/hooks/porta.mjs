// PreToolUse (Edit/Write): porta da produção. Nada é escrito no projeto sem ficha aprovada pelo
// cliente. Fica livre: a pasta .harness (onde a ficha nasce) e tudo fora do projeto.
import { isAbsolute, relative, resolve } from 'node:path';
import { bloquear, config, entrada, raiz } from './lib.mjs';
import { lerAtividade } from '../scripts/ponteiro.mjs';

const { tool_input: args = {} } = entrada();
const { linha = {} } = config();
if (linha.ativa === false) process.exit(0);

const arquivo = args.file_path ?? args.notebook_path;
if (!arquivo) process.exit(0);
const rel = relative(raiz(), resolve(raiz(), arquivo));
const foraDoProjeto = rel.startsWith('..') || isAbsolute(rel);
if (foraDoProjeto || rel.split(/[\\/]/)[0] === '.harness') process.exit(0);

const atividade = lerAtividade(raiz());
if (atividade?.estado === 'andando' && atividade.aprovada === true) process.exit(0);

const motivo = !atividade || atividade.estado !== 'andando'
  ? 'não há ordem aberta neste projeto.'
  : 'a ficha da ordem ainda não foi aprovada pelo cliente.';
bloquear('porta', `Produção fechada: ${motivo}`, 'siga a skill ph-harness:linha (recepção, entrevista, decupagem) e só escreva no projeto depois do ok do cliente na ficha.');
