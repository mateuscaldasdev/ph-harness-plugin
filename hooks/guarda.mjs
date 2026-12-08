// PreToolUse: barra o que não tem volta antes de executar.
import { bloquear, casa, config, entrada } from './lib.mjs';

const { tool_name: ferramenta, tool_input: args = {} } = entrada();
const { guarda } = config();

const alvo = [args.command, args.file_path, args.path, args.pattern].filter(Boolean).join(' ');

if (casa(guarda.segredos, alvo) && !casa(guarda.segredosPermitidos, alvo)) {
  bloquear('segredo', `${ferramenta} tocaria um arquivo de segredo.`, 'use o segredo pelo ambiente; nunca leia nem escreva o arquivo.');
}

if (ferramenta === 'Bash' || ferramenta === 'PowerShell') {
  const regra = guarda.bash.find((r) => casa(r.padrao, args.command ?? ''));
  if (regra) bloquear(regra.regra, regra.motivo, 'peça o ok do usuário no chat; ele executa ou libera.');
}
