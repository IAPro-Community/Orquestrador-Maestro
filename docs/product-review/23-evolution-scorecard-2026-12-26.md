# 23 — Scorecard de evolução — 26/12/2026

Corte local após a auditoria e implementação da rodada de evolução. A referência continua sendo o produto acessível e testável neste repositório; capacidades experimentais não recebem nota como release homologada.

| Dimensão | Nota | Evidência exercida nesta rodada | Limite para avançar |
|---|---:|---|---|
| Conclusão de tarefas | 6/10 | Suítes de aplicação, preparação de Run, revisão, routing, contexto e resolução passaram em execução local | Falta homologação com providers reais e tarefas longas pareadas |
| Qualidade funcional | 6/10 | `validate.js`, `validate-public.ps1`, `validate-git-paths.js`, `check-memory-contract.js` e `tsc --noEmit` passaram | Evidência real A/B/C/D ainda não executada neste host |
| Taxa de regressão | 8/10 | Fatias de aplicação/roteamento/contexto, benchmark, orquestração/CLI, resolução, memória/contexto e worker/goal passaram; a suíte completa local foi revalidada no corte final | Revisão independente e homologação com providers reais |
| Qualidade de planejamento | 6/10 | Context contract, routing strategy, discovery e resolução possuem testes determinísticos | Falta medir planos em cenários pareados |
| Precisão de roteamento | 6/10 | Recomendação separa histórico observado de catálogo; fallback explícito e fail-closed testados; falhas observadas não contam como validação; feedback project-scoped é lido pelo discovery e route explain | Amostras reais por tarefa/modelo e label de match observado ainda insuficientes |
| Consumo de tokens | 4/10 | Telemetria provider-reported completa e contexto bounded implementados; ausentes não viram zero | Sem medição provider-reported de pares reais N>=20 |
| Custo por tarefa validada | N/A | Não há fonte de preço confiável nem pares reais nesta rodada | Medir com pricing versionado e tarefas validadas |
| Latência | N/A | Tempo de testes é evidência de execução local, não de tarefa | Medir em host dedicado com carga comparável |
| Tentativas e recuperação | 6/10 | Plano de retomada advisory provider-aware; checkpoint resume testado | Retomar execução real interrompida em provider real |
| Intervenção humana | 6/10 | Human gates preservados; política automática de roteamento permanece off | Medir intervenções em cenários reais |
| Eficiência de contexto | 6/10 | Context Capsule bounded, Context Ledger deduplicado e proveniência testados | Comparar consumo direto vs orquestrado com providers reais |
| Recuperação após falhas | 6/10 | Handoff, lease/fencing e estados terminais cobertos por testes existentes e novos | Teste real de interrupção e retorno em workspace isolado |
| Confiabilidade dos adaptadores | 6/10 | Capabilities de sessão declaradas e testadas sem claim de model lock | Homologação real Linux/Windows/macOS e providers instalados |
| Compatibilidade entre harnesses | 5/10 | Contratos e adapter declarations testados; provider shim não é homologação | Matriz de providers reais e smoke por host |
| Manutenibilidade | 6/10 | Novos contratos pequenos, documentados e cobertos por testes focados | Suíte completa em ambiente dedicado e revisão independente |
| Experiência de uso | 5/10 | `route explain` expõe racional e alternativas no CLI | Validar fluxo interativo com usuário real |

## Bloqueios residuais

1. Homologação com providers reais, contas, cotas e tarefas longas não foi executada; nenhum número de performance de marketplace foi inventado.
2. `resolution enforce`, promoção automática de política e autonomia de Goal Loop continuam explicitamente gated.
3. O benchmark real A/B/C/D exige execução pareada com providers reais, versionamento de modelo/harness e tokens provider-reported; os resultados descritivos unitários não são promoção.

## Rodada complementar de robustez

- Evidência de routing agora combina resumos duplicados por provider/modelo sem last-wins e rejeita `projectId` inseguro no caminho de evidências.
- Benchmark attribution só aceita provider declarado; arms A/B/C/D só são comparáveis quando há cenários compartilhados.
- `tokenEfficiency` trata tokens provider-reported zerados como desconhecidos; deduplicação do ledger não confunde eviction de budget; `run report` expõe ledger bytes/dedup e usa a última tentativa com decisão; checkpoints sanitizam `filesChanged` e preservam budget zero. Roteamento agora explicita também `missingCapabilities` sem alegar capacidade ausente.
- Goal Loop valida decisões lidas, vinculação de Runs preservados e histórico estrito à cadeia de correção; evidências de routing/contexto distinguem `tokenSource` sem converter tokens estimados em medição.
## Rodada de integração benchmark → roteamento (continuação)

- `selectModel` e roteamento por evidência passaram a falhar fechado para alvo explícito e provider explícito sem candidato elegível, sem cair no fallback legado do `MODEL_MATRIX`; a explicação do discovery fica vinculada ao modelo realmente escolhido.
- `route explain` e `orchestrate` aceitam `--benchmark-evidence PATH` com loader sanitizado e bounded (2 MiB/200 reports) para alimentar recomendações com relatórios do Benchmark Harness sem carregar saída bruta ou segredos.
- `gatherPreflight` limita leitura de `package.json`, `AGENTS.md` e arquivos `DEV/` e rejeita symlinks que escapem da raiz do projeto; Context Brief mantém `maxBuffer` explícito. Context Brief também limita fontes Markdown a 512 KiB e travessia a 4096 entradas/256 arquivos, mantendo o conteúdo válido dentro do orçamento de saída.
- Regra determinística `deny:destructive-rm` passou a cobrir flags separadas (`rm -r -f /`), múltiplos alvos incluindo raiz (`rm -rf src /`) e `--no-preserve-root`, mantendo a allowlist de diretórios temporários.
- Evidência de benchmark no roteamento só conta como amostra validada quando `validation.passed === true`; aceitação sem validação reduz a taxa de sucesso em vez de inflar o histórico.
- Context Ledger ganhou limites explícitos (`maxEntries`/`maxBytes`) com motivo de descarte (`entry-limit`/`byte-limit`); o Context Engine só contabiliza deduplicação real, sem confundir entrada descartada por limite com duplicata. Tokenização do ranker semântico é limitada a 4096 tokens.
- Model catalog rejeita `models.json` simbólico/acima de 256 KiB, limita listagens a 128 modelos por provider e trata saída malformada do Codex/OpenCode sem lançar; Context Capsule sanitiza caracteres de controle em chave/intenção.
- Endurecimento contínuo adicional: `buildContext` valida orçamento inteiro positivo e modo de resolução antes da descoberta; SkillRouterV3/IntentRouter/RoutingStrategy/ModelRouter aceitam entradas malformadas sem lançar e normalizam listas; benchmark evidence exige `accepted && validation.passed && publicClaimEligible`; checkpoints limitam listas e serializam campos sanitizados no prompt; loader de benchmark tolera root ausente e ignora symlinks.
- Segurança de arquivos locais: `profiles`, `interaction-state`, `orchestration-settings`, `task-session`, `package.json` de project-brief e `context-brief` rejeitam symlinks/ToCTOU e limitam leitura; `routing-signals` limita arquivos alterados a 500 e tolera shapes inválidos; `provider-checkpoint` limita serialização do prompt.
- Detecção real no host Linux atual (sem chamar modelos): `maestro-cli --version` e `orquestrador-maestro --version` retornam 1.5.0; `maestro-cli doctor --json` retorna `ok: true` no ambiente local. Nenhum provedor pago foi chamado nesta rodada; o inventário detalhado de contas/versões não é publicado.
- `sessionUsage.addUsage` mantém custo desconhecido como `null` quando qualquer lado não reporta custo; topologia de agentes não classifica `agent.started` como falha e preserva desfecho terminal contra eventos `agent.update` fora de ordem; detecção de stack em routing ignora symlink externo e degrada em diretório ausente.
- Discovery ignora modelos observados que não estão mais no catálogo ofertado, mantendo a explicação de roteamento vinculada ao perfil emitido; evidência de run-store só aceita `modelLock.verified` com exatamente um modelo observado.
- Parsers de uso dos providers (Codex, Claude, OpenCode, Agy) corrigiram precedência que descartava o modelo observado no evento e podia vazar `default` como se fosse modelo; telemetria agora preserva o evento e mantém o fallback apenas quando não há modelo observado. Ledger de routing e arquivo de evidências ganharam leitura bounded (tail 2 MiB / evidência 2 MiB). `cognitiveTelemetry` agora preserva `costUSD`/`costSource` reportados pelo provider (somando review somente quando ambos os custos são conhecidos), alimentando `usage --json`, routing e Goal Loop sem derivar preço de tokens.

- Cópia compilada obsoleta do gate de claim do Benchmark Harness foi removida; `context-contract` tests agora executam o caso de zero tokens como teste de topo.
- Interação/durabilidade: `go` valida `--max-parallel` e registra interrupção terminal; `LaneExecutor` reage a `AbortSignal`; cancelamento impede handoff automático e alcança verificação/review; adapters sem resume rejeitam sessão com `SESSION_RESUME_UNSUPPORTED`; model lock Claude exige âncora de sessão.
- Feedback de routing de execuções em worktree é persistido no root canônico do projeto, mantendo o escopo do ledger consistente entre `run` e `route explain`. O `orchestrate` passa `routingRoot` explicitamente para discovery, mantendo a leitura do histórico de projeto separada do root de configuração de modelos. Modelo explícito sem provider agora falha fechado quando há múltiplos providers com o mesmo ID.
- Persistência durável endurecida: decisões Goal lidas do disco passam por validação e rejeitam duplicidade/ambiguidade; `goalChain` rejeita cadeia acima do limite de 7 links (original + 6 correções) em vez de truncar; `run report` não aceita decisões duplicadas nem custos não numéricos; `--max-parallel` valida inteiro entre 1 e 16 (sem aceitar `1x`) e `LaneExecutor` aplica o mesmo limite.
- Roteamento por evidência agora exige model lock verificado para `routingObservation.match`, `routeOutcome.matched` e evidência validada; telemetria de modelo sem verificação permanece observação, nunca vira match. Feedback ledger e discovery rejeitam `modelVerified: false` como prova.
- `run report` passou a expor plano advisory de retomada quando existe checkpoint de handoff persistido (artefato `CHECKPOINT`), com arquivos sanitizados e sem autorizar dispatch automático. `--max-parallel` é validado antes da criação de sessão/missão.
- Amostra validada de roteamento agora exige model lock verificado e Resolution validada; histórico do benchmark só calcula deltas entre armas com cenário/modelo/driver compartilhados; custo Goal acumulado preserva `mixed`/basis anterior; `projectId` com segmento `.`/`..` é rejeitado no ledger de routing; crash do provider grava observação `failed` sem alegar match; Context Capsule e Context Ledger têm limites e serialização endurecidos; alvo explícito sem provider disponível falha fechado. Capacidades declaradas no catálogo voltam a pontuar o roteamento (`missingCapabilities` deixa de reportar falsos negativos) e estatísticas observadas são mescladas também para modelos fora do catálogo antes da escolha; `sessionCapabilities.explicitModelSelection` passa a exigir ambos os métodos de certificação (`supportsExplicitModelLock` e `observeModelLock`), alinhado à admissão durável; `--interval`/`--concurrency` do worker rejeitam notação numérica não inteira.

## Rodada adicional de hardening de evidência e contexto

- Ledger de routing e evidências de projeto rejeitam symlinks em arquivo e em cada componente de diretório (`.orquestrador`, `routing`, `projectId`) e abrem com `lstat` + `O_NOFOLLOW`, evitando leitura/append fora do projeto.
- Replay de linha agregada do ledger não inventa `tokenOutput: 0` nem `usageComplete: true`; preserva apenas o total derivado observado, sem converter estimativa em contagem completa.
- Context Engine limita `maxEntries` do ledger a 4096 mesmo quando a seleção orçada excede esse total; benchmark evidence loader aceita raiz simbólica e diretórios simbólicos como vazios.
- Teste CLI de `route explain` deixou de estar aninhado em outro teste, mantendo os dois casos independentes.
- Verificação desta rodada: `validate.js`, `validate-public.ps1`, `test-smoke.js` (5/5), `validate-git-paths.js`, `check-memory-contract.js`, `bench:typecheck`, `bench:test` e `git diff --check` passaram. A suíte completa serial local foi revalidada no corte final. A primeira execução completa encontrou 2 falhas reais; `proposal-validator` passou a aceitar tanto `type: "FACT"` (contrato legado) quanto `kind: "FACT"` (Context Engine) e o teste E2E do Agent Hub passou a aguardar o diálogo `Background Jobs` antes de assertar, eliminando a leitura antecipada da tela.

## Auditoria dos PRs Dependabot (#122–#127)

- **#122** (`github/codeql-action/analyze` 4.39.5 → 4.39.7): falha real de configuração; o workflow mantém `init` em 4.39.5 e o job exige a mesma versão em todos os steps do CodeQL. Não é obsoleto; a correção é atualizar `init` e `analyze` juntos e agrupar esses updates no Dependabot.
- **#123** (`actions/upload-pages-artifact` 5.0.0 → 5.0.1): todos os checks verdes; PR válido e pendente de autorização para integração.
- **#124/#125** (TypeScript 7.1.2 no `benchmark-harness` e na raiz): falham `Validate Benchmarks` / `Benchmark smoke`; não há evidência de resolução ou obsolescência, permanecem bloqueados até atualização coordenada e compatível.
- **#126** (`@types/node` no `benchmark-harness`): já fechado por conflito.
- **#127** (`tsx` 4.23.15 → 4.23.16): checks verdes exceto macOS cancelado; PR válido e pendente de autorização.
- Nenhum PR aberto foi fechado nesta rodada: não há resolução/obsolescência comprovada contra `main`, e mutações remotas de PR exigem autorização explícita.

## Continuation — INIT-07 (consentimento de telemetria)

- `cli/commands/ops.js` passou a habilitar transporte somente com `consentVersion` atual e `enabled === true`; configuração parcial, `enabled` não booleano, versão vencida ou ausente e desativação por ambiente não enviam eventos.
- `tests/telemetry.test.js` cobre configuração parcial, tipo inválido, consentimento vencido, `telemetry disable`, reabilitação e `ORQUESTRADOR_MAESTRO_TELEMETRY=0`; o payload mínimo existente continua validado.
- Verificação: `node --test tests/telemetry.test.js` passou (5 testes), incluindo servidor HTTP local sem requisições nos casos negados.

## Continuation — INIT-02 (aplicação e reversão)

- `applyChange` retorna `undoAvailable`; `settleResult`, chat nativo e extensão OMP propagam o estado. Quando o registro `last-apply.json` não pode ser gravado, a aplicação continua, mas a interface avisa que a reversão automática está indisponível e exige inspeção manual; nunca anuncia um undo antigo.
- Testes adicionados/ajustados em `tests/interaction-safety.test.js`, `tests/cli-chat.test.js` e `tests/omp-conversation.test.js` cobrem sucesso, falha de escrita do registro e mensagem OMP. Focado: `node --test tests/interaction-safety.test.js tests/cli-chat.test.js tests/session-unverified.test.js` (49 pass, 2 skip) e `node --test tests/omp-conversation.test.js` (21 pass).

## Continuation — DAG workspace isolation

- `LaneExecutor` passou a serializar tarefas independentes que compartilham o mesmo workspace (incluindo o workspace padrão resolvido pela missão) e a permitir concorrência apenas entre workspaces distintos; caminhos são canonicalizados, `workspacePath` explícito é encaminhado ao Run e o lock é liberado em `finally`.
- Testes: `node --test runtime/planner/__tests__/lane-executor-outcome.test.js tests/m3-acceptance-scenarios.test.js tests/r3-integration-gate.test.js tests/governance-hardening.test.js` passou (25 testes), cobrindo serialização no workspace padrão, concorrência em worktrees distintos e colisão entre workspace implícito e explícito.

## Continuation — durable parallel DAG lanes

- O supervisor durável passou a executar em paralelo tarefas independentes em worktrees distintos (até cinco lanes), mantendo cadeias de dependência e tarefas no mesmo worktree serializadas. Falha, timeout ou bloqueio continua atingindo apenas descendentes; tarefas independentes já em andamento terminam.
- Cancelamento sinaliza todas as lanes ativas; com tarefa pendente não despachada, a submissão permanece `CANCEL_REQUESTED` em vez de fabricar um terminal. O ledger mantém um `preparedRunId` por bind e consome cada binding antes de iniciar a próxima lane, preservando a validação de proveniência.
- Testes adicionados em `runtime/runs/__tests__/submission-worker.test.js`: concorrência real de duas lanes, dependente aguardando ambas, falha independente sem cancelar irmã e cancelamento paralelo sem terminal fabricado.
- Verificação: `node --test runtime/runs/__tests__/submission-worker.test.js` passou (29 testes, 4 novos); a suíte durável agrupada (`submission-worker`, `submission-supervisor`, `application-submission-ports`, `submission-admission`, `executable-submission`, `goal-loop-driver`) passou com 81 testes; `node --test tests/cli-durable-worker-e2e.test.js tests/goal-coexistence-scenarios.test.js` passou (5 testes). `validate.js`, `validate-public.ps1`, `validate-git-paths.js`, `check-memory-contract.js` e `git diff --check` passaram.
- Novo teste cobre Goal Loop sobre DAG paralelo: lane validada é preservada em `correction.preserved`, apenas a lane falha é reexecutada em seu worktree, e a decisão final é `PASS`.

## Continuation — multi-task usage and documentation site

- `runtime/bridge/submission-status.js` passou a agregar `usage` dos Runs vinculados em `runId` e `taskRuns` para submissões multi-tarefa. Cada campo só é somado quando medido em todos os Runs; qualquer Run sem telemetria medida omite `usage` inteiro. `durationMs` é a soma das durações dos Runs, não latência de parede.
- Documentação atualizada em `docs/architecture/DURABLE_RUN_ADMISSION.md` e `docs/architecture/MAESTRO_INTEGRATION_API.md`; teste novo cobre soma completa, omissão com Run sem medição e campos parcialmente medidos.
- `list`/`poll` usam uma única leitura em lote (`listRuns`) para montar o mapa de Runs quando o store oferece o método, evitando leituras repetidas por tarefa; sem `listRuns`, o fallback usa `getRun` sequencial e falha fechado se faltar Run.
- Verificação: `node --test runtime/bridge/__tests__/submission-status.test.js runtime/bridge/__tests__/submission-poll.test.js runtime/bridge/__tests__/cli-submissions-real-stdio.test.js` passou (12 testes); `validate.js`, `validate-git-paths.js`, `check-memory-contract.js` e `git diff --check` passaram.
- Site: `npm ci --no-audit --no-fund` e `npm run build` em `site/` passaram; 82 skills, 226 documentos e 13 cenários gerados; `postbuild` `tests/doc-routes.test.mjs` passou (4 testes). Nenhum arquivo rastreado do site foi alterado.
- Suíte completa (`npm test`) concluída com exit 0 no corte local; contagens intermediárias foram consolidadas no resultado final.

## Continuation — run report DAG projection

- `runtime/runs/run-report.js` agora inclui uma projeção `dag` bounded e sanitizada quando o Run pertence a submissão manifest-bound com mais de uma tarefa: resolve cada tarefa de `taskRuns` e `correction.preserved`, lê o Run de cada tarefa, verificação e contagem de provas `DETERMINISTIC_VERIFIED` vinculadas. Run preservado ausente é `missing`, tarefa sem binding é `not_dispatched`; nenhum comando, prompt ou saída bruta é incluído. Submissão de tarefa única mantém o formato legado sem `dag`.
- A projeção também emite blockers explícitos para tarefa não concluída, verificação incompleta, Resolution não validada e prova determinística ausente em qualquer tarefa concluída; `assessment` não pode ficar `RECORDED_VALIDATION` silenciosamente pelo primeiro Run.
- Teste novo em `runtime/runs/__tests__/run-report.test.js` cobre DAG com tarefa completada, falha, preservada ausente, verificação/Resolution falhas, prova ausente e redação de saída sensível.
- Verificação: `node --test runtime/runs/__tests__/run-report.test.js` passou (6 testes); suíte durável agrupada executada em continuação e `validate.js`, `validate-git-paths.js`, `check-memory-contract.js`, `git diff --check` passaram.
- Suíte completa (`npm test`) após a projeção DAG: exit 0 no corte local; contagens intermediárias consolidadas no resultado final.
- Bloqueios residuais inalterados: homologação com CLIs/contas/cotas reais, Windows/macOS, dois hosts e benchmark A/B/C/D pareado. Nenhum número de desempenho ou custo foi inventado.

## Continuation — Bridge task status and evidence hardening

- `runtime/bridge/submission-status.js` passou a expor um campo opcional `tasks` nas projeções `runs.submissions.list/get/poll/cancel` quando há bindings por tarefa (`taskRuns` e/ou `correction.preserved`): até 32 entradas ordenadas por `taskId` com `runId`, `preserved` e status persistido (`missing`/`unknown` quando não comprovado). A leitura em lote de Runs agora recebe `projectId`; bindings inválidos são ignorados e o campo é omitido sem leitor de Runs.
- `runtime/runs/goal-loop-driver.js` passou a rejeitar decisões Goal persistidas com listas duplicadas, acima de 32 tarefas, com `affected ∩ preserved ≠ ∅` ou, em `CORRECTIVE_REVIEW`, `failed ⊄ affected`. O `routing-strategy.js` normaliza estatísticas observadas malformadas antes do score e projeta apenas campos de evidência conhecidos; o `sanitizeRunsForHistory` do Benchmark Harness aplica allowlist a `validation`, `resolution`, `toolUsage` e nomes de ambiente.
- Verificação desta continuação: `node --test runtime/bridge/__tests__/submission-status.test.js runtime/bridge/__tests__/submission-poll.test.js runtime/bridge/__tests__/cli-submissions-real-stdio.test.js runtime/bridge/__tests__/cli-real-stdio-contract.test.js` (13), `node --test runtime/runs/__tests__/goal-loop-driver.test.js` (13), `node --test runtime/planner/__tests__/routing-strategy.test.js tests/router-v3-cli.test.js tests/route-explain-benchmark-evidence.test.js tests/orchestrator-discovery.test.js` (56), `npm run bench:typecheck` e `node --import tsx --test benchmark-harness/tests/metrics/history.test.ts` (10) passaram; `node --test runtime/verification/__tests__/engine.test.js tests/interaction-safety.test.js` passou (44 pass, 1 skip). `validate.js`, `validate-git-paths.js`, `check-memory-contract.js` e `git diff --check` passaram.
- Bloqueios residuais inalterados: homologação real com providers/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado seguem externos ou dependem de autorização/ambiente; nenhum número foi inventado.


## Continuation — approval receipt binding and cancellation precedence

- `createTrustedApprovalVerifier` passou a comparar os digests de tarefa do recibo (`taskId`, `promptDigest`, `acceptanceDigest`) com `subject.executableTasks`; o supervisor durável envia `executableTasks` derivadas do manifesto validado nas rechecagens antes do dispatch. Um recibo com tarefa divergente deixa de ser aceito mesmo com manifesto/plano/artefato/projeto corretos.
- `runtime/verification/engine.js` corrigiu a corrida entre cancelamento e timeout: depois de abortar, um timeout posterior não marca `timedOut` nem rearma timers; o check permanece `VERIFICATION_CANCELLED`.
- `runtime/providers/process-execution.js` aplicou a mesma precedência: cancelamento anterior prevalece sobre timeout posterior e timeout anterior não é sobrescrito por cancelamento tardio.
- `runtime/runs/submission-admission.js` passou a rejeitar `preserved`/`feedbackRuns` como arrays e mapas acima do limite de 32 tarefas, congelando o binding normalizado; entradas fora do schema deixam de entrar no `requestDigest`.
- `runtime/runs/submission-worker.js` resolve o `projectId` pelo root físico e filtra submissões pendentes, decisões de Goal e recuperação ao projeto do worker; em store compartilhado, um worker não reivindica nem avalia trabalho de outro projeto.
- `runtime/runs/goal-loop-policy.js` passou a tratar erro de falha não-string como não corrigível no caminho `bounded`, evitando exceção e falhando fechado.
- `runtime/context/context-ledger.js` passou a limitar metadados (`key` 256, `kind` 64, `source` 512 caracteres), impedindo que entradas pequenas carreguem metadados ilimitados no snapshot.
- `runtime/planner/reuse-discovery.js` ampliou a descoberta bounded para exports Python (`def`/`class`), Go (`func`) e Rust (`pub fn/struct/enum/trait/mod`) e raízes `lib`, `internal`, `pkg` e `cmd`, mantendo o resultado como candidato não verificado.
- `runtime/verification/engine.js` e `MaestroApplication.inferProjectVerification` passaram a inferir comandos bounded para Maven, Gradle, Python/pytest, Go e Cargo quando não há scripts Node, usando marcadores regulares e configurações já cobertas pelo `verifierConfigSnapshot`.
- `MaestroApplication.inferProjectVerification` passou a rejeitar `package.json` simbólico, diretório ou acima de 1 MiB antes de ler scripts, caindo para marcadores regulares.
- Verificação: `node --test runtime/runs/__tests__/executable-submission.test.js runtime/runs/__tests__/submission-supervisor.test.js runtime/runs/__tests__/manifest-admission.test.js` (16 pass); `node --test tests/cli-durable-worker-e2e.test.js` (3 pass); `node --test runtime/verification/__tests__/engine.test.js runtime/application/__tests__/maestro-application.test.js` (30 pass); `node --test runtime/providers/__tests__/process-hardening.test.js runtime/providers/__tests__/adapters.test.js` (13 pass); `node --test runtime/runs/__tests__/submission-admission.test.js runtime/runs/__tests__/goal-loop-driver.test.js` (26 pass); `node --test runtime/runs/__tests__/submission-worker.test.js` (30 pass, incluindo isolamento de projeto em store compartilhado); `node --test runtime/runs/__tests__/goal-loop-policy.test.js` (9 pass); `node --test runtime/context/__tests__/context-ledger.test.js runtime/context/__tests__/context-capsule.test.js` (8 pass); `node --test runtime/planner/__tests__/reuse-discovery.test.js runtime/planner/__tests__/context-preflight-stack-signals.test.js` (8 pass); `validate.js`, `validate-git-paths.js`, `check-memory-contract.js`, `test-smoke.js` (5/5) e `git diff --check` passaram.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — evidence summary and bounded evidence discovery

- `providerSummary` passou a usar a mesma regra de validação de `summarizeEvidence`: benchmark só valida com `verified === true` (resultado aceito e `validation.passed` + `publicClaimEligible`) e RunStore exige `verified` e `resolutionValidated`; entradas malformadas são ignoradas e falhas bloqueadas contam como falha.
- O loader de `benchmark evidence` agora captura erro de leitura de diretório, retorna lista vazia em vez de lançar e limita a varredura a 4096 entradas ordenadas.
- `describeProject` exibe os checks inferidos mesmo quando `package.json` é inválido, sem esconder o aviso do manifesto.
- Verificação: `node --test runtime/planner/__tests__/routing-strategy.test.js runtime/planner/__tests__/benchmark-routing-evidence.test.js tests/orchestrator-discovery.test.js tests/interaction-safety.test.js` (90 pass, 1 skip, 0 fail); `node --test runtime/application/__tests__/maestro-application.test.js runtime/verification/__tests__/engine.test.js` (30 pass); `validate.js`, `validate-git-paths.js`, `check-memory-contract.js`, `test-smoke.js` (5/5) e `git diff --check` passaram.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — verified model lock labels

- `verifiedLockedModel` centralizou a validação do model lock: exige exatamente uma observação de modelo string não vazia; observações malformadas não tornam o Run verificado nem contaminam `routingObservation`.
- `collectEvidence` normaliza provider/model de RunStore e benchmark, ignorando labels não-string ou vazios.
- Teste novo em `runtime/planner/__tests__/routing-strategy.test.js` cobre lock com observação `{}` e confirma fallback não verificado.
- Verificação: `node --test runtime/application/__tests__/routing-observation.test.js tests/route-explain-benchmark-evidence.test.js tests/cli-orchestrate-benchmark-evidence.test.js runtime/planner/__tests__/routing-strategy.test.js runtime/planner/__tests__/benchmark-routing-evidence.test.js` (44 pass); gates públicos (`validate.js`, `validate-git-paths.js`, `check-memory-contract.js`, `test-smoke.js` 5/5, `git diff --check`) executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — benchmark token delta trust

- `benchmark-harness/src/metrics/history.ts` passou a calcular `trustedMedianTokens` a partir apenas de amostras provider-reported exact ou opencode-native exact/reliable; `medianTokenDelta` usa essa mediana e fica `null` quando um dos lados não tem amostra confiável, mantendo `medianTokens` descritivo para todas as amostras.
- Teste novo em `benchmark-harness/tests/metrics/history.test.ts` cobre histórico trusted contra atual estimado e confirma delta de tokens ausente sem bloquear o delta de aceitação.
- Verificação: `npm run bench:typecheck` e `npm run bench:test` (228 testes, 227 pass, 1 skip, 0 fail) passaram; gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — run report malformed store tolerance

- `runtime/runs/run-report.js` passou a normalizar `listVerifications`, `listEvidence`, `listRunSubmissions` e `listGoalLoopDecisions` para arrays, filtrar linhas de submissão nulas, validar `checks` como array e ignorar `taskRuns`/`preserved` em formato de array; relatórios read-only não quebram com dados persistidos malformados.
- Teste novo em `runtime/runs/__tests__/run-report.test.js` cobre store com coleções inválidas, `checks` objeto, submissão nula e `taskRuns` array.
- Verificação: `node --test runtime/runs/__tests__/run-report.test.js` (7 pass); `tests/merge-blocker-regression.test.js` (38 pass) e `scripts/test-smoke.js` (5/5) após substituir o PID fixo `999999` por PID verificado como morto nos testes de lock; gates públicos executados após a rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — bridge submission reader malformed collections

- `runtime/bridge/submission-status.js` passou a validar arrays de `listProjects`, `listRunSubmissions` e `listRuns`, ignorar linhas nulas/não-objetos, filtrar runs sem ID válido e tratar retornos não-objeto de `getRunSubmission`/cancelamento como ausência/erro seguro.
- Teste novo em `runtime/bridge/__tests__/submission-status.test.js` cobre projeto malformado, submissões malformadas em list/poll e linhas mistas.
- Verificação: `node --test runtime/bridge/__tests__/submission-status.test.js runtime/bridge/__tests__/submission-poll.test.js runtime/bridge/__tests__/cli-submissions-real-stdio.test.js` (13 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — routing stack markers reject symlinks

- `runtime/planner/routing-signals.js` passou a usar `lstat` para todos os marcadores de stack e diretórios de CI/Kubernetes, rejeitando arquivos e diretórios simbólicos; `readJson` também rejeita `package.json` simbólico antes de resolver o realpath.
- Teste em `runtime/planner/__tests__/routing-signals.test.js` ampliado para `go.mod` e `.github/workflows` simbólicos externos.
- Verificação: `node --test runtime/planner/__tests__/routing-signals.test.js` (8 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — discovery malformed RunStore history

- `runtime/interaction/orchestrator-discovery.js` passou a aceitar apenas arrays de `store.listRuns`, evitando exceção quando o histórico vem malformado e mantendo o fallback de evidências.
- Teste novo em `tests/orchestrator-discovery.test.js` cobre histórico de RunStore não-array com histórico de evidências válido.
- Verificação: `node --test tests/orchestrator-discovery.test.js` (18 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — full suite attempt and temp storage recovery

- `npm test` foi executado na árvore atual e terminou com falha ambiental `ENOSPC` em `/tmp` (tmpfs com 1.048.576 inodes; 831.877 em uso), não por asserção de comportamento; o teste de worker ficou sem inodes ao criar `maestro-worker-e2e-*`.
- Foram removidos apenas diretórios temporários de teste do Maestro (`/tmp/maestro-*`, `/tmp/orquestrador-*`, `/tmp/merge-blocker-*`), liberando ~204 mil inodes. Após a limpeza, `node scripts/test-smoke.js` passou 5/5.
- A suíte completa foi reexecutada com `TMPDIR` em disco (não tmpfs) e terminou com exit 0 no corte local; contagens intermediárias consolidadas no resultado final. O `JsonFileRunStore` também passou a remover o lock recém-criado quando a escrita dos metadados falha.

## Continuation — RunStore lock cleanup on metadata write failure

- `runtime/store/json-file-run-store.js` passou a fechar o handle e remover o lock recém-criado quando a escrita dos metadados falha; um erro de disco não deixa mais um `.lock` vazio que exigiria recuperação manual.
- Teste novo em `runtime/store/__tests__/json-file-run-store.test.js` simula `ENOSPC` na escrita do lock e verifica que o arquivo não permanece.
- Verificação: `node --test runtime/store/__tests__/json-file-run-store.test.js` (13 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — context fallback evidence IDs

- `runtime/context/context-engine.js` passou a calcular o ID de evidência também para itens reintroduzidos pelo fallback sem `context.brief`, mantendo `evidenceRanking.actualContextIds` alinhado ao contexto efetivamente selecionado.
- Teste novo em `tests/context-engine.test.js` cobre fallback com `devstate` coberto pelo brief e confirma `actualContextIds.length === items.length`.
- Verificação: `node --test tests/context-engine.test.js` (17 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — authority coverage symlink and bounds

- `runtime/resolution/context-experiment.js` passou a validar cada arquivo de autoridade com `lstat`, realpath contido na raiz, tamanho máximo de 2 MiB e leitura direta do caminho real; arquivos simbólicos ou externos deixam de entrar na lista de autoridades obrigatórias.
- Teste novo em `tests/context-engine.test.js` cobre `DEV/HANDOFF.md` simbólico apontando para fora do projeto.
- Verificação: `node --test tests/context-engine.test.js` (18 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — bounded context signals and ranker policy normalization

- `runtime/resolution/evidence/signal-extractor.js` passou a limitar a tokenização a 4096 tokens e a serialização de valores a 2000 caracteres (incluindo fallback seguro para valores circulares), evitando custo linear ilimitado em itens grandes.
- `runtime/resolution/evidence-ranker.js` passou a sanitizar pesos, `tokenScale`, `minimumPriorityScore` e `maxCandidates` malformados, caindo para os defaults em vez de gerar `NaN` ou seleção vazia.
- Teste novo em `runtime/resolution/__tests__/adaptive-resolution.test.js` cobre política malformada e valor de 5 MB.
- Verificação: `node --test runtime/resolution/__tests__/adaptive-resolution.test.js runtime/resolution/__tests__/application-integration.test.js runtime/context/__tests__/resolution-context.test.js` (13 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — preflight build marker symlinks

- `runtime/planner/context-preflight.js` passou a rejeitar explicitamente arquivos simbólicos em `isRegularFile`, impedindo que um marcador de build simbólico entre no `buildSignals` do Context Engine.
- Teste em `runtime/planner/__tests__/context-preflight-stack-signals.test.js` cobre `composer.json` simbólico para dentro do próprio projeto.
- Verificação: `node --test runtime/planner/__tests__/context-preflight-stack-signals.test.js runtime/planner/__tests__/context-preflight-bounds.test.js` (5 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — bounded quality review sources

- `runtime/application/maestro-application.js` passou a limitar a varredura de fontes da revisão de qualidade a 200 arquivos e 8 níveis, ordenada por nome, ignorando diretórios simbólicos.
- A leitura de cada fonte agora usa `lstat`/`realpath`/`O_NOFOLLOW`, exige arquivo regular dentro da raiz e limita o conteúdo a 1 MiB; symlinks externos e arquivos gigantes não são lidos nem derrubam a revisão.
- Teste novo em `runtime/application/__tests__/maestro-application.test.js` cobre symlink externo e fonte acima de 1 MiB em `guided-engineering`.
- Verificação: `node --test runtime/application/__tests__/maestro-application.test.js` (23 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — malformed undo record fail-closed

- `runtime/interaction/apply-result.js` passou a validar `last-apply.json` antes de usar: arquivo regular com `nlink === 1`, tamanho máximo de 32 MiB, objeto com `patch` string, `files` como array de strings e `conversationKey`/`encoding`/`ref` opcionais tipados. Registros malformados deixam de lançar erros crus e falham com `UNDO_NOTHING` tanto em `undoLastApply` quanto em `lastApplied`.
- Teste novo em `tests/interaction-safety.test.js` cobre `patch` numérico com `files` inválido e JSON `null`.
- Verificação: `node --test tests/interaction-safety.test.js` (39 pass, 1 skip); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — workflow status state files

- `runtime/status/index.js` passou a listar apenas arquivos regulares `.json` no diretório de workflow-state (ignorando symlinks e diretórios), validar raiz real, abrir com `O_NOFOLLOW` e limitar o state a 1 MiB; a ordenação captura mtime com fallback seguro em vez de `statSync` sem tratamento.
- Teste novo em `tests/status.test.js` cobre symlink externo com JSON inválido e diretório `*.json`, ambos ignorados sem lançar.
- Verificação: `node --test tests/status.test.js` (1 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — symlinked quality root, report artifacts and benchmark evidence bounds

- `listSourceFiles` resolve a raiz do projeto via `realpathSync` antes de rejeitar diretórios simbólicos, preservando a revisão de qualidade quando o projeto é aberto por symlink.
- `buildRunReport` só procura artefato `CHECKPOINT` quando `listArtifacts` retorna array, evitando exceção com store malformado.
- `sanitizeBenchmarkEvidence` limita provider/model/runId/scenarioId/driver a labels bounded e rejeita `tokens.total`/`durationMs` negativos, mantendo `null` em vez de corromper médias.
- Verificação: `node --test runtime/application/__tests__/maestro-application.test.js runtime/runs/__tests__/run-report.test.js runtime/planner/__tests__/benchmark-routing-evidence.test.js tests/route-explain-benchmark-evidence.test.js tests/cli-orchestrate-benchmark-evidence.test.js` (36 pass); suíte completa anterior à rodada: 2237 testes, 2229 pass, 8 skip, 0 falhas. Gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — bounded skill discovery

- `runtime/skills/discovery.js` passou a limitar `SKILL.md` a 256 KiB, abrir com `O_NOFOLLOW` e rejeitar arquivos simbólicos; a travessia agora tem teto de 4096 entradas e 8 níveis, com ordenação determinística por nome.
- `runtime/skills/registry.js` passou a rejeitar `SKILLS_MANIFEST.json` simbólico ou acima de 2 MiB e a listar apenas diretórios com `SKILL.md` regular bounded.
- Teste novo em `runtime/skills/__tests__/registry.test.js` cobre `SKILL.md` simbólico externo e acima de 256 KiB.
- Verificação: `node --test runtime/skills/__tests__/registry.test.js runtime/skills/__tests__/registry-contract-v2.test.js tests/skill-routing.test.js` (19 pass); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Continuation — bounded conversation state

- `runtime/interaction/conversation.js` passou a ler `conversation*.json`/`pending*.json` com `lstat`/`fstat`, `nlink === 1`, limite de 2 MiB e `O_NOFOLLOW`; arquivos simbólicos ou gigantes são ignorados sem derrubar a sessão.
- Teste novo em `tests/conversation-bounds.test.js` cobre histórico acima de 2 MiB ignorado e substituído por registro bounded, além de `turns` em formato inválido sem exceção.
- Verificação: `node --test tests/conversation-bounds.test.js tests/interaction-safety.test.js` (40 pass, 1 skip); gates públicos executados nesta rodada.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.

## Convergência final desta rodada

- Suíte completa serial na árvore atual com `TMPDIR` em disco terminou com exit 0 no corte local; contagens intermediárias consolidadas no resultado final.
- Gates: `node scripts/validate.js`, `node scripts/validate-git-paths.js`, `node scripts/check-memory-contract.js`, `node scripts/test-smoke.js` (5/5), `npm run bench:typecheck`, `npm run bench:test` (228 testes, 227 pass, 1 skip) e `git diff --check` passaram.
- Não restam pendências críticas internas executáveis neste host; os bloqueios residuais abaixo dependem de providers/contas/cotas reais, sistemas operacionais/hosts adicionais e autorização externa para benchmark pareado.
- Bloqueios residuais inalterados: homologação com providers reais/contas/cotas, Windows/macOS, dois hosts e benchmark A/B/C/D pareado real.
