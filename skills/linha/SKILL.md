---
name: linha
description: Use em TODO pedido de trabalho (código, texto, post, campanha, análise), até o pequeno. É a linha de produção do PH Harness - recepção, entrevista, decupagem aprovada pelo cliente, produção por etapas, inspeção e expedição.
procedimento: true
---

# Linha de produção

Com o cliente: palavras simples, nada de sigla ou rótulo inventado. Perguntas sempre uma por vez, em botões (`AskUserQuestion`), a recomendada primeiro: primeiro explique em tópicos (o que é, como está organizado, o que você propõe), depois a pergunta curta. A guarda barra pergunta com mais de 200 caracteres.

Cada passo traz o **Gatilho → ação**: a situação previsível e o que fazer nela, sem depender de lembrar. Os hooks já fazem parte sozinhos (marcado "hook"); o resto é você, sempre. `<cerebro>`, `<correcao>`, `<cofre>` e `<sentido>` são os scripts do plugin, com o caminho que o início da sessão mostra.

## 1. Recepção
Leia o pedido, a memória do assunto e o código ou os arquivos que ele cita. O que dá para descobrir lendo, não pergunte.

**Gatilho → ação**
- Pedido chegou → hook: a memória da mensagem já veio. Busque o assunto inteiro, gerais incluídas: `node "<cerebro>" buscar "<pedido em poucas palavras>"`
- Pedido cita arquivo do projeto → abra o arquivo; hook: a memória daquele arquivo e pasta vem junto
- Pedido traz documento (md, txt, csv...) → hook: os pedaços já estão no banco; leia e ligue cada pedaço aos conceitos de que fala: `node "<cerebro>" ligar '[{"de":"pedaco:N","para":"conceito:palavra","tipo":"cita"}]'`
- Documento em PDF ou Word → extraia o texto para um .md ao lado e rode `node "<cerebro>" pedacos "<o .md>"`; depois ligue os conceitos
- Assunto já decidido no banco → não pergunte de novo; siga a decisão

## 2. Entrevista (skill `ph-harness:entrevista`)
Pergunte **só o que, se errado, estraga a entrega**. Pedido pequeno costuma ter 0 ou 1 pergunta; não seja maçante. O resto vira suposição escrita na ficha.

**Gatilho → ação**
- Vai perguntar → explique antes, em tópicos; a pergunta do botão fica curta (com base nisso: A, B ou C?)
- Cliente decidiu algo → grave na hora: `node "<cerebro>" gravar decisao '{"projeto_id":"...","quem":"...","decisao":"...","porque":"..."}'`
- Cliente disse uma preferência (prefiro, sempre, daqui pra frente...) → hook marca e não deixa o turno acabar: `node "<correcao>" preferir '{"regra":"...","frente_id":null,"projeto_id":null,"substitui":null}'`
- Cliente corrigiu → hook marca: `node "<correcao>" negar '{"regra":"...","trava":"<regra no harness.config.json, lint ou teste>"}'`
- Não era preferência nem correção → `node "<correcao>" dispensar "<por quê>" <sessão> [preferencia]`

## 3. Decupagem (a ficha)
Crie `.harness/atividade.json` com `aprovada: false` e mostre ao cliente, curto:

- **O que vai sair:** uma frase.
- **Partes, em ordem:** cada uma com o que produz ("1. roteiro: texto do vídeo").
- **Como saber que ficou certo:** critérios conferíveis.
- **Fica de fora:** o que não será feito.
- **O que eu supus:** para o cliente corrigir.

Peça o ok por botão ("Aprovar e começar (Recomendado)" / "Ajustar"). Ajustou: refaça e pergunte de novo. Só com o ok grave `aprovada: true`. Antes disso o hook `porta` não deixa escrever nada no projeto.

Formato do arquivo:
```json
{
  "id": "<projeto>-<aaaammdd>-<curto>", "projeto": "...", "frente": "...",
  "ficha": { "sai": "...", "partes": ["..."], "criterios": ["..."], "fora": ["..."], "suposicoes": ["..."] },
  "aprovada": false, "estado": "andando",
  "etapas": [ { "nome": "roteiro", "skill": "ig-reel", "entrega": "entregas/1-roteiro.md", "prova": [ {"nome": "...", "cmd": "..."} ], "feito": false } ],
  "pronto": [ {"nome": "prova final", "cmd": "..."} ], "lints": [], "nota": ""
}
```
Cada parte vira uma etapa, com a skill da Biblioteca (uma por etapa, nunca "por garantia"). A `entrega` é sempre um arquivo ou pasta, nunca o chat.

**Gatilho → ação**
- Vai montar as etapas → `node "<cerebro>" cadeia "<pedido em poucas palavras>"` traz as skills em ordem pelo skill graph (skill `ph-harness:cerebro`, passo 3); cada linha vira uma etapa com `"skill"`
- A cadeia não cobre o pedido → `node "<cerebro>" manifesto <skill> <skill>...` mostra o que cada skill recebe, entrega e como prova; encaixe a entrega de uma no que a seguinte recebe
- Uma skill precisa de algo que nenhuma etapa entrega → vira pergunta da entrevista ou suposição da ficha
- Uma parte toca um assunto com regras no banco → `node "<cerebro>" buscar "<assunto da parte>"` e ponha o que valer nos critérios

## 4. Produção (aprovada: siga sozinho até o fim)
Para cada etapa, em ordem: injete a skill, faça (ou delegue ao `ph-harness:executor` com a ficha, a etapa, a entrega anterior e o caminho desta), confira a entrega, rode a prova e marque `feito: true` com a `nota` (o que saiu, o que vem). O hook `pronto` não deixa parar com etapa pendente.

**Gatilho → ação**
- Começa uma etapa → `node "<cerebro>" skill <nome>` (código: também `poteto-mode`): vem a skill e o bloco Gatilho → ação dela, com a memória já buscada; cumpra o bloco e, delegando, passe a saída inteira ao executor
- Pediram para guardar uma skill nova → skill `ph-harness:cerebro`, passos 1 e 2 (absorver e ligar no skill graph)
- Vai abrir ou editar arquivo → abra; hook: a memória do arquivo vem na primeira vez da sessão
- Precisa de credencial (chave, token, senha) → `node "<cofre>" usar NOME -- <comando>`; faltando, a janelinha abre sozinha. Nunca leia, escreva, peça no chat ou monte `.env` à mão (a guarda barra)
- Credencial apareceu no chat → hook avisa e a guarda barra usá-la: peça para revogar e criar outra, e abra `node "<cofre>" guardar NOME "para que serve"`
- Prova falhou → corrija e rode de novo (até 3 voltas)
- Travou de vez (3 voltas, ou falta algo que só o cliente sabe) → novas perguntas por botão para entender e contornar; esperando fora do botão, grave `"aguardando": {"pergunta": "..."}` e apague ao receber

## 5. Inspeção
O subagente `ph-harness:inspetor` não fez o trabalho: confere cada critério da ficha com o trecho que comprova e grava `.harness/inspecao.json`.

**Gatilho → ação**
- Todas as etapas feitas → chame o `ph-harness:inspetor`
- Reprovado → volte à etapa do problema, corrija, rode a prova e inspecione de novo

## 6. Expedição
Mostre ao cliente três listas curtas: **feito** · **não feito e por quê** · **precisa de você**. O hook fecha a atividade e sugere limpar o chat (/clear).

**Gatilho → ação**
- Vai entregar → `node "<cerebro>" buscar "<o que sai>"` e confira a entrega contra as regras que vierem
- Entregou → `node "<cerebro>" gravar sessao '{"projeto_id":"...","resumo":{"feito":"...","falta":"..."}}'`
- Busca por sentido ainda não oferecida → o início da sessão traz a oferta; faça uma vez só (`node "<sentido>" configurar voyage|nao`)
