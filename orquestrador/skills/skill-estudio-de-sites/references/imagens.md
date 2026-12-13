# Imagens geradas: quando usar, quanto custa, como produzir

Foto real boa vence imagem gerada. Gere quando a foto não alcança: recorte limpo de um objeto sobre fundo transparente, versões do mesmo objeto na mesma tomada, elementos soltos para compor uma cena, um ambiente que ainda não pode ser fotografado, e os pares de imagem que alimentam os efeitos de `efeitos.md`.

## Antes da primeira geração

1. **Chave.** Fica no `.env` do projeto ou no ambiente: `AI_STUDIO_API_KEY=` para o provedor `google`, `OPENAI_API_KEY=` para o `openai`. Nunca no chat, no código do site ou no plano. Confirme que `.env` está no `.gitignore`.
2. **Registro de modelos.** `<skill>/modelos.json` guarda endereço, id do modelo e formato de chamada de cada provedor. Ids e preços mudam com frequência: abra a documentação oficial, corrija o que estiver diferente e preencha `conferidoEm`. Os dois provedores estão marcados como não testados com chave real.
3. **Preço e teto.** Leia o preço por imagem na página do provedor, escreva em `preco` no plano e combine com quem paga um `teto` para o projeto.

## O plano

Um arquivo JSON por site (exemplo em `<skill>/modelo/plano-exemplo.json`): `pasta`, `provedor`, `preco`, `moeda`, `teto`, `paralelo` e a lista `imagens`, cada uma com `id`, `pedido`, `formato`, `resolucao`, `fundo`, `base`, `esforco`, `pesquisa` e, se for o caso, `provedor`.

```
node <skill>/scripts/gerar-imagens.mjs plano.json                          ensaio: nada é chamado nem gasto
node <skill>/scripts/gerar-imagens.mjs plano.json --gerar --so principal   gera só a imagem "principal"
node <skill>/scripts/gerar-imagens.mjs plano.json --gerar                  gera o que falta
node <skill>/scripts/gerar-imagens.mjs plano.json --gerar --so principal --provedor openai
```

- O ensaio lista a rodada, soma o custo, informa onde está a chave e aponta impedimentos. Mostre esse resumo à pessoa antes de gerar.
- Sem `--so`, só é gerado o que ainda não existe. Com `--so`, a imagem é refeita e a versão anterior vai para `_anteriores/`.
- Cada imagem gravada entra em `custos.json`. Com `teto`, a rodada que passaria dele não começa.
- Uma imagem que usa outra como `base` não roda na mesma rodada que ela: a base precisa existir e ter sido aprovada.
- Erro 400, 401, 403 ou 404 interrompe a rodada. Não tente variações às cegas: leia a documentação, corrija `modelos.json` e teste com uma imagem.

## Sequência de produção

1. **A imagem principal, sozinha.** Com as fotos reais em `base`. Aprove antes de seguir: ela define ângulo, luz e escala de todo o conjunto.
2. **Correções por edição.** Se veio algo inventado, peça a remoção usando a própria imagem como base, com outro `id`.
3. **Versões a partir da principal.** A principal entra em `base` e o pedido manda manter a tomada. Assim todas saem no mesmo enquadramento.
4. **Estados do mesmo objeto por edição.** Aberto e fechado, antes e depois: a edição mantém o objeto no lugar, o que permite trocar uma imagem pela outra no site sem salto.
5. **Elementos soltos por último**, em resolução baixa e esforço baixo.

Comparar provedores compensa na imagem principal: gere nos dois, escolha com a pessoa e siga com um só para o conjunto ter unidade.

## Conferência

Abra cada imagem. Procure: texto, selo ou número que não existe no original; nome com letra trocada; parte encostada ou cortada na borda; sombra ou superfície presa ao recorte; mãos e rostos malformados. Refaça só a que falhou, dizendo o defeito no pedido. Modelos de pedido em `prompts.md`.

## Preparo para o site

```
node <skill>/scripts/preparar-imagens.mjs --de <site>/assets --para <site>/img --conjunto principal,versao-b,versao-c
```

Converte tudo para WebP, limita o lado maior (`--largura`, padrão 1920), remove a margem vazia dos recortes e grava `_prancha.jpg` com todas as imagens sobre fundo contrastante. As imagens de `--conjunto` vão para telas do mesmo tamanho (`--tela`, padrão 1000x1250), com o objeto na mesma altura e na mesma base, para a troca entre elas não deslocar nada. `--corte` ajusta o alfa mínimo que conta como objeto: suba se a medida estiver sendo enganada por resíduo quase invisível na borda, desça para bordas macias. Fotos reais passam pelo mesmo script.

## Vídeo

Só a pedido, com o preço informado antes e um rascunho barato primeiro. A skill não chama gerador de vídeo: use a ferramenta que a pessoa tiver, desde que aceite primeiro e último quadro. O preparo do resultado para o site está em `efeitos.md`.
