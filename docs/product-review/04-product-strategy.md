# 04 — Uma tese que pode ser refutada

**Recomendação estratégica desta frente** — concentrar o Maestro na passagem de uma tarefa de software entre sessões ou ferramentas com evidência verificável. Tratar o executor e a TUI como opcionais. A hipótese tem confiança média na viabilidade técnica e baixa na demanda recorrente.

A pessoa a conquistar é quem já mantém um repositório com testes, alterna entre assistentes e precisa avaliar uma mudança interrompida. O comprador potencial de uma oferta comercial ainda é desconhecido. A [descoberta](02-problem-discovery.md) documenta por que esse público é uma hipótese, e a [matriz competitiva](03-market-research.md) identifica substitutos.

## A decisão que a pessoa precisa tomar

Ao abrir uma tarefa interrompida, a pessoa deve conseguir escolher entre continuar, verificar novamente, pedir revisão ou descartar. A visão mínima deve responder, em linguagem de projeto, qual era o objetivo, quais arquivos mudaram, quais critérios foram testados, sobre qual estado, o que continua desconhecido e quem pode agir agora.

Exemplo hipotético de aceite. Uma correção de validação de formulário passa nos testes. Antes da revisão, outra sessão altera a mesma regra. A pessoa que chega precisa perceber que o resultado anterior perdeu validade, localizar o critério afetado e solicitar outra verificação. Mostrar a última execução em verde sem essa distinção reduz a confiança justamente no momento de maior valor.

## Escolhas e renúncias

| Investimento | Alternativa renunciada agora | Evidência e condição de revisão |
|---|---|---|
| Preservar configuração e tornar efeitos previsíveis na adoção e atualização | Expandir o número de ferramentas por padrão | [FND-M01](01-project-history.md). Retomar expansão quando houver paridade de instalação, recuperação e manutenção para as integrações existentes. |
| Mostrar primeiro uma tarefa e suas verificações | Exigir aprendizado de catálogo, perfis e modos antes do primeiro resultado | [EVD-M03](02-problem-discovery.md). Abrir seleção avançada quando houver uma decisão que a exija. |
| Reutilizar o histórico de execuções e verificações | Criar outro banco de memória ou outro orquestrador | [Proof Bundle](https://github.com/IAPro-Community/Orquestrador-Maestro/blob/ee00b86/runtime/resolution/evidence/proof-bundle.js). Verificar proveniência, atualidade e lacunas dos dados existentes primeiro. |
| Integrar o Nexus como cliente onde a tarefa pertencer ao Maestro | Replicar o ambiente de trabalho completo nas duas interfaces | [FND-M03](03-market-research.md). Mostrar o mesmo estado, a mesma autoridade de cancelamento e a mesma evidência nos dois clientes. |
| Manter execução assistida como opção | Promover autonomia prolongada ou economia generalizada | [Benchmark exploratório](../architecture/OMP_BENCHMARK.md) e [issue 67](https://github.com/IAPro-Community/Orquestrador-Maestro/issues/67). Medir custo por resultado aceito e recuperação antes de ampliar. |

## Divergências entre os pareceres

Os [cinco pareceres](evidence/pareceres-produto.md) discordam sobre o que merece recursos primeiro.

- **Confiabilidade ou descoberta.** O gerente de produto prioriza corrigir atualizações. A pesquisa questiona se há produto recorrente. Resolver os riscos de perda de trabalho da base existente enquanto se testa a demanda com um exemplo descartável. Segurança de atualização é obrigação de manutenção mesmo se o nicho mudar.
- **TUI ou integração invisível.** Adoção vê valor em uma interface guiada. Estratégia teme outra plataforma. Comparar o mesmo relatório via CLI e TUI, incluindo o custo de instalação do host. Preservar compatibilidade enquanto se mede a escolha na segunda tarefa.
- **Construir ou reutilizar.** A pesquisa de mercado sugere que um kit leve pode bastar. Manter o runtime como alternativa no piloto, contabilizando esforço de configuração, suporte e correção de falhas. Se a camada leve produzir o mesmo aceite correto, favorecer a opção mais simples.

## Distribuição e sustentabilidade

1. **Descoberta.** Uma demonstração reproduzível no portal e no README deve começar com a tarefa interrompida. Publicar também o caminho equivalente usando apenas Git e CI. Evitar promessas de economia sem comparação elegível.
2. **Ativação.** Permitir inspecionar um exemplo local antes de tocar perfis persistentes. Medir a primeira decisão correta de retomada, além do tempo de preparação. Um comando de instalação bem-sucedido é sinal técnico.
3. **Retorno.** Acompanhar projetos consentidos que concluem outra tarefa em ocasião distinta. Registrar o motivo de abandono. Não usar downloads ou contagem de comandos como substitutos de retenção.
4. **Sustentação.** Presumindo um mantenedor e colaboração pontual, exigir para cada integração um responsável, teste de compatibilidade, diagnóstico, procedimento de remoção e custo de manutenção observável. Priorizar contribuições de cenários reproduzíveis. Só considerar suporte pago ou certificação quando equipes demonstrarem necessidade e disposição de custeio. Não há previsão de receita fundamentada.

## Critério para continuar investindo

Comparar tarefas equivalentes com agente nativo, instruções mais Git e CI, e Maestro. Incluir trocas voluntárias e interrupções por erro. Avaliar a mesma revisão do código e o mesmo critério de aceite por avaliador independente. Medir tempo total da pessoa, retomadas incorretas, verificações vencidas aceitas, custo do modelo quando disponível e escolha espontânea posterior.

Se a melhora ocorrer apenas na revisão, concentrar o produto na verificação. Se a transferência ajudar só integradores, avaliar uma oferta de biblioteca e Bridge. Se a alternativa simples resolver o trabalho sem custo material adicional, reduzir o núcleo ao contrato e às ferramentas de preservação. A falta de demanda recorrente também pode justificar interromper investimento incremental no executor.
