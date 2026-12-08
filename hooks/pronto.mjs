// Stop / SubagentStop: fiscal da linha de produção (regras em scripts/linha.mjs).
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bloquear, config, entrada, raiz } from './lib.mjs';
import { registrarAtividade } from '../scripts/cerebro.mjs';
import { lintarEntregas } from '../scripts/biblioteca.mjs';
import { avaliarParada } from '../scripts/linha.mjs';
import { registrar } from '../scripts/evento.mjs';

const { hook_event_name: evento, session_id: sessao = null } = entrada();
const { pronto, qualidade } = config();
const caminho = join(raiz(), pronto.arquivo);
if (!existsSync(caminho)) process.exit(0);
const atividade = JSON.parse(readFileSync(caminho, 'utf8'));
// na linha, executor e inspetor fazem uma parte e param; quem cobra o fim é a conversa principal
if (evento === 'SubagentStop' && 'ficha' in atividade) process.exit(0);

const rodar = ({ nome, cmd }) => {
  try {
    execSync(cmd, { cwd: raiz(), stdio: 'pipe', timeout: 300_000 });
    return null;
  } catch (e) {
    const saida = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').slice(-15).join('\n');
    return `${nome}: ${cmd}\n${saida}`;
  }
};
const lerInspecao = () => {
  const arq = join(raiz(), '.harness', 'inspecao.json');
  try {
    return existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : null;
  } catch {
    return null;
  }
};

const veredito = avaliarParada(atividade, { raiz: raiz(), rodar, inspecao: lerInspecao(), lintar: () => lintarEntregas(raiz(), qualidade.texto.pastas, atividade.lints) });
if (veredito.acao === 'livre') process.exit(0);

const anotar = (nome, passou, detalhe = {}) => registrar({ tipo: 'prova', nome, passou, sessao, atividade: atividade.id ?? null, detalhe });

const salvar = async (mudanca, falhasGravadas = []) => {
  const nova = { ...atividade, ...mudanca };
  writeFileSync(caminho, JSON.stringify(nova, null, 2));
  if (nova.estado === 'andando') return;
  // memória no banco: tenta, mas nunca segura o fechamento por causa da rede
  await registrarAtividade(nova, falhasGravadas).catch((e) => process.stderr.write(`aviso: não gravou no banco (${e.message})\n`));
};

if (veredito.acao === 'pronta') {
  await salvar({ estado: 'pronta', tentativas: 0 });
  await anotar('atividade pronta', true);
  // expedição: limpar é melhor que compactar; o estado já está no arquivo e no banco
  process.stdout.write(JSON.stringify({ systemMessage: `"${atividade.resultado ?? atividade.ficha?.sai}" pronto e gravado. Pode limpar o chat (/clear): o próximo começa do banco, sem arrastar este contexto.` }));
  process.exit(0);
}

// etapa concluída desde a última parada zera as voltas: o teto é contra laço, não contra trabalho longo
const feitas = (atividade.etapas ?? []).filter((e) => e.feito).length;
const tentativas = (atividade.progresso === feitas ? (atividade.tentativas ?? 0) : 0) + 1;
const falhas = veredito.falhas ?? [];
if (tentativas >= pronto.maxTentativas) {
  await salvar({ estado: 'bloqueada', tentativas, falhas: falhas.length ? falhas : [veredito.motivo] }, falhas);
  await anotar('atividade bloqueada', false, { falhas });
  process.stderr.write(`BLOCKED: ${tentativas} voltas sem cumprir o pronto. Diga ao cliente o que falta (feito, não feito e por quê, precisa de você).\n`);
  process.exit(0);
}
await salvar({ tentativas, progresso: feitas });
await anotar(veredito.regra, false, { motivo: veredito.motivo, volta: tentativas, falhas });
bloquear(veredito.regra, `${veredito.motivo} (volta ${tentativas}/${pronto.maxTentativas})${falhas.length ? `\n${falhas.join('\n\n')}` : ''}`, veredito.como);
