// O que a memória já entregou nesta sessão e quais arquivos foram abertos: a mesma regra não entra
// duas vezes, o mesmo arquivo não dispara duas buscas, e a regra nova liga-se aos arquivos da sessão.
// Um arquivo por sessão em ~/.ph-harness (HARNESS_CASA nos testes); os de mais de 7 dias saem sozinhos.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

// mesma pasta das marcas de correção, sem importar correcao.mjs (que importa este: laço)
const pasta = (casa = process.env.HARNESS_CASA || join(homedir(), '.ph-harness')) => casa;

const SEMANA = 7 * 24 * 60 * 60 * 1000;
const arquivo = (sessao, casa) => join(pasta(casa), `sessao-${String(sessao).replace(/[^\w-]/g, '')}.json`);

export const lerSessao = (sessao, casa) => {
  try {
    const dados = JSON.parse(readFileSync(arquivo(sessao, casa), 'utf8'));
    return { entregues: dados.entregues ?? [], arquivos: dados.arquivos ?? [], vazadas: dados.vazadas ?? [] };
  } catch {
    return { entregues: [], arquivos: [], vazadas: [] };
  }
};

const limparVelhas = (casa) => {
  const dir = pasta(casa);
  if (!existsSync(dir)) return;
  for (const nome of readdirSync(dir).filter((n) => /^sessao-.+\.json$/.test(n))) {
    const caminho = join(dir, nome);
    if (Date.now() - statSync(caminho).mtimeMs > SEMANA) rmSync(caminho, { force: true });
  }
};

// vazadas: só a impressão (hash) da credencial colada no chat, nunca o valor
export const anotar = (sessao, { entregues = [], arquivos = [], vazadas = [] }, casa) => {
  const atual = lerSessao(sessao, casa);
  const juntar = (a, b) => [...new Set([...a, ...b])];
  mkdirSync(pasta(casa), { recursive: true });
  limparVelhas(casa);
  const novo = { entregues: juntar(atual.entregues, entregues), arquivos: juntar(atual.arquivos, arquivos), vazadas: juntar(atual.vazadas, vazadas) };
  writeFileSync(arquivo(sessao, casa), JSON.stringify(novo));
  return novo;
};
