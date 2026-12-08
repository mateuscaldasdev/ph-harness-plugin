#!/usr/bin/env node
// Primeiro chat de quem acabou de instalar: boas-vindas com poucas perguntas em botões, e um clique
// para o plugin se manter atualizado sozinho (o Claude Code não deixa o autor ligar isso por padrão).
//   node primeiro-uso.mjs atualizar   -> liga a atualização automática do catálogo ph-harness
//   node primeiro-uso.mjs pronto      -> marca as boas-vindas como feitas
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CATALOGO = 'ph-harness';
const FONTE_PADRAO = { source: 'github', repo: 'mateuscaldasdev/ph-harness-plugin' };

const lerJson = (arq) => {
  try {
    return JSON.parse(readFileSync(arq, 'utf8'));
  } catch {
    return {};
  }
};
const marca = (casa) => join(casa, '.ph-harness', 'boas-vindas.json');

export const precisaBoasVindas = (casa = homedir()) => !existsSync(marca(casa));

export const concluir = (casa = homedir()) => {
  mkdirSync(join(casa, '.ph-harness'), { recursive: true });
  writeFileSync(marca(casa), JSON.stringify({ em: new Date().toISOString() }, null, 2));
};

// o jeito documentado: autoUpdate na entrada do catálogo em extraKnownMarketplaces do settings.json do usuário
export const ligarAtualizacao = (casa = homedir()) => {
  const conhecido = lerJson(join(casa, '.claude', 'plugins', 'known_marketplaces.json'))[CATALOGO];
  const arq = join(casa, '.claude', 'settings.json');
  const config = lerJson(arq);
  const catalogos = config.extraKnownMarketplaces ?? {};
  const atual = catalogos[CATALOGO] ?? {};
  catalogos[CATALOGO] = { ...atual, source: atual.source ?? conhecido?.source ?? FONTE_PADRAO, autoUpdate: true };
  mkdirSync(join(casa, '.claude'), { recursive: true });
  writeFileSync(arq, `${JSON.stringify({ ...config, extraKnownMarketplaces: catalogos }, null, 2)}\n`);
  return catalogos[CATALOGO];
};

export const textoBoasVindas = (script = join(import.meta.dirname, 'primeiro-uso.mjs'), cerebro = join(import.meta.dirname, 'cerebro.mjs')) => `Primeiro chat desta pessoa com o PH Harness. Não há roteiro fixo de perguntas.
1. Abertura: boas-vindas em uma linha e um botão "Manter o PH Harness sempre atualizado, sozinho?" (Sim · Agora não). Se Sim, rode node "${script}" atualizar. Nos dois casos, rode node "${script}" pronto.
2. Se ela já chegou pedindo algo, pule "Como posso te ajudar hoje?" e siga com o pedido. Se não, pergunte só "Como posso te ajudar hoje?", em botões, com as frentes da Biblioteca acima (menos "harness") ditas como tarefa em palavras simples (ex.: postagem -> "Posts e reels"; back-end -> "Criar ou mexer em sistema"; geral -> "Textos, ideias e prospecção").
3. Daí é a linha de produção: pergunte só o que precisa para entender o pedido e entregar certo (projeto, pasta, público, tom...), uma por vez, em botões, sempre antes de produzir, nunca depois da entrega. Pedido claro: siga. Não ficou claro: pergunte até poder avançar. Grave na memória o que aprender (cerebro: "${cerebro}").`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd] = process.argv.slice(2);
  if (cmd === 'atualizar') {
    ligarAtualizacao();
    console.log('Atualização automática ligada: as versões novas do PH Harness chegam sozinhas.');
  } else if (cmd === 'pronto') {
    concluir();
    console.log('Boas-vindas feitas.');
  } else {
    console.error('uso: primeiro-uso.mjs atualizar | pronto');
    process.exit(1);
  }
}
