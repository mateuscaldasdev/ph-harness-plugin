// PreToolUse: barra o que não tem volta antes de executar.
import { bloquear, casa, config, entrada } from './lib.mjs';
import { registrar } from '../scripts/evento.mjs';

const { tool_name: ferramenta, tool_input: args = {}, session_id: sessao = null } = entrada();
const barrar = async (regra, motivo, como) => {
  await registrar({ tipo: 'trava', nome: regra, passou: false, sessao, detalhe: { ferramenta, motivo } });
  bloquear(regra, motivo, como);
};
const { guarda } = config();

const alvo = [args.command, args.file_path, args.path, args.pattern].filter(Boolean).join(' ');

if (casa(guarda.segredos, alvo) && !casa(guarda.segredosPermitidos, alvo)) {
  await barrar('segredo', `${ferramenta} tocaria um arquivo de segredo.`, 'use o segredo pelo ambiente; nunca leia nem escreva o arquivo.');
}

if (ferramenta === 'Bash' || ferramenta === 'PowerShell') {
  const regra = guarda.bash.find((r) => casa(r.padrao, args.command ?? ''));
  if (regra) await barrar(regra.regra, regra.motivo, 'peça o ok do usuário no chat; ele executa ou libera.');
}
