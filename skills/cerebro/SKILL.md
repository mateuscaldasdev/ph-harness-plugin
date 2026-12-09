---
name: cerebro
description: Use ao absorver uma skill na Biblioteca, ao montar as etapas de uma ficha (que skills, em que ordem) e ao injetar a skill de uma etapa. É o skill graph do PH Harness - cada skill faz uma coisa, as skills se ligam (uma alimenta a outra, parecidas, juntas) e cada uma chega na etapa com o bloco Gatilho → ação do nosso jeito de trabalhar.
procedimento: true
---

# Cérebro: o skill graph

Tudo é skill, e cada skill responde por uma coisa só. As skills de terceiros ficam como estão: são o conteúdo técnico. O que é nosso fica por cima:
- **ligações** no banco entre as skills: `alimenta` (o que A entrega é o que B recebe), `semelhante` (fazem a mesma coisa: uma é alternativa da outra), `junto-com` (valem na mesma etapa) e `sozinha` (avaliada, sem par, com motivo);
- **plugue**: o bloco Gatilho → ação que a harness junta à skill na etapa (busca no banco já feita, cofre, gravar decisão e preferência, de quem recebe e para quem entrega, prova).

A harness faz a parte fixa: acha as candidatas, monta a cadeia e o bloco, liga a entrega e não deixa o turno acabar com skill fora do grafo. Você decide as ligações. `<cerebro>` é o script do plugin, com o caminho que o início da sessão mostra.

## 1. Absorver
Skill nova entra na Biblioteca com o manifesto (o que recebe, o que entrega, como prova). Sem manifesto não dá para ligar.

**Gatilho → ação**
- Pediram para guardar uma skill (pasta com SKILL.md) → `node "<cerebro>" absorver <pasta> --frente <frente>`; a saída já traz as candidatas a ligação
- A skill não tem manifesto.json → escreva o manifesto antes (recebe, entrega, prova) e absorva de novo: é ele que diz onde ela encaixa
- A skill pede chave (CLOUDFLARE_API_TOKEN, X_API_KEY...) → nada a fazer agora: o plugue manda pelo cofre na hora do uso; nunca copie valor para a skill
- A skill precisa de um gatilho que o padrão não cobre (ex.: buscar o tom do perfil antes do roteiro) → escreva `plugue.md` na pasta (bloco **Gatilho → ação**) ou, para skill já guardada, `node "<cerebro>" plugue <nome> <arquivo.md>`

## 2. Avaliar e ligar
Para cada skill pendente, leia a descrição e o manifesto dela e das candidatas. A harness só sugere; quem decide é você.

**Gatilho → ação**
- Saída do absorver, ou hook "skill-sem-ligacao", ou início da sessão com skills sem ligação → `node "<cerebro>" plugar --pendentes`
- Candidata `alimenta` A → B e a entrega de A serve mesmo de entrada de B → grave `{"de":"skill:A","para":"skill:B","tipo":"alimenta","peso":<0 a 1, quão direto é o encaixe>}`
- Candidata `semelhante` e as duas fazem a mesma coisa (mesma entrega) → grave `semelhante` uma vez (vale nos dois sentidos); na cadeia uma é alternativa da outra
- Uma é jeito de trabalhar que vale junto com outra (ex.: poteto-mode com skill de código, texto-humano com quem escreve) → grave `junto-com`
- Candidata que só divide palavras (ex.: duas skills de Instagram que fazem coisas diferentes) → não ligue
- Há skill da mesma frente que a harness não sugeriu e que encaixa → ligue também: a candidata é ponto de partida, não limite
- Gravar → `node "<cerebro>" ligar '[{"de":"skill:A","para":"skill:B","tipo":"alimenta","peso":0.8}]'` (a skill sai da lista de pendentes)
- Nenhuma ligação faz sentido → `node "<cerebro>" plugar <nome> --sozinha "<por quê>"`
- Ligou algo errado → grave a certa; a errada sai pelo peso 0 (`"peso":0`), porque a API não apaga

## 3. Montar a cadeia (decupagem)
O pedido vira uma sequência de skills, cada uma responsável por uma coisa. A cadeia é a espinha das etapas da ficha.

**Gatilho → ação**
- Vai montar as etapas da ficha → `node "<cerebro>" cadeia "<pedido em poucas palavras>"` (ou `cadeia <frente>` / `cadeia <skill>`)
- A cadeia trouxe uma etapa que o pedido não pede (ex.: o cliente já tem o roteiro) → tire da ficha e diga em "fica de fora"; a entrada dela vira o que o cliente traz
- Etapa com "ou: X" → escolha uma só (a do manifesto mais perto do pedido) e diga a escolha nas suposições
- Etapa com "junto: X" → a mesma etapa injeta as duas skills
- Nenhuma cadeia casa com o pedido → monte as etapas pelo `cerebro manifesto`; se faltar skill para uma parte, diga ao cliente (vira pergunta ou "fica de fora")
- Cada etapa → `"skill": "<nome>"` no atividade.json, entrega num arquivo; a entrega de uma é a entrada da próxima

## 4. Plugar na etapa (produção)
A skill chega inteira e, depois dela, o bloco "Como trabalhar com esta skill no PH Harness".

**Gatilho → ação**
- Começa a etapa → `node "<cerebro>" skill <nome>`: traz a skill, a memória do assunto já buscada, o que já foi feito com ela e os gatilhos
- Delegou ao `ph-harness:executor` → passe a saída inteira do `cerebro skill` (skill + bloco); ele cumpre o bloco
- O bloco diz "precisa de NOME" → `cofre usar NOME -- <comando>`; nunca leia o valor
- O bloco diz "vale junto com X" → injete X também na mesma etapa
- O bloco diz que a próxima é Y → grave a entrega no formato que Y recebe

## 5. Entregar e ligar
A entrega de cada etapa fica no grafo: o arquivo liga à skill (`feito-com`) e à atividade (`entrega-de`). A busca acha depois o que já foi feito com cada skill.

**Gatilho → ação**
- Etapa provada → marque `feito: true` com a nota; hook `pronto`: a harness liga a entrega à skill e à atividade
- Vai começar algo que uma skill já fez antes → `node "<cerebro>" buscar "<skill> <assunto>"` traz "Já feito com <skill>": abra a entrega anterior como referência
- Durante o trabalho apareceu um encaixe novo entre skills (a saída de uma serviu de entrada para outra) → grave a ligação na hora (passo 2)
