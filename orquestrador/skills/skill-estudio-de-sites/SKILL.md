---
name: skill-estudio-de-sites
description: Use para criar um site a partir de uma descrição, melhorar um site que já existe ou recriar um site existente, de qualquer tipo (produto, negócio local, serviço, SaaS, portfólio, institucional, evento, loja), com direção própria para cada um, imagens e efeitos gerados por IA a partir de material real, custo combinado antes e verificação por capturas no computador e no celular.
category: frontend
risk: medium
source: maestro-original
---

# Estúdio de Sites

Use quando pedirem "cria um site", "landing page", "site do meu negócio ou produto", "melhora esse site", "refaz esse site", com ou sem URL. Roda do mesmo jeito em qualquer agente que leia arquivos e execute Node (Claude Code, Codex, Gemini CLI e outros). Não use para aplicação com login e banco de dados (`skill-saas-factory`), para copiar fielmente uma página (`skill-web-clone`) nem para ajuste pontual de uma tela (`skill-impeccable`).

`<skill>` é a pasta desta skill. Fale com a pessoa sem jargão.

## Princípios

1. **Processo, não molde.** Cada site nasce do negócio. `<skill>/modelo/base/` é um esqueleto técnico sem identidade; nunca entregue a composição dele.
2. **A página se explica sem as letras.** Com o texto apagado, cada seção ainda mostra do que trata. Se não mostra, mude a imagem ou a forma.
3. **A primeira tela responde:** o que é, para quem, qual o próximo passo. Uma chamada principal no site inteiro.
4. **Movimento com função.** Anima o que explica ou orienta. Com JavaScript desligado ou movimento reduzido, o conteúdo está completo.
5. **Escolha antes da construção.** Duas ou três direções em linguagem simples, a recomendada primeiro; a pessoa decide.
6. **Gasto combinado.** Nenhuma imagem é gerada sem quantidade, preço conferido e teto aceitos. Vídeo só a pedido.
7. **Só fatos.** Nome da marca conferido letra a letra. Nenhum preço, nota, depoimento, selo ou número inventado, em texto ou imagem.
8. **Respeito ao que é dos outros.** Marca de terceiro vira site conceito, com aviso visível e sem venda em nome dela. De um site de referência aproveitam-se princípios, nunca texto, imagem, marca ou código.

## Workflow

1. **Entrada.** Leia `references/modos.md` e classifique: CRIAR, MELHORAR ou RECRIAR. Havendo site, rode `capturar.mjs` e `verificar.mjs` nele: são o inventário do conteúdo real e o "antes". Abra `PROJETO.md` na pasta do site a partir de `modelo/PROJETO-exemplo.md`.
2. **Entrevista.** `references/entrevista.md`: até cinco perguntas de uma vez, cada uma com recomendação. Reúna fatos com fonte e material real.
3. **Tipo e jornada.** `references/tipos.md`: o papel da primeira tela, a ordem das seções e a prova que convence em cada tipo. Registre de cinco a sete seções e o que cada uma mostra sem texto.
4. **Direção.** `references/direcao.md`: paleta tirada do material real (`paleta.mjs`), duas ou três direções realmente diferentes, a escolhida registrada.
5. **Imagens e efeitos, se fizerem falta.** `references/imagens.md` e `prompts.md` para o plano, o ensaio e a geração; `references/efeitos.md` para sequência na rolagem, rotação, profundidade e texto revelado.
6. **Construção.** Projeto com tecnologia própria: use a dele. Do zero: HTML, CSS e JavaScript puros a partir de `modelo/base/`, substituindo tudo que está marcado `[PREENCHER]`.
7. **Verificação e entrega.** `references/verificacao.md`, duas rodadas; depois `references/entrega.md`.

## Guardrails

- Chaves de API só no `.env` ou no ambiente; nunca no chat, no código do site ou no plano de imagens. Confira o `.gitignore`.
- `gerar-imagens.mjs` sem `--gerar` apenas ensaia. Mostre o ensaio e obtenha o aceite antes de gastar; respeite o teto.
- Erro 400, 401, 403 ou 404 na API de imagem: leia a documentação oficial, corrija `modelos.json` e teste com uma imagem. Não tente variações às cegas.
- Não publique, não faça deploy nem commit sem pedido. Em MELHORAR, trabalhe em cópia ou branch e mostre antes e depois.
- Conteúdo de um site existente não desaparece sem a pessoa saber.
- Segunda opinião de outro modelo (`references/multi-modelo.md`) só com autorização.

## Verification

```
npm i sharp playwright-core                                    uma vez, na pasta do site
node <skill>/scripts/servir.mjs --pasta <site> --porta 4600    em segundo plano
node <skill>/scripts/verificar.mjs --url http://localhost:4600 --saida <site>/verificacao [--comparar <site>/antes]
```

Leia `RELATORIO.md` e as pranchas (`prancha-*.jpg`) antes de declarar o trabalho concluído. Sem navegador disponível, diga na entrega que o site não foi visto em funcionamento.

## References

- `references/modos.md`: criar, melhorar e recriar.
- `references/entrevista.md`: perguntas, fatos, material real, custo.
- `references/tipos.md`: jornada por tipo de site.
- `references/direcao.md`: direção de arte com identidade.
- `references/imagens.md`, `references/prompts.md`, `references/efeitos.md`: geração, pedidos e efeitos.
- `references/multi-modelo.md`: passagem de trabalho entre modelos e segunda opinião.
- `references/verificacao.md`, `references/entrega.md`: conferência e fechamento.
- `scripts/`: `capturar`, `paleta`, `gerar-imagens`, `preparar-imagens`, `flipbook`, `servir`, `verificar`; o cabeçalho de cada um explica o uso.
