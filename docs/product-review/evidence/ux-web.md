# Navegação web e limites de reprodução

## EVD-U04 · Build e índice de documentos

Em 24/12/2026 uma cópia isolada de `6c5a685` com as seis diferenças locais foi testada antes de inserir qualquer relatório. No Linux com Node 22.17.0 e npm 10.9.2, `npm ci --no-audit --no-fund` no diretório `site` instalou as dependências do lockfile. `npm run build` gerou 82 skills, 177 documentos e 13 cenários. A compilação MDX **falhou** em `docs/architecture/OMP_CLI_VALIDATION_PLAN.md`, linha 106, coluna 30. O sinal de menor antes de 1 s levou o parser a esperar o nome de um elemento JSX. A publicação de outra versão não foi testada.

Houve também alerta de duas rotas idênticas. Reproduzir consultando os metadados de `product/README.md` e `product/PRODUCT.md` gerados pelo plugin de documentos do Docusaurus 3.10.2. Ambos anunciam a rota `/Orquestrador-Maestro/docs/product/`. Já o gerador de busca em `site/scripts/generate-content.mjs` inclui `/docs/product/PRODUCT/` para o segundo. Distinguir os dois destinos e testar os links individualmente.

## EVD-U01 · Experiência disponível para inspeção

Para poder navegar apesar do bloqueio, servi em loopback uma cópia do build local já existente, sob o prefixo `/Orquestrador-Maestro/`. Os dados locais associados foram gerados em 30/11/2026 UTC. **Este artefato mostra 81 skills.** Não foi possível certificar seu SHA. A comparação `git diff bbc6160 HEAD -- site/src docs/START-HERE.md` não revelou mudanças nos componentes ou guia desde aquela revisão, mas os dados gerados mudaram. As medidas abaixo descrevem o artefato observado. Uma segunda cópia com o catálogo atual permitiu a contraprova detalhada no fim da página.

Naveguei com Playwright Core 1.66.1 e Google Chrome 159.0.8154.112 em pt-BR, com requisições externas do navegador bloqueadas. As larguras são de viewport CSS, sem emulação de leitor de tela ou de dispositivo físico.

1. Abrir a página inicial em 390 × 844, 1440 × 900 e 320 × 700. Pressionar Tab. O primeiro foco observado foi “Pular para o conteúdo principal”. Não houve estouro horizontal do documento inicial nas três larguras.
2. No desktop, abrir “Começar em 10 minutos”. Em parágrafos e listas do artigo não encontrei âncoras para os caminhos citados. O [passo a passo](../../START-HERE.md) remete a documentos e orienta a criação manual de sete arquivos antes do primeiro pedido.
3. Voltar e abrir “Experimentar o roteador”. Em “Descreva a intenção”, apagar o texto e depois experimentar as entradas da tabela. A simulação reage a cada alteração sem botão de envio.
4. Abrir “Explorar catálogo”, focar o primeiro “Inspecionar skill” e pressionar Enter. Conferir o estado do botão e o retângulo de `.skill-inspector`. Procurar `zzzzzzzz-auditoria` e limpar os filtros.

| Entrada no simulador | Resposta visível | Interpretação |
|---|---|---|
| Vazia | Nenhuma skill selecionada, NONE | Recuperação orienta tentar um trigger, alias ou ID |
| corrigir o cadastro que aceita nomes em branco | skill-repo-health, LOW, guided-engineering, read-only-diagnostics | O usuário pediu correção. A tela escolheu diagnóstico com baixa confiança |
| skill-repo-health | skill-repo-health, HIGH, fast, read-only-diagnostics | O identificador canônico deixa a seleção previsível |

Repeti as três entradas diretamente em `resolveIntent` de `site/src/lib/intent-router.mjs` com `site/src/generated/site-data.json` recém-gerado de 82 skills. Mesmas seleções e perfis. É um exemplo exploratório de recuperação de intenção, insuficiente para estimar precisão geral.

## EVD-U07 · Interação e acessibilidade

| Tela | Topo do botão após Enter | Topo do detalhe a partir da janela | Consequência |
|---|---|---|---|
| 320 × 700 | 328 px | 9.413 px | Resultado abaixo da área visível |
| 390 × 844 | 400 px | 8.991 px | Resultado abaixo da área visível |
| 1440 × 900 | 792 px | 612 px | Início do detalhe ao lado do catálogo |

O estado `aria-pressed` passou a verdadeiro. A busca vazia de resultados manteve “ask-claude” como título do detalhe e exibiu dois botões “Limpar filtros”. Um clique recuperou os 81 itens. O inspector usa `aria-live`, o que pode ajudar leitores de tela. O posicionamento observado é uma barreira visual e de navegação.

![Tela inicial anterior com duas ações e contagem de 81 skills](./ux-inicio-anterior.png)

![Primeira skill selecionada com foco visível e detalhe fora da tela em 390 pixels](./ux-catalogo-anterior.png)

Executei axe-core 4.14.1 com as tags WCAG 2.0 e 2.1 A e AA e 2.2 AA nas páginas inicial, simulador e catálogo em 390 e 1440 px e no guia em 1440 px. A página inicial apresentou cinco ocorrências de contraste no mobile e dez no desktop. Exemplo da seção manifesto, texto em negrito de 10,56 px, cor `#9b7024` sobre `#efe9dc`, relação 3,66 para 1, abaixo dos [4,5 para 1 exigidos para texto normal](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). No mobile houve ainda duas regiões roláveis sinalizadas por falta de foco, incluindo a faixa de ferramentas `.v2-tools > div`. Conferir [operação pelo teclado](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html) manualmente após a intervenção. Nas outras telas inspecionadas o conjunto selecionado de regras não indicou falhas. Isso não certifica acessibilidade.

## Contraprova com o catálogo atual

Em segunda cópia descartável, escapei exclusivamente o sinal de menor em `OMP_CLI_VALIDATION_PLAN.md`, linha 106. Executei `npm start -- --host 127.0.0.1 --no-open` no diretório do portal, sem alterar os componentes ou a árvore de trabalho. O cliente de desenvolvimento compilou e exibiu as **82 skills**. Repeti o foco no primeiro cartão, Enter e medição via Playwright em 390 × 844. Botão a 399,92 px, estado selecionado verdadeiro e início do painel de “ask-claude” a 8.991,20 px. A inspeção em desenvolvimento confirmou o problema no catálogo atual. O build de produção original continua bloqueado.

![Catálogo atual com 82 skills em ambiente temporário de desenvolvimento](./ux-catalogo-82.png)

No índice da versão em desenvolvimento, buscar `docs/product/PRODUCT.md` identificou uma entrada. Ao clicar, a rota gerada `/Orquestrador-Maestro/docs/product/PRODUCT/` exibiu “Página não encontrada”. A divergência do índice descrita em EVD-U04 interrompeu a navegação real.

No mesmo ambiente, a página inicial a 390 px repetiu as cinco ocorrências de contraste e duas regiões sem foco detectadas pelo axe. O pedido sobre cadastro manteve a rota de baixa confiança. A busca sem resultados manteve o detalhe anterior e limpar restaurou os 82 itens.

Em 1440 px a página inicial atual teve nove ocorrências de contraste, em vez das dez do artefato anterior. O guia manteve os caminhos sem links em listas e parágrafos. Testei ainda “corrigir erro no cadastro”, “fix bug”, “testes”, “erro de login” e “debug” na versão atual. Para cada uma apareceu “Nenhuma skill selecionada”. Evitar inferências de taxa de erro a partir desses exemplos deliberadamente curtos.

## Contraprova da documentação da auditoria

Uma cópia com os relatórios novos e apenas o sinal de menor escapado na documentação preexistente compilou cliente e servidor com `npm run build -- --no-minify` e gerou o site estático. O aviso de rota duplicada em docs/product permaneceu. Esse ensaio isolou o erro de sintaxe. A árvore original continua sem essa correção.
