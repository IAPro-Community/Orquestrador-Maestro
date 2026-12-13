# Entrega

## O resumo (até 8 linhas, sem jargão)

1. O que o site é e a direção escolhida, em uma frase.
2. A jornada: uma frase por seção, e qual é o momento-assinatura.
3. O que foi conferido nas fotos (computador, celular, sem texto, sem JavaScript) e o que ficou de aviso.
4. Imagens: quantas foram geradas, o gasto (de `custos.json`) e o teto combinado.
5. O que você decidiu sem perguntar.
6. O que falta e depende da pessoa (foto real, texto, link de compra, autorização).
7. Onde ver: o endereço local e a pasta.
8. Modo MELHORAR ou RECRIAR: a tabela antes e depois e o que foi cortado do site antigo.

Depois peça a opinião sobre **uma seção de cada vez**, começando pela primeira tela. Se uma não agradar, volte à regra 5: 2 ou 3 caminhos, recomendação primeiro. Não defenda o que fez; pergunte o que a pessoa esperava ver ali.

## Antes de publicar (a pessoa decide quando)

Não publique, não faça deploy e não faça commit sem pedido explícito. Deixe pronto:

- **Busca:** `<title>` e descrição verdadeiros e específicos, um `<h1>`, `lang` certo, endereços legíveis, `alt` descritivo nas imagens de conteúdo.
- **Compartilhamento:** `og:title`, `og:description` e `og:image` de 1200 x 630 (há uma sugestão em `verificacao/capa-sugerida.jpg`; uma feita de propósito é melhor), com endereço completo depois de publicado. Ícone da aba.
- **Peso:** imagens em WebP no tamanho em que aparecem, `loading="lazy"` abaixo da primeira tela, `width` e `height` (ou `aspect-ratio`) em toda imagem, a imagem principal pré-carregada, fontes com `font-display: swap` e só os pesos usados.
- **Contato e formulários:** testados de verdade, indo para onde a pessoa lê. Link de WhatsApp com o número certo.
- **Legal:** aviso de site conceito quando for o caso, "imagens ilustrativas" quando forem, CNPJ e política de privacidade se o site coleta dados.
- **Medição:** só o que a pessoa já usa ou pediu. Não instale rastreador por conta própria.
- **Endereços antigos** (RECRIAR): a lista de redirecionamentos pronta para quem publica.
- **Limpeza:** nada de `.env`, `assets/` originais pesados, `verificacao/`, `captura/`, `_anteriores/` ou `node_modules/` no que vai pro ar. Um `.gitignore` com esses nomes resolve.

Onde publicar um site estático: qualquer hospedagem de arquivos serve. Recomende a que a pessoa já usa; se não usa nenhuma, diga duas opções e a diferença em uma linha cada.

## Fechar a memória

Atualize o `PROJETO.md`: estado final, o que foi entregue, o que ficou combinado para depois. É o que permite voltar ao site daqui a meses, ou outro modelo continuar (`multi-modelo.md`).
