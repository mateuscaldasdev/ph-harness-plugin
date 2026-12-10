import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registrar } from '../scripts/evento.mjs';

export const raiz = () => process.env.CLAUDE_PROJECT_DIR || process.cwd();

// O padrão mora no plugin; o projeto pode sobrescrever seção por seção com o próprio harness.config.json.
const padrao = join(import.meta.dirname, '..', 'harness.config.json');
export const config = () => {
  const base = JSON.parse(readFileSync(padrao, 'utf8'));
  const local = join(raiz(), 'harness.config.json');
  if (!existsSync(local)) return base;
  const doProjeto = JSON.parse(readFileSync(local, 'utf8'));
  return Object.fromEntries(Object.keys({ ...base, ...doProjeto }).map((k) => [k, { ...base[k], ...doProjeto[k] }]));
};

// qualidade e pronto só valem dentro de uma atividade do harness (pasta .harness no projeto);
// a guarda vale sempre, em todo projeto.
export const emAtividade = () => existsSync(join(raiz(), '.harness'));

export const entrada = () => {
  const texto = readFileSync(0, 'utf8');
  return texto.trim() ? JSON.parse(texto) : {};
};

// ponto único do que entra no contexto do modelo: escreve a saída do hook e registra na tabela evento
// o tamanho estimado (caracteres/4). systemMessage vai só para o usuário: não conta.
export const injetar = async (evento, texto, { hook, sessao = null, extra = {} } = {}) => {
  if (texto) {
    await registrar({ tipo: 'injecao', nome: hook ?? evento, passou: true, sessao, detalhe: { evento, caracteres: texto.length, tokens: Math.ceil(texto.length / 4) } });
  }
  const saida = texto ? { ...extra, hookSpecificOutput: { hookEventName: evento, additionalContext: texto } } : extra;
  if (Object.keys(saida).length) process.stdout.write(JSON.stringify(saida));
};

export const bloquear =(regra, motivo, como) => {
  process.stderr.write(`TRAVOU [${regra}] ${motivo}${como ? `\nComo seguir: ${como}` : ''}\n`);
  process.exit(2);
};

export const casa = (padrao, texto, flags = 'i') => new RegExp(padrao, flags).test(texto);
