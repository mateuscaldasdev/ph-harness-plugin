# PH Harness

Plugin do Claude Code que conduz qualquer atividade pela rota invertida: primeiro o resultado
final, depois os comandos que provam que ficou pronto, e hooks que não deixam parar antes da prova.
Guarda decisões, preferências, lições e sessões num banco **seu**, no seu PC, para a próxima sessão
começar sabendo o que já foi decidido.

## Instalar

Precisa do Claude Code e do Node 22.13 ou mais novo (https://nodejs.org). Três passos:

1. No Claude Code, cole:
   ```
   /plugin marketplace add mateuscaldasdev/ph-harness-plugin
   /plugin install ph-harness@ph-harness
   ```
   Se perguntar onde instalar, escolha **para você** (user): vale em todas as pastas, uma instalação só.
2. Abra um chat novo.
3. Um clique para o plugin se manter sempre atualizado sozinho, e peça o que precisa ("faz um reel
   sobre…"). Se faltar algo para entregar certo, ele pergunta antes de fazer.

Não há
banco para instalar nem Python: a memória é um arquivo no seu PC (`~/.ph-harness/cerebro.db`), criado
na primeira sessão, e cada pasta de trabalho vira um projeto sozinha. Já vêm as skills `reel-roteiro`,
`legenda` e `texto-humano`, com as conferências em Node.

Ou, para um projeto só, no `.claude/settings.json` dele:

```json
{
  "extraKnownMarketplaces": { "ph-harness": { "source": { "source": "github", "repo": "mateuscaldasdev/ph-harness-plugin" } } },
  "enabledPlugins": { "ph-harness@ph-harness": true }
}
```

## Banco num servidor seu (opcional)

O plugin nunca usa banco de ninguém. Por padrão, o banco é o arquivo no seu PC. Para usar o mesmo
banco em várias máquinas, na equipe ou em sessões na nuvem, suba o seu num servidor (Postgres + API
HTTP, com Docker):

```
node instalar-banco.mjs --servidor --url https://harness.seudominio.com
```

Ponha HTTPS na frente da porta 3010 (proxy do seu painel). O arquivo para levar ao PC fica em
`~/.ph-harness/banco/env-do-pc`. Na sessão na nuvem, defina `HARNESS_API_URL` no ambiente e passe o
token como cabeçalho `Authorization: Bearer ...` pelo recurso de segredo do ambiente, nunca no repositório.
Com `HARNESS_API_URL` definida (no ambiente ou em `~/.ph-harness/env`), o cérebro usa o servidor;
sem ela, o arquivo do PC.

## Ligar um repositório a um projeto

A pasta aberta vira projeto sozinha, com o nome do repositório (remoto `origin`) ou da pasta. Para
escolher outro nome:

```
node <plugin>/scripts/cerebro.mjs projeto meu-projeto nome-do-repositorio "Meu projeto"
```

O nome do repositório é o do remoto `origin`. Daí em diante, toda sessão aberta nele (ou numa pasta
que contenha ele) começa com as decisões, a última sessão e o índice do que se sabe do projeto.

## Linha de produção

Todo pedido de trabalho, até o pequeno, entra pela skill `cerebro` (a porta única; o início da sessão manda invocá-la) e passa pela mesma linha (detalhe em `skills/cerebro/linha.md`):

```
1. RECEPÇÃO    lê o pedido, a memória e o código que ele toca
2. ENTREVISTA  só o que muda o resultado, uma pergunta por vez, em botões
3. DECUPAGEM   a ficha: o que sai · partes em ordem · como saber que ficou certo ·
               fica de fora · o que foi suposto  → o cliente aprova
4. PRODUÇÃO    uma etapa por parte, cada uma com a sua skill, feita pelo executor;
               a entrega de uma etapa (arquivo) é o que a próxima recebe
5. INSPEÇÃO    o inspetor, que não fez o trabalho, confere cada critério
6. EXPEDIÇÃO   feito · não feito e por quê · precisa de você → /clear
```

Aprovada a ficha, o trabalho segue sozinho até o fim; se travar, novas perguntas ao cliente para contornar. Os hooks fazem valer:

| Hook | Garante |
|---|---|
| `porta` | sem ficha aprovada, nada é escrito no projeto (a pasta `.harness` e o que está fora do projeto ficam livres) |
| `pronto` | com a ficha aprovada, não para com etapa pendente; etapa só conta com entrega e prova; no fim exige a inspeção, a prova final e os lints |
| `guarda`, `qualidade` | o irreversível e a qualidade do arquivo, como antes |

Desligar a linha num projeto: `harness.config.json` do projeto com `{"linha": {"ativa": false}}`.

## Biblioteca de skills (contexto enxuto)

Skill instalada no Claude Code ocupa a janela de todo chat. Na biblioteca, ela fica guardada no
seu banco e entra só quando a atividade pede. O início da sessão mostra apenas o catálogo (uma
linha por skill; com mais de 20, um resumo por frente).

```
node <plugin>/scripts/cerebro.mjs absorver <pasta-com-SKILL.md> --frente postagem
node <plugin>/scripts/cerebro.mjs catalogo [frente]
node <plugin>/scripts/cerebro.mjs skill <nome>
```

`skill` recria a pasta da skill (com scripts e referências) em `.harness/skills/<nome>` e junta o
pronto e os lints dela em `.harness/atividade.json`. Lints valem para a entrega, não só para código:
`{regra, padrao, min, max, maxCaracteres, motivo}`, conferidos nos arquivos de `entregas/` a cada
edição e antes de a atividade fechar.

### Manifesto: o que a skill recebe, entrega e como prova

Cada skill pode ter um `manifesto.json` ao lado do `SKILL.md` (o `absorver` lê junto):

```json
{
  "recebe": ["ideia crua", "voz do cliente, se houver"],
  "entrega": { "o_que": "roteiro do reel", "formato": "md", "arquivo": "roteiro-reel.md", "secoes": ["Ganchos", "Roteiro"] },
  "prova": [ { "nome": "seções", "cmd": "node \"{{CONFERIR}}\" \"{{ENTREGA}}\" --secoes \"Ganchos,Roteiro\"" } ],
  "lints": []
}
```

Na linha de produção, `skill <nome>` põe a prova na etapa que usa a skill: `{{ENTREGA}}` vira o
arquivo da etapa e `{{CONFERIR}}` o conferidor do plugin (`scripts/conferir.mjs`: seções, tamanho,
padrões que precisam ou não podem aparecer, máximo de ocorrências, arquivos numa pasta) e `{{PLUGIN}}`
a pasta dos scripts do plugin (ex.: `humano.mjs`, que aponta texto com cara de máquina). Prova com
`"requer": "python3"` só vale onde o programa roda; nas outras máquinas ela é pulada e avisada.

As skills que vêm com o plugin ficam em `plugin/biblioteca/<nome>/` (SKILL.md, manifesto e
conferências) e entram no banco na primeira sessão; quando o plugin atualiza, elas também. Uma skill
sua com o mesmo nome nunca é sobrescrita.

```
node <plugin>/scripts/cerebro.mjs manifesto [nome...]          # a cadeia: recebe ⇒ entrega · prova
node <plugin>/scripts/cerebro.mjs manifesto --faltando         # skills sem manifesto
node <plugin>/scripts/cerebro.mjs manifesto aplicar <pasta>    # grava <nome>.json de cada skill no banco
```

## Auditoria da carga

Todo chat carrega o nome e a descrição de cada skill, comando e agente dos plugins ligados, mais os CLAUDE.md. A auditoria mede isso, cruza com o uso dos últimos 30 dias (históricos em `~/.claude/projects`) e propõe o que fazer com cada item. Não muda nada sozinha.

```
node plugin/scripts/auditar.mjs                                  # relatório
node plugin/scripts/aplicar.mjs desligar-plugin <id@marketplace>
node plugin/scripts/aplicar.mjs absorver-plugin <id> <skill>...  # guarda as skills escolhidas e desliga o plugin
node plugin/scripts/aplicar.mjs desinstalar-plugin <id>          # claude plugin uninstall; desfazer reinstala
node plugin/scripts/aplicar.mjs guardar-skill <nome>             # vai para a biblioteca e sai de ~/.claude/skills
node plugin/scripts/aplicar.mjs --desfazer
```

Absorver skill de plugin exige licença que permita cópia (MIT, Apache, BSD, ISC…); sem ela, só desligar, ou `--uso-proprio` para guardar no seu banco sem redistribuir. A origem e a licença ficam gravadas em cada skill.

MCP e conectores: as ferramentas são adiadas (carregam sob demanda), mas o nome de cada uma e as instruções do servidor entram em todo chat. A auditoria mede esse custo de verdade, refazendo as listas que o Claude Code grava no último chat do projeto, e cruza com os projetos onde cada servidor foi usado: sem uso, propõe remover (`claude mcp remove`) ou desligar o conector no claude.ai; usado só em outro projeto, propõe desligar aqui pelo `/mcp`. Não há comando oficial para ligar e desligar por projeto, e o plugin não escreve no `~/.claude.json` (guarda tokens): esse passo é do usuário.

Cada auditoria grava o total; a seguinte mostra o antes e a diferença.

Quando o que está instalado muda, o início do chat avisa numa linha que a auditoria está pendente. Do `~/.claude.json` só lê o nome dos MCPs, nunca os valores.

## Limpar em vez de compactar

O estado da atividade mora fora do chat, em `.harness/atividade.json` (etapas com `feito` e uma `nota` curta) e no banco. Por isso dá para limpar o chat (`/clear`) no meio do trabalho:

- ao fechar uma etapa, o agente marca `feito`, reescreve a nota e sugere `/clear`;
- o início da sessão seguinte (inclusive depois de `/clear` ou de compactar) traz só o ponteiro: etapas feitas, a próxima, a nota e a skill da atividade;
- o hook `pronto` deixa pausar no meio só se a etapa ou a nota mudaram desde a última parada; com todas as etapas feitas, volta a exigir a prova;
- atividade pronta: aviso para limpar o chat; compactação: aviso de que limpar sai mais barato.

## Segurança

- O banco do PC é um arquivo só seu, fora de qualquer repositório. O do servidor não tem acesso
  anônimo: toda chamada precisa do token, assinado com um segredo gerado na sua máquina. Este
  repositório não contém endereço, senha nem token de ninguém.
- O cérebro só lê, grava e atualiza; não apaga.
- O hook `guarda` barra push na main, push forçado, `reset --hard`, SQL destrutivo e leitura de
  `.env`, `.ssh` e chaves, em todo projeto.
