# Verificação: olhar o site antes de entregar

Build sem erro não prova que a página está boa. A verificação percorre o site num navegador real, fotografa cada trecho e mede o que dá para medir; o resto é conferido com os olhos, nas pranchas.

## Rodar

```
npm i sharp playwright-core                                    uma vez, na pasta do site
node <skill>/scripts/servir.mjs --pasta <site> --porta 4600    em segundo plano; projeto com servidor próprio usa o dele
node <skill>/scripts/verificar.mjs --url http://localhost:4600 --saida <site>/verificacao
```

`--telas desktop,celular,tablet,largo` escolhe as telas (padrão: as duas primeiras). `--comparar <pasta>` acrescenta a tabela de antes e depois em relação a uma verificação anterior. O Chrome usado é o do sistema, o do Playwright (`npx playwright install chromium`) ou o de `CHROME_PATH`.

## O que é medido

A página é rolada de meia em meia tela, em 1440x900 e 390x844. Cada passo é fotografado duas vezes, normal e com as letras invisíveis. Depois a página inteira é fotografada com movimento reduzido e com JavaScript desligado.

**Falhas** (o script termina com código 2): elemento marcado com `data-nao-cortar` aparecendo cortado; rolagem lateral; imagem que não carrega ou sem `alt`; link vazio; quantidade de `h1` diferente de um; marcação `[PREENCHER]`, lorem ipsum, domínio de exemplo ou imagem provisória esquecidos; campo sem rótulo; botão ou link sem nome acessível; erro de script ou de console; CLS acima de 0,1; falta de `<title>` ou de meta viewport.

**Alertas:** contraste de cada texto contra o fundo que está de fato atrás dele; passos seguidos em que nada muda; peso na chegada, peso total e imagens pesadas; imagem muito maior que o espaço que ocupa; LCP; foco invisível ao navegar com Tab; alvos de toque pequenos no celular; conteúdo que some sem JavaScript; falta de descrição, idioma, imagem de compartilhamento ou ícone.

Alerta pede conferência, não correção automática. Texto sobre foto variada, por exemplo, pode ser acusado e estar legível, e o contrário também acontece.

Marque com `data-nao-cortar` os elementos que precisam aparecer inteiros (o objeto principal, um logo, uma peça animada): só eles entram na checagem de corte.

## Ordem de leitura

1. `RELATORIO.md`.
2. As pranchas `prancha-desktop-*.jpg`, `prancha-celular-*.jpg` e `prancha-mudo-*.jpg`: até 16 passos numerados por imagem.
3. O PNG de um passo (`desktop/passo-07.png`) só onde a prancha ou o relatório apontarem algo, e sempre nos passos do momento-assinatura.
4. `calmo/pagina.png` e `sem-script/pagina.png`.

## O que só o olho confere

- [ ] **Sem as letras:** em cada seção da prancha muda, dá para dizer do que se trata? Compare com o que o `PROJETO.md` prometeu para a seção. Se não, o problema está na imagem ou na forma, não no texto.
- [ ] **Primeira tela:** o que é, para quem e o próximo passo, sem rolar, também no celular.
- [ ] **Identidade:** tirando o logo, poderia ser de um concorrente? Há algum item da lista de `direcao.md`? Lembra demais o esqueleto da skill ou o site de referência?
- [ ] **Ritmo:** seções vizinhas com intensidades diferentes; nenhum trecho em que se rola sem ver novidade.
- [ ] **Movimento:** cada animação explica ou orienta. Nada pisca, salta ou aparece em dobro.
- [ ] **Fatos:** nomes certos, inclusive dentro das imagens. Nenhum número, preço, selo ou depoimento fora dos fatos registrados.
- [ ] **Encaixe:** nada sobreposto, espremido ou cortado pela borda.
- [ ] **Celular:** composição própria, chamada à vista, leitura sem ampliar, menu que abre e fecha.
- [ ] **Repouso:** em `calmo/` e `sem-script/` o conteúdo inteiro está presente e legível.
- [ ] **Estados:** passe o mouse e o Tab pelos controles principais; abra menu, formulário e perguntas; provoque um erro de formulário.
- [ ] **Melhorar ou recriar:** nenhum "PIOR" sem explicação na tabela; nada do inventário sumiu sem a pessoa saber; os endereços antigos têm destino.

## Duas rodadas

Corrija, rode de novo e olhe de novo: consertar uma coisa costuma desarrumar outra. Entregue depois de uma rodada sem falhas e com a lista acima conferida.

Sem navegador disponível, diga na entrega que o site não foi visto em funcionamento.
