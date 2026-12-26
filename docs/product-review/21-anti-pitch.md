# 21 — O melhor argumento para não investir

A alternativa de referência custa pouco. Escreva o objetivo no PR, use instruções locais do agente, deixe a CI verificar o commit e repita um teste quando houver dúvida. Quem trabalha com uma única ferramenta talvez nunca tenha motivo para instalar o Maestro.

1. **Frequência incerta.** [Issues](01-project-history.md) mostram atrito de instalação. Uma base de incidentes de suporte não demonstra demanda por continuidade entre agentes.
2. **Substituição fácil.** [Ferramentas nativas e o próprio Nexus](03-market-research.md) cobrem parcelas relevantes. Um resumo textual é copiável e pode trazer informação velha com aparência de certeza.
3. **Custo antes do benefício.** A instalação observada alcança 14 perfis, altera ambiente e pode gerar um [backup recusado](evidence/rollback.md). A pessoa assume esse risco antes da primeira decisão útil.
4. **Responsabilidade sem controle integral.** O Maestro depende do comportamento, autorização, formatos e quotas de executores externos. [O encerramento do worker](../product/REAL_PROVIDER_CERTIFICATION.md) pode deixar trabalho em curso.
5. **Pior economia em tarefas comuns.** O [ensaio pequeno](11-performance-costs.md) não garante retorno de um segundo modelo. Suporte a várias ferramentas compete com tempo de pesquisa e recuperação.
6. **Risco da nova proposta.** Se o solicitante precisa definir critérios, explicar contexto e revisar a prova, talvez já tenha feito quase todo o trabalho que justificaria o produto.

## Decisão de recusa

Recusar uma reescrita, infraestrutura multiusuário e nova rodada de integrações. Se [EXP-01 e EXP-02](19-validation-strategy.md) não encontrarem vantagem recorrente sobre Git e CI, limitar investimento à manutenção responsável, disponibilizar as convenções reutilizáveis e planejar descontinuação das superfícies sem consumidores. Se houver ganho apenas com um cliente, integrar o recurso onde os usuários já trabalham.

O argumento favorável à continuação é econômico e limitado. O custo de testar essa hipótese com a base atual é menor que o de construir a plataforma imaginada. É suficiente para uma rodada de validação, insuficiente para expansão.
