# Claude, Astra e Neon: um site, mais de um modelo

A skill roda inteira em qualquer um dos três agentes: Claude Code (Claude), Codex (GPT-6 Astra) e Gemini CLI ou Antigravity (Gemini 4 Neon). Nada aqui depende de um deles: são arquivos, Node e scripts. Usar mais de um é opcional e serve para duas coisas: continuar o trabalho em outro agente e pedir uma segunda opinião.

## Quem conduz

Um agente conduz do começo ao fim: é ele que fala com a pessoa e decide. Trocar de condutor no meio é permitido (acabou a cota, a pessoa prefere outro), desde que pelo `PROJETO.md`.

Não há um modelo "certo" para cada etapa: as capacidades mudam a cada versão. Na dúvida sobre qual usar para o quê, o teste é barato: peça a mesma primeira tela a dois deles e compare as pranchas.

## A passagem de bastão: `PROJETO.md`

Tudo que outro agente precisaria saber para continuar mora em `PROJETO.md`, na pasta do site (modelo em `<skill>/modelo/PROJETO-exemplo.md`). Atualize ao fim de cada etapa do workflow, não só no final:

- modo, tipo, de quem é o site, a chamada única;
- dados reais com fonte, e a lista do que falta;
- a jornada com o teste "sem ler" de cada seção;
- a direção escolhida (e as recusadas, em uma linha cada);
- o que foi decidido sem perguntar;
- imagens: o que foi gerado, o que foi recusado e por quê; o gasto está em `custos.json`;
- o estado: etapa atual, próxima ação, problemas abertos da última verificação.

Quem assume lê `PROJETO.md`, o último `verificacao/RELATORIO.md` e as pranchas antes de tocar em qualquer coisa, e não refaz decisão já tomada pela pessoa.

Projetos com a pasta `DEV/` do Orquestrador: o `PROJETO.md` é o detalhe do site; `DEV/HANDOFF.md` e `DEV/WORKLOG.md` recebem só o resumo e o ponteiro para ele.

## A segunda opinião (o júri)

Quem construiu fica cego para os próprios erros. Um modelo diferente, vendo só as fotos, pega o que o condutor não vê. É opcional e **só com o "pode" da pessoa** (gasta cota de outro serviço e manda as imagens do site para ele).

Quando vale: antes da entrega de um site importante, ou quando a pessoa não gostou de uma cena e você não entendeu por quê.

Como pedir: use o caminho que o seu agente já tem para consultar outro modelo (as skills `ask-claude` e `ask-gemini` no Codex, um subagente, ou a pessoa colando as pranchas em outra janela). Mande **só** as pranchas (`prancha-desktop-*.jpg`, `prancha-celular-*.jpg`, `prancha-mudo-desktop-*.jpg`) e este pedido, sem contar o que você acha:

> Você é um diretor de arte revisando um site que não conhece. As imagens são pranchas: a página rolando, passo a passo, no computador e no celular, e uma versão com todo o texto apagado.
> 1. Olhando só a versão sem texto: do que é este site e o que ele quer que a pessoa faça? Em que passo você deixou de entender?
> 2. Liste até 7 problemas, do mais grave ao menos grave. Para cada um: o número do passo, o que você vê e o que isso custa a quem visita. Só o que dá pra ver nas imagens.
> 3. O que tem cara de modelo pronto e poderia estar no site de qualquer concorrente?
> 4. Qual é o melhor momento do site e o que o enfraquece?
> Não elogie por educação e não sugira refazer tudo.

O que fazer com a resposta: ela é opinião, não ordem. Confira cada ponto na foto do passo citado. O que se confirmar entra na lista de correções; o que não se confirmar, descarte e anote. Na entrega, diga à pessoa que houve segunda opinião e o que mudou por causa dela.

## O que não fazer

- Dois agentes editando a mesma pasta ao mesmo tempo.
- Um agente gerando imagens enquanto outro confere o teto: o `custos.json` é um só.
- Mandar para outro serviço material que a pessoa marcou como reservado (site não lançado, dados de cliente) sem perguntar.
