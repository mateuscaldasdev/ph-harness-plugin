---
name: cerebro
description: Use em TODO pedido de trabalho (código, texto, post, campanha, análise), até o pequeno, antes de agir. Porta única do PH Harness - diz o passo da linha de produção (recepção, entrevista, ficha, produção, inspeção, expedição) e qual referência abrir para memória, preferências, cofre, auditoria e skill graph.
procedimento: true
---

# Cérebro: a porta de todo pedido

Siga o passo da situação e abra só a referência que ele aponta, nesta pasta: `linha.md` (os seis passos em detalhe), `entrevista.md` (perguntar ao cliente), `grafo.md` (skills, cadeia, etapas), `memoria.md` (ler e gravar memória, cofre, auditoria, revisão, busca por sentido). `<cerebro>`, `<correcao>`, `<cofre>` são os scripts do plugin, na pasta que a largada mostra. Com o cliente: palavras simples, uma pergunta por vez, em botões.

## 1. Onde estou

**Gatilho → ação**
- A largada mostrou atividade aberta → abra `.harness/atividade.json` e siga do passo 4 na etapa indicada, sem refazer o feito
- A largada trouxe passagem → abra o que ela aponta (arquivo, commit, `node "<cerebro>" ler decisao "id=eq.N"`) só quando o próximo passo pedir
- Pedido novo de trabalho → passo 2
- Conversa sem trabalho (pergunta, opinião) → responda direto, sem ficha

## 2. Recepção e entrevista

**Gatilho → ação**
- Pedido chegou → `node "<cerebro>" buscar "<pedido em poucas palavras>"` e leia o que ele cita; detalhe em `linha.md`, passo 1
- Precisa das preferências gerais, do perfil, da última sessão ou dos planos começados → `node "<cerebro>" memoria`
- Falta algo que, se errado, estraga a entrega → `entrevista.md`; o resto vira suposição na ficha
- Cliente decidiu, preferiu ou corrigiu → grave na hora (`memoria.md`, "Gravar")

## 3. Ficha

**Gatilho → ação**
- Pedido entendido → `linha.md`, passo 3: ficha em `.harness/atividade.json` e ok do cliente por botão (sem ok o hook `porta` não deixa escrever)
- Vai montar as etapas → `node "<cerebro>" cadeia "<pedido>"`; detalhe em `grafo.md`, passo 3

## 4. Produção, inspeção e expedição

**Gatilho → ação**
- Começa uma etapa → `node "<cerebro>" skill <nome>` (código: também `poteto-mode`); delegando, passe a saída inteira ao `ph-harness:executor`; detalhe em `linha.md`, passo 4
- Precisa de credencial → `node "<cofre>" usar NOME -- <comando>` (`memoria.md`, "Cofre"); nunca leia nem peça o valor
- Todas as etapas feitas → `ph-harness:inspetor`, depois a expedição (`linha.md`, passos 5 e 6)

## 5. Avisos da largada e manutenção

**Gatilho → ação**
- Auditoria pendente → `memoria.md`, "Auditoria"
- Revisão semanal da memória → `memoria.md`, "Revisão"
- Oferta da busca por sentido → `memoria.md`, "Busca por sentido"
- Skills sem ligação no skill graph, ou pediram para guardar uma skill → `grafo.md`, passos 1 e 2
- Escolher skill da Biblioteca → `node "<cerebro>" catalogo [frente]`
