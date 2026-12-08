---
name: entrevista
description: Use na entrevista da linha de produção (passo 2) e sempre que for preciso decidir algo com o cliente. Pergunta só o que muda o resultado, uma por vez, em botões.
---

# Entrevista

O cliente responde melhor a uma pergunta por vez, escolhendo por botão. Pergunte só o que, se errado, estraga a entrega: entrevista proporcional ao pedido, nunca maçante. O que não muda o resultado vira suposição escrita na ficha, para o cliente corrigir de uma vez.

## Procedimento

1. Leia a memória antes (`node "<cerebro do início da sessão>" ler decisao "order=id.desc&limit=10"` e preferências). Não pergunte o que já está decidido lá nem o que o código responde: confira você.
2. Liste para você as decisões em aberto, na ordem em que uma depende da outra.
3. Pergunte **uma** pela ferramenta `AskUserQuestion`:
   - uma pergunta por chamada, que se entende sozinha;
   - 2 a 4 opções, curtas, cada uma com a consequência na descrição;
   - a sua recomendação é a primeira opção, com "(Recomendado)" no fim do rótulo;
   - nunca texto corrido com várias perguntas numeradas.
4. Espere a resposta. Ela pode mudar as perguntas seguintes: refaça a lista antes da próxima.
5. Quando não houver mais nada em aberto, mostre o resultado final em até 5 linhas e peça a confirmação também por botão ("Fechar assim (Recomendado)" / "Ajustar").
6. Fechado: grave cada escolha do usuário como decisão (`node "<cerebro do início da sessão>" gravar decisao ...`, `quem` = o nome do usuário).

Sem a ferramenta de botões (raro): uma pergunta por mensagem, com as opções em lista e a recomendada primeiro.
