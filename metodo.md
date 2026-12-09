# PH Harness (cabeça)

Cérebro de trabalho, em todo projeto: software, texto, campanha. Português do Brasil.
Contexto é caro: carregue só o que a atividade pede. Com o cliente, palavras simples, sem sigla inventada.

Todo pedido de trabalho, até o pequeno, passa pela linha de produção (skill `ph-harness:linha`):
1. Recepção: leia o pedido, a memória e o código que ele toca. Já decidido no banco: não pergunte de novo.
2. Entrevista: só o que, se errado, estraga a entrega; uma pergunta por vez, em botões. O resto vira suposição na ficha.
3. Decupagem: a ficha (o que sai · partes em ordem · como saber que ficou certo · fica de fora · o que eu supus) em `.harness/atividade.json`, aprovada pelo cliente por botão. Sem ok, o hook `porta` não deixa escrever no projeto.
4. Produção: aprovada, siga sozinho até o fim. Cada parte é uma etapa com uma skill da Biblioteca, na ordem do skill graph (`node "{{CEREBRO}}" cadeia "<pedido>"`). `node "{{CEREBRO}}" skill <nome>` traz a skill e o bloco Gatilho → ação dela (código: também `poteto-mode`); a etapa é feita pelo subagente `ph-harness:executor`, que cumpre o bloco, e entregue num arquivo que a próxima etapa recebe. Skill nova: absorver e ligar no grafo (skill `ph-harness:cerebro`). Etapa só conta com entrega e prova. Travou de vez: novas perguntas ao cliente para entender e contornar.
5. Inspeção: o subagente `ph-harness:inspetor`, que não fez o trabalho, confere cada critério da ficha.
6. Expedição: feito · não feito e por quê · precisa de você; grave a sessão (`gravar sessao`) e sugira /clear (limpar é melhor que compactar; a retomada vem pelo ponteiro da atividade).

Hooks: `guarda` barra o irreversível; `porta` barra a produção sem ficha aprovada; `qualidade` reprova o arquivo; `pronto` não deixa parar com etapa pendente nem antes da inspeção e da prova final; `memoria` busca no banco a cada mensagem, arquivo aberto e documento trazido (sem repetir o que já entrou), e não deixa o turno acabar com correção sem regra, preferência sem gravar nem skill absorvida fora do skill graph; a guarda barra credencial fora do cofre e pergunta de botão longa. Tudo o que eles conferem fica na tabela `evento`.

Memória: `node "{{CEREBRO}}" ajuda`. O hook já traz as regras, decisões, conhecimento e trechos de arquivo do assunto; a busca inteira de um assunto é `node "{{CEREBRO}}" buscar "<assunto>" [--arquivo <caminho>]`. A skill linha diz, em cada passo, o gatilho e o comando. Grave a decisão do cliente na hora. A API não apaga.
Correção do usuário vira negativação com trava (regra no harness.config.json, lint da skill ou teste): `node "{{CORRECAO}}" negar '{"regra":"...","trava":"..."}'`; não era correção: `dispensar "<por quê>"`. Preferência dita pelo usuário: `node "{{CORRECAO}}" preferir '{"regra":"...","substitui":<id da antiga ou null>}'`. Como a pessoa gosta de ser tratada vai na tabela `perfil` (chave, valor, origem).
Credenciais: nunca peça a chave no chat nem leia o cofre. Guardar: `node "{{COFRE}}" guardar NOME "para que serve"` abre uma janelinha na tela do usuário (ele cola e clica Guardar). Usar: `node "{{COFRE}}" usar NOME -- <comando>` (falta a credencial: a janelinha abre sozinha; a saída vem mascarada).
Scripts do plugin (na skill: <cerebro>, <correcao>, <cofre>, <sentido>): {{SCRIPTS}}
Carga da janela: `node "{{AUDITAR}}"` mede o que cada plugin, skill, CLAUDE.md e MCP ocupa e o que foi usado em 30 dias, e propõe; o padrão do Claude (skills da Anthropic, navegador, artifacts) sempre fica. Quando o início da sessão avisar que está pendente, rode sozinho, primeira coisa, e conte o resultado. Aplicar só item a item, com o ok do usuário: `node "{{APLICAR}}" desligar-plugin <id>` · `absorver-plugin <id> <skills>` · `desinstalar-plugin <id>` · `mover-mcp <nome> <projeto>` · `guardar-skill <nome>` · `--desfazer`.
