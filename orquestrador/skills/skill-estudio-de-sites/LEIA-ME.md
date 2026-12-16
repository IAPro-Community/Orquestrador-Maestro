# Estúdio de Sites

Skill para criar, melhorar ou recriar sites de qualquer tipo: direção própria para cada um, imagens e efeitos gerados por IA a partir de material real, custo combinado antes e verificação por capturas. Funciona em qualquer agente que leia arquivos e execute Node.

## Requisitos

- Node.js 20 ou mais recente.
- Um Chrome: o do sistema, o do Playwright (`npx playwright install chromium`) ou o indicado em `CHROME_PATH`.
- Na pasta de cada site: `npm i sharp playwright-core`.
- Para gerar imagens: chave no `.env` do projeto (`AI_STUDIO_API_KEY` e/ou `OPENAI_API_KEY`) e `modelos.json` conferido com a documentação do provedor.
- Para efeitos a partir de vídeo: `ffmpeg` e uma ferramenta de vídeo que aceite primeiro e último quadro.

## Exemplos de pedido

> Faz o site da minha padaria. As fotos estão na pasta referencias.

> Melhora o site https://meusite.com.br: está sem graça e ninguém pede orçamento.

> Recria o site da minha clínica aproveitando os textos atuais.

## Situação dos testes

Testado em Linux com Node 22 e Chromium do Playwright: `verificar.mjs`, `servir.mjs`, `capturar.mjs`, `paleta.mjs`, `preparar-imagens.mjs`, `flipbook.mjs` e os efeitos de `modelo/efeitos/`. `gerar-imagens.mjs` foi testado contra um servidor simulado: ensaio, teto, caderno de gastos, versões anteriores e formato das chamadas.

Não testado: geração de imagem com chave real em nenhum dos provedores, Safari, geração de vídeo e Windows.

## Origem

Os arquivos desta pasta foram escritos para o Orquestrador Maestro e seguem a licença do repositório. O fluxo de produzir a imagem principal antes das variações, conferir a página por capturas durante a rolagem e animar a partir de vídeo com primeiro e último quadro foi inspirado pelo trabalho público de Enzo Barbatto (Sparo) sobre sites feitos com agentes; nenhum arquivo ou texto dele está incluído aqui.
