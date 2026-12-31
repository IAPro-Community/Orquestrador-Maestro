# Integração com o Agent Hub do OMP (Fase 1)

**Versão do OMP homologada:** 19.8.2 (Bun ≥ 1.4.4). **Evidência:** `tests/e2e/omp-tui.e2e.test.js` (OMP real, modelo local que conta requisições) e `tests/omp-maestro-extension.test.js`.

## O que aparece no Hub

Cada estágio do Maestro (planejamento, implementação e revisão) vira um agente externo via `ctx.startAgent()`, sem segundo orquestrador:

| Campo do Hub | Origem |
| --- | --- |
| Nome / tipo | `maestro-plan` / `maestro:plan`, `maestro-implement` / `maestro:implement` |
| Harness e modelo solicitado | `provider/modelo` do perfil do Maestro |
| Sessão do Maestro | ID da sessão (nome da worktree) na descrição |
| Atividade atual | "planejamento em andamento" → "plan completed · modelo confirmado: …" → "verificação determinística em andamento" |
| Tempo de execução | calculado pelo próprio OMP |
| Cancelamento | `/jobs kill` ou abortar o agente no Hub aciona o cancelamento cooperativo do Maestro |
| Falhas e bloqueios | código Maestro (ex. `PLAN_NOT_APPROVED`, `MODEL_LOCK_MISMATCH`) no widget e na mensagem final |

**Modelo observado:** mostrado na atividade (`modelo confirmado: <id>` ou `modelo NÃO confirmado`), vindo do model lock do Maestro; nunca presumido.

## Decisão: o agente termina com `close()`, não com retorno

Medido na TUI real (OMP 19.8.2, modelo mock com contador):

| Forma de encerrar o agente | Requisições ao modelo do host |
| --- | --- |
| `run` resolve com o resultado (padrão do `startAgent`) | **+1 turno**: o OMP injeta `<system-notice>Background job … has completed. Resume your work…` com o resultado no contexto e o modelo responde |
| `input` retornando `{handled:true}` / `before_agent_start` | **não impedem**: a entrega não passa por esses eventos |
| `run` fica pendente e a extensão chama `started.close()` ao final do estágio | **0** |

Não existe opção pública em `startAgent` para entrega silenciosa. O `close()` está documentado ("um turno em andamento é cancelado, resultado descartado") e é a única saída suportada que evita a inferência. Por isso o Maestro Mode usa esse caminho.

## Limitações conhecidas (explícitas)

1. **Status no `/jobs`:** como o agente é encerrado por `close()`, o OMP o lista como `cancelled`, mesmo quando o estágio foi concluído. O resultado verdadeiro está na atividade, no widget e na mensagem `maestro-run`.
2. **Tokens, requisições, custo e progresso:** o Hub só soma números de mensagens de transcrição reais, e o Maestro **não escreve transcrição**; portanto os campos próprios do Hub ficam zerados, não estimados. Os tokens que o harness reporta (Claude: entrada/saída/cache; Codex: por turno) aparecem no texto de **atividade** do agente e no widget (`tokens reportados: entrada N · saída M`); sem relatório do harness, nada é exibido. Progresso percentual não existe.
3. **Resultado e plano não vão para o Hub:** o transcript é persistido pelo OMP; a tarefa e o plano ficam só no RunStore e nas worktrees do Maestro.
4. **Mensagens ao agente:** o agente recusa mensagens do operador (`onMessage` lança erro orientando a usar `/maestro-cancel`), porque o Maestro, não o Hub, controla o fluxo.
5. **Dependência de versão:** o contrato foi homologado só na 19.8.2. Upgrades do OMP exigem reexecutar a suíte e2e.
6. **Degradação:** sem `ctx.startAgent` (OMP antigo, sem job manager) ou se o OMP recusar o agente (limite de jobs), o fluxo segue normalmente só com widget e status.
