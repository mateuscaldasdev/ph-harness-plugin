# PH Harness

Plugin do Claude Code que transforma qualquer pedido numa linha de produção: entende o pedido com
poucas perguntas, mostra a ficha do que vai sair para você aprovar, faz por etapas com uma prova em
cada uma, passa por uma inspeção e fecha dizendo o que foi feito, o que não foi e o que precisa de você.

## Instalar

Precisa do Claude Code e do Node 22.13 ou mais novo (https://nodejs.org). Dentro do Claude Code:

```
/plugin marketplace add mateuscaldasdev/ph-harness-plugin
/plugin install ph-harness@ph-harness
```

Abra um chat na pasta do seu trabalho e peça o que precisa. A memória fica num arquivo no seu PC,
criado sozinho na primeira sessão. Nada para configurar.

Detalhes: [plugin/README.md](plugin/README.md).
