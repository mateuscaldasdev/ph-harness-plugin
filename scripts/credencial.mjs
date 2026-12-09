// Credencial é sempre do cofre. Três gatilhos fixos:
//   colada no chat  -> o hook de leitura guarda só a impressão (hash) e manda levar ao cofre e trocar a chave;
//                      a guarda barra qualquer ferramenta que carregue aquela chave na sessão
//   usada fora do cofre -> comando que lê $X_KEY / $env:X_TOKEN / %X_SECRET% sem "cofre usar" é barrado
//   escrita no comando  -> X_API_KEY=valor (ou $env:X_KEY = "valor") é barrado: o valor ficaria no histórico
import { createHash } from 'node:crypto';

// formatos conhecidos (OpenAI, Anthropic, Voyage, GitHub, AWS, Slack, Google, JWT) e o genérico: 32+ letras e
// números misturados (maiúscula, minúscula e dígito), que não é hash hexadecimal de commit
const PADROES = [
  /\b(?:sk|pa|rk)-[A-Za-z0-9_-]{20,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];
const GENERICO = /[A-Za-z0-9_-]{32,}/g;
const misturado = (t) => /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t) && !/^[0-9a-f]+$/i.test(t);

export const achar = (texto) => {
  const s = String(texto ?? '');
  const conhecidos = PADROES.flatMap((p) => s.match(p) ?? []);
  const genericos = (s.match(GENERICO) ?? []).filter(misturado);
  return [...new Set([...conhecidos, ...genericos])];
};

export const impressao = (token) => createHash('sha256').update(String(token)).digest('hex');

// pedaços do texto com cara de token (16+), comparados pela impressão com o que vazou na sessão
export const carregaVazada = (texto, vazadas = []) => {
  if (!vazadas.length) return false;
  const alvo = new Set(vazadas);
  return (String(texto ?? '').match(/[A-Za-z0-9_.+/=-]{16,}/g) ?? []).some((t) => alvo.has(impressao(t)) || achar(t).some((x) => alvo.has(impressao(x))));
};

// _KEY, APIKEY, _TOKEN, _SECRET, _SENHA, _PASSWORD (MONKEY não é credencial)
const NOME = '((?:[A-Z][A-Z0-9_]*(?:_|API))?(?:KEY|TOKEN|SECRET|SENHA|PASSWORD|PASSWD))(?![A-Z0-9_])';
const LEITURA = new RegExp(`(?:\\$\\{?(?:env:)?${NOME}\\}?|%${NOME}%|process\\.env\\.${NOME}|environ(?:\\.get\\(|\\[)["']${NOME})`, 'gi');
const ESCRITA = new RegExp(`(?:^|[\\s;&|(])(?:export\\s+|set\\s+|\\$env:)?${NOME}\\s*=\\s*["']?(?![$%{])[^\\s"';&|]{8,}`, 'i');
const PELO_COFRE = /cofre(\.mjs)?["']?\s+usar\b/i;

// nome de variável de credencial lida pelo comando, fora do "cofre usar" (as livres ficam de fora)
export const lidaForaDoCofre = (comando, livres = []) => {
  const cmd = String(comando ?? '');
  if (PELO_COFRE.test(cmd)) return null;
  const nomes = [...cmd.matchAll(LEITURA)].map((m) => m.slice(1).find(Boolean)?.toUpperCase()).filter(Boolean);
  return nomes.find((n) => !livres.includes(n)) ?? null;
};

// nomes de credencial citados num texto (skill, doc): CLOUDFLARE_API_TOKEN, OPENAI_API_KEY. Só maiúsculas
// e com prefixo: "TOKEN" sozinho ou "api key" na prosa não contam
export const nomesDeCredencial = (texto) =>
  [...new Set([...String(texto ?? '').matchAll(new RegExp(`(?<![A-Za-z0-9_])${NOME}`, 'g'))].map((m) => m[1]))].filter((n) => /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_/.test(n) || /API(?:KEY|TOKEN)$/.test(n)).sort();

export const escritaNoComando =(comando, livres = []) => {
  const m = String(comando ?? '').match(ESCRITA);
  return m && !livres.includes(m[1].toUpperCase()) ? m[1].toUpperCase() : null;
};
