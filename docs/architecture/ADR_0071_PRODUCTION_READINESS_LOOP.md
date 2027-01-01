# ADR-0071 — Production Readiness Loop sobre o `orchestrate`

- Status: aceito
- Data: 2027-01-01
- Relacionados: ADR-0067 (um único dono da continuação), ADR-0068, ADR-0069, ADR-0070 (meta-harness)

## Contexto

Levar um projeto até a produção exige várias tarefas em sequência: descobrir o estado atual, auditar, corrigir,
verificar, revisar e decidir se acabou. O Maestro já tem as peças de cada tarefa, mas nada que conduza o conjunto e
diga, com provas, se o projeto está pronto.

## Decisão

1. **Um driver fino, não um segundo orquestrador.** `runtime/production-readiness/` só decide qual é o próximo item e
   quando parar. Cada correção é uma sessão `orchestrate` comum (`runMode`), com plano, executor, testes e revisor.
   Cada auditoria é uma sessão somente leitura comum (`executeTaskSession` com `stopAfterPlan`).
2. **Entrada pela CLI existente:** `orchestrate --skill production-readiness-loop`. Não há comando `goal` na CLI, e
   criar um só para isto duplicaria o `orchestrate`.
3. **Estado na Missão que já existe.** O registro fica em `mission.metadata.readiness`; provas em `evidence`, pedidos a
   pessoas em `attention`, histórico em `events`. Quem já lê `missions.get` no bridge enxerga o andamento.
4. **O modelo só pode impedir, nunca aprovar.** `GO` exige todos os gates obrigatórios com prova no commit avaliado,
   nenhum achado bloqueante aberto e uma revisão independente desse mesmo commit. A opinião de um modelo abre ou
   mantém um achado; não transforma um gate em aprovado.
5. **Falta de prova não é reprovação nem aprovação.** Gate obrigatório sem verificador fica `unproven` e leva a
   `GO_CONDITIONAL`. Uma pessoa pode atestá-lo, e o atestado vale só para aquele commit. Gate que falhou não pode
   ser atestado.
   Uma limitação só deixa de bloquear quando uma pessoa a aceita com motivo; o veredito continua `GO_CONDITIONAL`, e
   recusar um plano não conta como aceitar o defeito.
6. **Resultado acumulado e revertível.** Cada item parte do último commit aceito. Se ele fizer falhar um gate que
   passava, o resultado do item é descartado e registrado como abordagem que falhou.
7. **Autonomia autorizada por missão.** Uma confirmação mostra modelos, limites e gates. Dentro dela o Maestro aprova
   planos sozinho, exceto os que tocam caminhos protegidos ou que pedem decisão humana. Nada é aplicado ao projeto,
   enviado ou publicado: o resultado final fica pendente em `orchestrate --review`.

## Estados

| Fase da skill | `mission.status` |
| --- | --- |
| DISCOVERING, RESEARCHING, AUDITING, PLANNING | `planning` |
| IMPLEMENTING, IMPROVING | `running` |
| VERIFYING, REVIEWING | `verifying` |
| BLOCKED, PAUSED | `blocked` |
| PRODUCTION_READY | `completed` |

O enum da Missão não muda, para preservar quem já o consome. A fase detalhada fica em `metadata.readiness.phase`.

## Alternativas descartadas

- **Novo scheduler com agentes paralelos.** Dois agentes escrevendo no mesmo projeto exigiriam resolver conflitos.
  Um escritor por vez é mais simples e é a regra atual.
- **Modo `MAESTRO_GOAL_LOOP=bounded`.** É a admissão durável de um DAG já aprovado. Aqui o trabalho é descoberto durante
  a execução, então não há DAG para aprovar no começo.
- **Skill só em texto.** Não sobrevive a reinício, não limita gasto e deixaria o próprio modelo declarar que terminou.
- **Nota geral de prontidão dada por um modelo.** Não é prova.

## Referências consultadas

- Anthropic, *Effective harnesses for long-running agents*: estado em arquivo e itens que começam como não concluídos.
- `frankbria/ralph-claude-code` e `lodekeeper/lodeloop`: interrupção por falta de progresso e por erro repetido.
- OpenSSF Scorecard e guias de *production readiness review*: poucos gates bloqueantes, automáticos e com prova.

Nenhum código foi copiado.

## Consequências

- Projetos sem verificadores de produto, interface ou operação terminam em `GO_CONDITIONAL`. Isso é proposital.
- Comandos de gate rodam código do projeto. Sem isolamento (`bubblewrap`, só Linux), a missão não começa, a menos que a
  configuração aceite o risco.
- O diff acumulado precisa caber no limite de aplicação do Maestro. Missões grandes devem ser divididas.
