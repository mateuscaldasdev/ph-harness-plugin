// O CLAUDE.md do projeto aponta para o banco: preferência, negativação, decisão e conhecimento moram no
// banco, não no arquivo. O bloco fica entre marcas e é refeito sozinho no início do chat (caminhos mudam
// a cada versão do plugin); o resto do CLAUDE.md é do usuário e não é tocado.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ABRE = '<!-- ph-harness:memoria (mantido pelo PH Harness; o que fica entre as marcas é refeito sozinho) -->';
const FECHA = '<!-- /ph-harness:memoria -->';

export const bloco = (scripts = import.meta.dirname) => `${ABRE}
## Memória deste projeto
Preferências, negativações, decisões e conhecimento moram no banco do PH Harness, não neste arquivo.
Os hooks trazem o que vale a cada mensagem, arquivo aberto e atividade.
- Buscar um assunto: node "${join(scripts, 'cerebro.mjs')}" buscar "<assunto>" [--arquivo <caminho>]
- Gravar preferência: node "${join(scripts, 'correcao.mjs')}" preferir '{"regra":"..."}'
- Gravar negativação: node "${join(scripts, 'correcao.mjs')}" negar '{"regra":"...","trava":"..."}'
${FECHA}`;

// devolve o que fez: criado · atualizado · igual
export const apontar = (pasta, scripts) => {
  const arquivo = join(pasta, 'CLAUDE.md');
  const novo = bloco(scripts);
  if (!existsSync(arquivo)) {
    writeFileSync(arquivo, `${novo}\n`);
    return 'criado';
  }
  const atual = readFileSync(arquivo, 'utf8');
  const i = atual.indexOf(ABRE);
  const j = atual.indexOf(FECHA);
  const texto = i >= 0 && j > i ? `${atual.slice(0, i)}${novo}${atual.slice(j + FECHA.length)}` : `${atual.replace(/\s*$/, '')}\n\n${novo}\n`;
  if (texto === atual) return 'igual';
  writeFileSync(arquivo, texto);
  return 'atualizado';
};
