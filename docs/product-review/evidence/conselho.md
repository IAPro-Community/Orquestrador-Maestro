# Pareceres independentes e arbitragem

As 15 perspectivas são análises com critérios diferentes, produzidas em quatro frentes. Nenhuma delas é uma entrevista, opinião atribuída a investidor real ou voto estatisticamente independente. Cinco leituras de [produto e pesquisa](pareceres-produto.md), duas de [experiência](../06-ux-ui-audit.md), quatro de [engenharia e operação](engenharia.md) e as quatro abaixo compõem o conselho.

## Fundador

A oportunidade de distribuição é uma tarefa que alguém consiga mostrar a um colega no próprio repositório em uma única interrupção. O [catálogo](superficies.md) vale como ativo reutilizável. Esconder complexidade na primeira visita preserva esse investimento. Apostaria em uma experiência de retomada mesmo com receita incerta, desde que exista limite de esforço e uma condição explícita de saída.

## Investidor crítico

Não financiaria hoje uma plataforma horizontal. [Concorrentes](../03-market-research.md) podem incorporar resumos e governança, e o Nexus disputa o posicionamento. Há custo demonstrável de manter instalações e nenhum denominador de usuários recorrentes. Financiaria recuperação da base e um teste comparativo curto. Sem preferência repetida e ganho de eficiência ou precisão, reduziria o produto a utilitários mantidos pela comunidade.

## Qualidade e automação

[O ciclo completo](rollback.md) pesa mais do que a contagem de testes aprovados. A próxima proteção é usar o pacote distribuível com o relatório produzido pelo próprio update. O benchmark chamado cross-session-migration exercita dados da aplicação de exemplo, não a retomada entre duas IAs. Exigir esse segundo teste antes de divulgar o diferencial.

## Performance e custos

O [ensaio exploratório](../11-performance-costs.md) mostra que planejar sempre pode aumentar o custo da tarefa padrão. Não colocaria uma chamada adicional no caminho da retomada sem ganho observado. Primeiro corrigiria [a contaminação do escopo](roteamento.md). O tamanho sintético do RunStore justifica acompanhar crescimento, sem razão atual para bancar migração.

## Decisões em conflito

| Discordância | Arbitragem | O que reabre a decisão |
|---|---|---|
| Fundador quer distribuir a experiência agora, investidor quer prova de retorno | Protótipo manual em projeto fictício e nova visita sem assistência | EXP-02 e uso voluntário posterior |
| Produto prioriza instalação, engenharia aponta complexidade do executor | Recuperação publicada antes da extração ampla. Conter risco de autonomia desde já | Regressão de execução em caminho estável |
| Designer busca orientação, especialista de custos pede menos chamadas | Explicar estado e prova com dados locais antes de chamar modelos | Uma comparação pareada justificar revisão adicional |
| Adoção sugere TUI, arquitetura favorece clientes independentes | Mesmo resultado em mais de uma interface, manter OMP opcional | EXP-04 mostrar benefício líquido e suporte sustentável |
| DevOps aponta bloqueio de site, descoberta questiona tese | Tratar build como requisito do canal e pesquisar em paralelo com fixture local | Canal alternativo atingir o público alvo com menor custo |

O [veredito](../22-final-verdict.md) é decisão do coordenador. As objeções continuam válidas como condições de revisão.
