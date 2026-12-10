# Memória, cofre e manutenção (referência da skill cérebro)

`<cerebro>`, `<correcao>`, `<cofre>`, `<sentido>`, `<auditar>`, `<aplicar>` e `<revisao>` são os scripts do plugin (`cerebro.mjs`, `correcao.mjs`...), na pasta que a largada mostra. A API não apaga: o errado se corrige gravando o certo.

## Ler

- O que vale sempre (perfil, preferências gerais, última sessão, planos começados, onde ler decisões): `node "<cerebro>" memoria`.
- O assunto inteiro, gerais incluídas: `node "<cerebro>" buscar "<assunto>" [--arquivo <caminho>]`. O hook já traz, a cada mensagem e arquivo aberto, o que bate com o assunto (sem repetir o que já entrou).
- Decisões: `node "<cerebro>" ler decisao "projeto_id=eq.<projeto>&order=id.desc&limit=10"`. Uma só: `ler decisao "id=eq.N"`.
- Conhecimento: `node "<cerebro>" ler conhecimento "select=id,nome,resumo&projeto_id=eq.<projeto>"`.
- Planos começados: `node "<cerebro>" ler plano "projeto_id=eq.<projeto>&estado=in.(andando,parado)"`.
- Todos os comandos: `node "<cerebro>" ajuda`.

## Gravar

- Decisão do cliente, na hora: `node "<cerebro>" gravar decisao '{"projeto_id":"...","quem":"...","decisao":"...","porque":"..."}'`.
- Preferência dita pelo usuário: `node "<correcao>" preferir '{"regra":"...","frente_id":null,"projeto_id":null,"substitui":<id da antiga ou null>}'`.
- Correção do usuário vira negativação com trava (regra no harness.config.json, lint da skill ou teste): `node "<correcao>" negar '{"regra":"...","trava":"..."}'`; não era correção: `node "<correcao>" dispensar "<por quê>"`.
- Como a pessoa gosta de ser tratada: tabela `perfil` (chave, valor, origem).
- Antes de limpar o chat: a passagem (o hook mostra o comando). Ela aponta, não copia: o que foi ao banco fica pelo número; diga o commit e os arquivos.

## Cofre

Nunca peça a chave no chat nem leia o cofre. Guardar: `node "<cofre>" guardar NOME "para que serve"` abre uma janelinha na tela do usuário (ele cola e clica Guardar). Usar: `node "<cofre>" usar NOME -- <comando>` (faltando, a janelinha abre sozinha; a saída vem mascarada). O que está guardado: `node "<cofre>" listar`.

## Auditoria

`node "<auditar>"` mede o que cada plugin, skill, CLAUDE.md e MCP ocupa e o que foi usado em 30 dias, e propõe; o padrão do Claude (skills da Anthropic, navegador, artifacts) sempre fica. Quando a largada avisar que está pendente, rode sozinho, primeira coisa, e conte em poucas linhas: já está otimizado, ou o que achou e quanto libera. Aplicar só item a item, com o ok do usuário: `node "<aplicar>" desligar-plugin <id>` · `absorver-plugin <id> <skills>` · `desinstalar-plugin <id>` · `mover-mcp <nome> <projeto>` · `guardar-skill <nome>` · `--desfazer`.

## Revisão

A largada traz, uma vez por semana, as chaves que podem ter vencido. O texto de cada uma: `node "<revisao>" listar <projeto>`. Pergunte ao usuário por botão, um item por vez: vale (`node "<revisao>" vale <chave>`), arquiva (`node "<revisao>" arquivar <chave>`: sai da busca, nunca apaga) ou atualiza (grave a regra nova com `preferir` e `"substitui"`, ou `cerebro atualizar`, e depois vale).

## Busca por sentido

Oferta única (a largada avisa quando): uma vez só, num momento calmo, de um jeito leve. Explique antes, em tópicos curtos: hoje eu acho as suas regras pelas palavras e pelas ligações; ligando o sentido, acho também quando você fala de outro jeito (ex.: "destaque do item selecionado" acha "pílula laranja no menu"). Usa a Voyage: grátis até 200 milhões de tokens, precisa de conta e de uma chave (2 minutos; eu abro a página e a janelinha do cofre). Depois pergunte curto, em botão: Ligar · Agora não.
- Ligar: abra https://dashboard.voyageai.com/organization/api-keys no navegador; a pessoa entra e cria a chave; rode `node "<cofre>" guardar VOYAGE_API_KEY "Voyage: busca por sentido"`; rode `node "<sentido>" configurar voyage`; mostre o antes e depois com `node "<sentido>" comparar "<uma mensagem real dela>"`.
- Agora não: `node "<sentido>" configurar nao` (dá para ligar depois).

## Biblioteca

Injete só a skill da atividade: `node "<cerebro>" skill <nome>`. Lista: `node "<cerebro>" catalogo` (ou `catalogo <frente>`).

## O que os hooks já fazem

`guarda` barra o irreversível, credencial fora do cofre e pergunta de botão longa; `porta` barra a produção sem ficha aprovada; `qualidade` reprova o arquivo; `pronto` não deixa parar com etapa pendente nem antes da inspeção e da prova final; `memoria` busca no banco a cada mensagem, arquivo aberto e documento trazido, e não deixa o turno acabar com correção sem regra, preferência sem gravar nem skill absorvida fora do skill graph. Tudo o que eles conferem fica na tabela `evento`.
