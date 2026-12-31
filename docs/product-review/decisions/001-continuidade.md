# ADR-R01 · Uma leitura compartilhada do resultado

**Estado proposto para validação, sem alteração de contratos.** Decisão DEC-02. Relaciona INIT-01, INIT-02, INIT-06 e INIT-08.

## Contexto

A [sessão sem testes](../evidence/ux-terminal.md) e o [ensaio de escrita](../../product/REAL_PROVIDER_CERTIFICATION.md) permitem interpretações erradas do término. O [ADR de autoridade](../../adr/ADR-2026-11-01-maestro-ecosystem-authority.md) determina um responsável por execução. O [Nexus](../03-market-research.md) oferece funções próximas.

## Escolha

Interpretar o resultado no núcleo existente, projetando fatos separados sobre processo, efeito, verificação, validade e aceite. Uma transferência de contexto não delega posse da execução. Preservar o dono registrado. A CLI recebe primeiro a projeção local. Outros consumidores entram por capacidade negociada, sob demanda.

## Alternativas e consequências

Repetir regras em cada interface permite iniciar mais cedo, mas multiplica conflitos de aceite. Criar serviço compartilhado amplia despesas e expõe dados sem necessidade comprovada. Consumir unicamente a CI é preferível quando responde integralmente à tarefa e ao estado local. A proposta requer testes de compatibilidade e tem custo de manter semântica para registros legados.

## Revisão

Aceitar a decisão somente se EXP-02 demonstrar ganho frente a um relatório simples e o contrato satisfizer [SPEC-02](../specs/02-resultado.md). Reverter a apresentação anterior sem excluir artefatos. Reduzir a projeção a um link para a prova existente se ela for suficiente.
