---
name: linha
description: Use em TODO pedido de trabalho (código, texto, post, campanha, análise), até o pequeno. É a linha de produção do PH Harness - recepção, entrevista, decupagem aprovada pelo cliente, produção por etapas, inspeção e expedição.
---

# Linha de produção

Com o cliente: palavras simples, nada de sigla ou rótulo inventado. Perguntas sempre uma por vez, em botões (`AskUserQuestion`), a recomendada primeiro.

## 1. Recepção
Leia o pedido, a memória do projeto (decisões e conhecimento, só o que o pedido toca) e o código ou os arquivos que ele cita. O que dá para descobrir lendo, não pergunte.

## 2. Entrevista (skill `ph-harness:entrevista`)
Pergunte **só o que, se errado, estraga a entrega**. Pedido pequeno costuma ter 0 ou 1 pergunta; não seja maçante. O resto vira suposição escrita na ficha.

## 3. Decupagem (a ficha)
Crie `.harness/atividade.json` com `aprovada: false` e mostre ao cliente, curto:

- **O que vai sair:** uma frase.
- **Partes, em ordem:** cada uma com o que produz ("1. roteiro → texto do vídeo").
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
Cada parte vira uma etapa. A skill de cada etapa sai da Biblioteca (uma por etapa, nunca "por garantia"). Para montar a cadeia, rode `node "<cerebro>" manifesto <skill> <skill>...`: mostra o que cada skill **recebe**, **entrega** e como **prova**. Encaixe as etapas de modo que a entrega de uma cubra o que a seguinte recebe; o que nenhuma etapa entrega e a skill precisa vira pergunta da entrevista ou suposição da ficha. A `entrega` é sempre um arquivo ou pasta, nunca o chat. Ao injetar a skill (passo 4), a prova dela entra sozinha na etapa, com o caminho e o formato da entrega; não escreva a prova à mão se a skill tem manifesto.

## 4. Produção (aprovada: siga sozinho até o fim)
Para cada etapa, em ordem:
1. Injete a skill dela: `node "<cerebro do início da sessão>" skill <nome>` (código: também `poteto-mode`).
2. Delegue ao subagente `ph-harness:executor` passando só: a ficha, o nome da etapa, a entrega da etapa anterior e o caminho da entrega desta.
3. Confira você que a entrega existe e rode a `prova` da etapa. Falhou: devolva ao executor com o motivo (até 3 voltas).
4. Passou: marque `feito: true` e reescreva a `nota` (o que saiu, o que vem). 

O hook `pronto` não deixa parar com etapa pendente. **Travou de vez** (3 voltas sem passar, ou falta algo que só o cliente sabe): faça novas perguntas ao cliente, por botão, para entender e contornar; depois siga. Se precisar esperar a resposta fora do botão, grave `"aguardando": {"pergunta": "..."}` e apague quando ele responder.

## 5. Inspeção
Chame o subagente `ph-harness:inspetor`. Ele não fez o trabalho: confere cada critério da ficha com o trecho que comprova e grava `.harness/inspecao.json`. Reprovado: volte à etapa do problema, corrija e inspecione de novo.

## 6. Expedição
Mostre ao cliente três listas curtas: **feito** · **não feito e por quê** · **precisa de você**. Grave o resumo da sessão no banco (`gravar sessao`). O hook fecha a atividade e sugere limpar o chat (/clear).
