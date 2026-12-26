# 02 — Redescoberta do problema

**Trabalho prioritário em avaliação** — quando uma tarefa de software é interrompida ou muda de responsável, quero entender a intenção, saber o que mudou e verificar o que ainda falta para decidir se posso continuar ou aceitar a entrega sem refazer toda a investigação.

## Partir do episódio, não do catálogo

A unidade relevante é a tarefa interrompida antes do aceite. Uma sessão longa pode não ter esse problema. Uma pequena alteração pode tê-lo se o teste falhou, a ferramenta ficou indisponível ou outra pessoa precisar revisar. A gravidade depende da perda de contexto, do custo de reconstrução e da consequência de aprovar erroneamente. O número de ferramentas instaladas é um indicador fraco dessa necessidade.

| Público hipotético e gatilho | Alternativa atual plausível | Custo de permanecer como está | Quando o Maestro perde |
|---|---|---|---|
| Mantenedor que alterna agentes no mesmo repositório após interrupção ou mudança de quota | Conversa anterior, resumo manual, Git, testes | Repetir decisões e comandos, esquecer uma restrição | O agente retoma corretamente sozinho ou o resumo é mais barato |
| Dupla de implementação e revisão que precisa avaliar trabalho assíncrono | PR, checklist, CI, mensagem de passagem | Confundir teste de outra revisão com a mudança atual | O fluxo de PR já vincula todas as provas ao commit correto |
| Integrador que oferece uma segunda interface sobre a tarefa | Cliente próprio, scripts, arquivos de estado | Estados conflitantes, ação repetida, diagnóstico difícil | Interface e motor já têm um único dono com contrato estável |
| Usuário ocasional de uma ferramenta e tarefas curtas | Instruções de projeto e comando de teste | Pequeno se a tarefa cabe em uma conversa | Preparar outro ambiente demora mais que resolver a tarefa |

O primeiro segmento é a hipótese prioritária. O segundo é a principal hipótese rival. Integradores são um canal potencial. Não há estimativa confiável da dimensão de nenhum desses grupos.

## EVD-M03 — Evidência disponível e alcance

| Constatação verificável | O que permite concluir | O que segue desconhecido |
|---|---|---|
| O [guia inicial](../START-HERE.md) pede a preparação de sete arquivos de memória no passo 3 e a consulta do catálogo no passo 4. A CLI possui `init-dev`. | O roteiro transfere decisões de organização ao iniciante antes de mostrar uma retomada. | Quantos o seguem, quanto demoram e se encontram o atalho. |
| A [matriz](../product/CAPABILITY_MATRIX.json) separa memória, evidência e transferência entre provedores. O [checkpoint](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/ee00b86/runtime/resolution/checkpoint/provider-checkpoint.js) carrega objetivo, decisões e referências de evidência. | Há material para uma retomada estruturada. | Se participantes usam esse material e retomam com menos erros. |
| O fluxo automático em `runtime/application/maestro-application.js`, linhas 706 e 751 de `6c5a685`, restringe a troca a falha do provedor, dentro dos limites configurados. | O mecanismo tem escopo delimitado. | Se uma troca voluntária entre ferramentas independentes preserva o que a pessoa precisa. |
| O [cenário de migração](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/ee00b86/benchmark-harness/scenarios/cross-session-migration.json) solicita exportar, importar e consultar estatísticas de tarefas. | Testa funcionalidade da aplicação de exemplo. Não obriga a interromper uma sessão de IA e retomar em outra. | Efeito causal da continuidade entre agentes. |
| [Histórico de incidentes](01-project-history.md) e [registro de telemetria](../telemetry-processing-record.md). | Há atrito documentado na instalação. O desenho da coleta distingue instalação de pessoa. | Base ativa, frequência de interrupção, retenção, disposição a pagar e custo de suporte. |

A busca por pesquisa de usuários em `docs/product` e `docs/research` não encontrou coortes, entrevistas ou observações que sustentem frequência e impacto. A [comparação existente](../product/COMPARISON.md) usa uma narrativa ilustrativa. Não serve como grupo de controle.

## Causa provável e solução mínima

Se a intenção está dispersa entre conversas e o estado do código muda, recuperar mais texto pode recuperar também decisões vencidas. Há três problemas separáveis. Primeiro, lembrar o objetivo e as restrições. Depois, comparar o estado anterior ao atual. Por fim, tomar uma decisão de aceite com prova correspondente ao que será entregue. Enviar mais contexto ao modelo trata apenas parte do primeiro problema.

A alternativa mínima é uma nota curta já mantida no repositório, o diff e a saída do teste correspondente. Se isso resolver o trabalho com esforço menor, o investimento deve ir para um modelo de nota e integração com CI. O candidato a valor adicional do Maestro é recompor essa visão a partir do que já ocorreu, indicar o que perdeu validade e expor o que depende de decisão humana.

## Hipóteses que mudam a decisão

| Hipótese | Sinal que favorece | Observação que enfraquece | Decisão |
|---|---|---|---|
| HYP-M01 — Interrupções custosas se repetem. | Episódios recentes distintos, com recuperação manual observável. | A troca é rara, voluntária ou sem perda material. | Restringir o público ou abandonar a tese de retomada. |
| HYP-M02 — Uma prova vinculada ao estado da alteração melhora a decisão. | Revisores identificam um resultado vencido e repetem só a verificação afetada. | O grupo com Git e CI acerta tanto quanto e usa menos tempo. | Integrar CI e eliminar duplicação. |
| HYP-M03 — A implantação ampla reduz ativação. | Pessoas abandonam quando precisam mexer em perfis que já funcionam e completam a alternativa local. | Mesmo abandono sem instalação, por falta de utilidade percebida. | Rever a proposta antes de otimizar o instalador. |
| HYP-M04 — A TUI reduz o trabalho de coordenação. | Em tarefa equivalente, iniciantes acertam mais decisões, com preparação e custo aceitáveis. | Ganho restrito à primeira demonstração ou prejuízo em tarefas simples. | Manter opcional ou interromper a expansão. |

**Proposta de valor a testar** — “Retome uma alteração em outra ferramenta e confira o que ainda precisa ser provado antes de aprovar.” A adoção só se justifica se a redução de retrabalho e de erro compensar configuração, manutenção, exposição de dados e custo de execução. Ver [estratégia](04-product-strategy.md) e [alternativas](03-market-research.md).
