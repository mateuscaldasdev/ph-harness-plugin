// Skill procedural: cada passo (## N. Título) traz o bloco **Gatilho → ação**, com linhas
// "- <situação> → <ação ou comando>". Sem isso a skill depende de a IA lembrar; com isso, a situação
// previsível tem ação definida. Vale para a skill que declara "procedimento: true" no cabeçalho.
export const ehProcedural = (texto) => /^---\r?\n[\s\S]*?^procedimento:\s*true\s*$[\s\S]*?^---/m.test(String(texto));

export const conferirProcedimento = (texto) => {
  const passos = String(texto)
    .split(/^## /m)
    .slice(1)
    .filter((p) => /^\d+\./.test(p));
  if (!passos.length) return ['[procedimento] a skill não tem passos numerados (## 1. ...)'];
  return passos.flatMap((p) => {
    const nome = p.split('\n')[0].trim();
    const bloco = p.split(/\*\*Gatilho → ação\*\*/)[1];
    const linhas = bloco?.match(/^\s*-\s+[^\n]*\S\s+→\s+\S[^\n]*$/gm) ?? [];
    return linhas.length ? [] : [`[procedimento] passo "${nome}" sem o bloco **Gatilho → ação** com "- situação → ação"`];
  });
};
