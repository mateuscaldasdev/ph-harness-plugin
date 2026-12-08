#!/usr/bin/env node
// Sobe o banco próprio do usuário (Postgres + API) com Docker, no PC ou num servidor.
//   node instalar-banco.mjs                      -> banco no PC, API em http://127.0.0.1:3010
//   node instalar-banco.mjs --porta 3020
//   node instalar-banco.mjs --servidor --url https://harness.exemplo.com
//        -> no servidor: a API escuta em todas as interfaces (ponha HTTPS na frente) e o
//           arquivo de configuração para levar ao PC fica em ~/.ph-harness/banco/env-do-pc
//   --forcar   sobrescreve ~/.ph-harness/env mesmo que já aponte para outro banco
// Rodar de novo atualiza o esquema e mantém dados, senhas e token.
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const b64url = (dado) => Buffer.from(dado).toString('base64url');

export const assinarToken = (segredo, carga = { role: 'harness_web' }) => {
  const corpo = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(carga))}`;
  return `${corpo}.${createHmac('sha256', segredo).update(corpo).digest('base64url')}`;
};

export const gerarSegredos = () => ({
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  AUTH_PASSWORD: randomBytes(24).toString('hex'),
  JWT_SECRET: randomBytes(32).toString('hex'),
});

export const lerEnv = (texto) =>
  Object.fromEntries(texto.split(/\r?\n/).map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));

export const escreverEnv = (valores) => `${Object.entries(valores).map(([k, v]) => `${k}=${v}`).join('\n')}\n`;

export const opcoes = (argv) => {
  const valor = (nome) => {
    const i = argv.indexOf(nome);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const porta = Number(valor('--porta') ?? 3010);
  const servidor = argv.includes('--servidor');
  const url = valor('--url') ?? `http://127.0.0.1:${porta}`;
  if (servidor && !valor('--url')) throw new Error('no servidor, diga o endereço público da API: --url https://...');
  return { porta, servidor, url: url.replace(/\/+$/, ''), forcar: argv.includes('--forcar') };
};

// o env do cliente só é trocado se não existir, se já for deste banco ou com --forcar
export const podeGravarCliente = (textoAtual, url, forcar) => forcar || !textoAtual || lerEnv(textoAtual).HARNESS_API_URL === url;

const docker = (pasta, args, entrada) =>
  execFileSync('docker', ['compose', '--project-directory', pasta, ...args], {
    cwd: pasta,
    input: entrada,
    encoding: 'utf8',
    stdio: [entrada === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });

const esperar = async (teste, segundos, oque) => {
  for (let i = 0; i < segundos; i += 1) {
    if (await teste().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${oque} não respondeu em ${segundos} s`);
};

const instalar = async (argv) => {
  const op = opcoes(argv);
  try {
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' });
  } catch {
    throw new Error('precisa do Docker com o compose (no PC: Docker Desktop). Instale e rode de novo.');
  }
  const casa = join(homedir(), '.ph-harness');
  const pasta = join(casa, 'banco');
  mkdirSync(join(pasta, 'sql'), { recursive: true });
  const origem = join(import.meta.dirname, '..', 'banco');
  copyFileSync(join(origem, 'docker-compose.yml'), join(pasta, 'docker-compose.yml'));
  const arquivosSql = readdirSync(join(origem, 'sql')).filter((f) => f.endsWith('.sql')).sort();
  for (const f of arquivosSql) copyFileSync(join(origem, 'sql', f), join(pasta, 'sql', f));

  const envBanco = join(pasta, '.env');
  const atual = existsSync(envBanco) ? lerEnv(readFileSync(envBanco, 'utf8')) : {};
  const segredos = atual.JWT_SECRET ? atual : { ...atual, ...gerarSegredos() };
  writeFileSync(envBanco, escreverEnv({ ...segredos, PORTA: op.porta, BIND: op.servidor ? '0.0.0.0' : '127.0.0.1' }), { mode: 0o600 });

  process.stdout.write('subindo o banco (a primeira vez baixa as imagens)...\n');
  docker(pasta, ['up', '-d']);
  await esperar(async () => docker(pasta, ['exec', '-T', 'db', 'pg_isready', '-U', 'harness', '-d', 'harness']).includes('accepting'), 90, 'o Postgres');
  const senha = segredos.AUTH_PASSWORD.replace(/'/g, "''");
  for (const f of arquivosSql) {
    const sql = `\\set senha '${senha}'\n${readFileSync(join(pasta, 'sql', f), 'utf8')}`;
    docker(pasta, ['exec', '-T', 'db', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'harness', '-d', 'harness'], sql);
  }
  docker(pasta, ['restart', 'api']);

  const token = assinarToken(segredos.JWT_SECRET);
  const local = `http://127.0.0.1:${op.porta}`;
  await esperar(async () => (await fetch(`${local}/projeto?select=id`, { headers: { Authorization: `Bearer ${token}` } })).ok, 60, 'a API');

  const cliente = escreverEnv({ HARNESS_API_URL: op.url, HARNESS_API_TOKEN: token });
  if (op.servidor) {
    writeFileSync(join(pasta, 'env-do-pc'), cliente, { mode: 0o600 });
    return `banco no ar. Leve ${join(pasta, 'env-do-pc')} para o PC como ~/.ph-harness/env (o token está nele; não ponha em repositório).`;
  }
  const envCliente = join(casa, 'env');
  const textoAtual = existsSync(envCliente) ? readFileSync(envCliente, 'utf8') : '';
  if (!podeGravarCliente(textoAtual, op.url, op.forcar)) {
    return `banco no ar em ${op.url}, mas ${envCliente} já aponta para outro banco e ficou como estava. Para trocar: --forcar.`;
  }
  writeFileSync(envCliente, cliente, { mode: 0o600 });
  return `banco no ar em ${op.url}; configuração gravada em ${envCliente}. Registre um projeto: node "${join(import.meta.dirname, 'cerebro.mjs')}" projeto <id> <repositorio> "<nome>"`;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  instalar(process.argv.slice(2)).then(
    (msg) => process.stdout.write(`${msg}\n`),
    (e) => {
      process.stderr.write(`${String(e.stderr || e.message).trim()}\n`);
      process.exit(1);
    },
  );
}
