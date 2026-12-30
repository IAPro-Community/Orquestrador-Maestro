# Execução durável de Runs — admissão, worker, DAG e Goal Loop

**Status:** experimental. A admissão, o worker persistente, o dispatch por DAG e a avaliação do Goal Loop estão implementados e cobertos por testes automatizados. A suíte completa passou na CI pública em `1c3cb32` para Linux, Windows (Node 20 e 24) e macOS (Node 20 e 24). Os ensaios com CLIs reais em Linux estão em [REAL_PROVIDER_CERTIFICATION.md](../product/REAL_PROVIDER_CERTIFICATION.md); seguem pendentes Windows, macOS e dois clientes em hosts distintos. O E2E usa um provider shim. Não trate esta superfície como execução de produção homologada nem habilite autonomia por padrão.

O contrato tem duas responsabilidades separadas:

- `runs.submit` faz **admissão durável**: valida o plano revisado, persiste um manifesto imutável, cria um recibo de aprovação autoverificável e devolve um ACK idempotente com `submissionId` e `requestDigest`.
- O **worker** Maestro-owned faz o dispatch. O ACK nunca significa que um provider já começou ou terminou; submissões recém-admitidas ficam observavelmente em `PENDING_WORKER`.

O Bridge não executa workloads por conta própria. Ele expõe a admissão, as projeções de status e o cancelamento. Dispatch, leases e fencing pertencem ao runtime do Maestro.

## Fluxo

```text
cliente / Bridge
  │
  ├─ runs.submit ──► valida plano + provider + worktree + aprovação
  │                    │
  │                    ├─ persiste executableManifest imutável
  │                    ├─ persiste approvalReceipt autoverificável
  │                    └─ ACK PENDING_WORKER (submissionId/requestDigest)
  │
  └─ runs.submissions.poll ◄── ledger canônico no RunStore

worker Maestro (processo separado ou bridge --with-worker)
  │
  ├─ claim com lease/fencing
  ├─ cria um Run pending por tarefa
  ├─ dispatch do DAG (dependências em ordem; independentes em worktrees distintos podem rodar em paralelo)
  ├─ falha bloqueia apenas descendentes
  ├─ agrega o terminal de todos os Runs de tarefa
  └─ Goal Loop avalia o terminal
       └─ persiste decisão; só re-despacha com goalPolicy aprovada e opt-in
```

## Como habilitar

Com o worker no mesmo processo do Bridge:

```bash
orquestrador-maestro bridge --stdio --with-worker --project-path /repo
```

Com um worker separado e persistente:

```bash
orquestrador-maestro runs worker \
  --project-path /repo \
  --interval 1000 \
  --concurrency 1
```

Para executar um único ciclo, útil em CI e diagnóstico:

```bash
orquestrador-maestro runs worker --project-path /repo --once --interval 50
```

Limites dos comandos:

- `--interval` aceita de `50` a `60000` ms; o padrão é `1000`.
- `--concurrency` aceita de `1` a `8`; o padrão é `1`.
- `--once` executa um passo de polling e encerra.

O worker resolve o projeto pelo root físico e filtra submissões, decisões de Goal e recuperação ao `projectId` correspondente; um store compartilhado não permite que o worker de um projeto reivindique ou avalie trabalho de outro. A recuperação de avaliações terminais ausentes é feita em lotes limitados pelo worker: ela somente persiste decisões de Goal faltantes, sem reivindicar ou redespachar providers. Falhas de supervisão e avaliação são reportadas em diagnósticos sanitizados; erros repetidos não eliminam a pausa de polling. Ao encerrar o stdin do Bridge, o consumidor deixa de adquirir trabalho e drena o processamento em andamento. Isso não equivale a cancelar providers ou garantir sobrevivência após crash.

O worker não é supervisionado pelo sistema operacional. `bridge --with-worker` mantém o worker vivo apenas enquanto o processo do Bridge estiver vivo; `runs worker` precisa ser mantido por um supervisor externo se o uso for contínuo.

## Prova por critério e correção limitada

Cada tarefa do plano pode declarar `checks`, um comando por critério de aceite:

```json
"acceptanceCriteria": ["os testes passam"],
"checks": [{ "criterion": "os testes passam", "command": "node --test tests/x.test.js" }]
```

- Os comandos entram no `planDigest` e no recibo de aprovação; passam pela deny-policy e rodam sem shell no worktree, **sem sandbox**. Aprove só o que você executaria.
- Só o exit zero observado pelo Maestro grava evidência `DETERMINISTIC_VERIFIED`. Relato do provider nunca prova critério; critério sem check termina em `BLOCKED_NEEDS_USER`.
- Arquivos citados no comando são congelados: alterá-los durante o Run invalida a prova. Arquivos que eles importam indiretamente não são cobertos.
- **Congelamento cruzado no mesmo worktree:** os checks de tarefas já concluídas no mesmo worktree reexecutam como regressão nas tarefas posteriores e nas correções (inclusive os das tarefas preservadas), para uma tarefa posterior não desfazer o que uma anterior provou. A consequência é que os arquivos citados por qualquer check ficam congelados pelo DAG inteiro naquele worktree, não só durante a tarefa dona do check. Editá-los numa tarefa posterior gera drift (`VERIFICATION_CONFIG_DRIFT` / `DRIFT_DETECTED`): a verificação não executa, nenhuma prova é emitida e a falha não é corrigível automaticamente, mesmo com `goalPolicy` aprovada. O prompt da tarefa posterior lista os checks de regressão e os arquivos que não devem ser editados. Quem precisa alterar um arquivo citado deve planejar inputs imutáveis — checks citando arquivos que nenhuma tarefa posterior edita — ou fazer outra submissão com nova aprovação e o plano atualizado; não há exclusão de inputs anteriores do digest.

`runs.submit` aceita também `goalPolicy` (todos os campos obrigatórios), coberta pela mesma aprovação:

```json
"goalPolicy": { "maxCorrections": 2, "maxProviderCalls": 8, "maxDurationMs": 3600000 },
"budget": { "maxCostUSD": 5 }
```

A correção só é admitida por um worker iniciado com `MAESTRO_GOAL_LOOP=bounded` (desligado por padrão). Um worker sem essa variável também não executa correções que já estavam na fila: no primeiro polling ele grava a pausa no RunStore (`RECONCILIATION_REQUIRED` com `pause.reason=GOAL_LOOP_PAUSED`). Elas aparecem em `diagnostics.pausedCorrections`, mantêm a reserva do workspace e podem ser canceladas. Um worker iniciado com `bounded` as retoma e reivindica em uma única escrita. Cada tentativa é uma nova submissão ligada à anterior, com o mesmo manifesto e recibo; repete apenas as tarefas afetadas e envia ao provider a saída redigida dos checks que falharam.

**Rollback e versões misturadas:** workers anteriores a esta pausa reivindicam qualquer `PENDING_WORKER`, com ou sem o opt-in, mas nunca `RECONCILIATION_REQUIRED`; por isso a pausa usa esse status em vez de um novo, que faria a versão antiga recusar o RunStore inteiro. A garantia começa quando a pausa é gravada: antes de voltar a versão, rode `runs worker --once` sem `MAESTRO_GOAL_LOOP` e confira `pauseReason` em `runs admissions`. A versão antiga não retoma nem cancela uma correção pausada; faça isso com a versão atual.

`goalPolicy.maxDurationMs` conta desde a primeira submissão, inclusive durante a pausa, e é conferido de novo imediatamente antes de lançar o provider ou o revisor. Vencido o prazo, a chamada não é feita: o Run termina com `GOAL_DEADLINE_EXPIRED` e o Goal com `DURATION_BUDGET_EXHAUSTED`; uma correção que venceu na fila é cancelada com esse mesmo código em `cancelReason`.

A cadeia para quando: passa; a mesma falha se repete; acaba um limite (correções, chamadas, duração ou custo); o verificador ou seus insumos mudaram; a falha não veio de um check; o resultado é incerto (`RECONCILIATION_REQUIRED`); ou a submissão em curso é cancelada. Custo não informado pelo provider fica `desconhecido` e é limitado só por correções, chamadas e duração; custo informado precisa caber em `budget.maxCostUSD` (o padrão 0 bloqueia qualquer custo maior que zero). `maestro run report RUN_ID` mostra tentativas, veredito, motivo de parada e custo.

## Worker supervisionado (systemd, Linux)

```ini
# ~/.config/systemd/user/maestro-worker.service
[Unit]
Description=Maestro durable worker

[Service]
Environment=MAESTRO_GOAL_LOOP=bounded
# Ajuste o PATH para alcançar node e as CLIs de provider.
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env maestro runs worker --project-path %h/projects/app
Restart=on-failure
RestartSec=5
# Ao parar, sinaliza só o worker e espera o Run em curso terminar.
KillMode=mixed
TimeoutStopSec=15min

[Install]
WantedBy=default.target
```

`systemctl --user enable --now maestro-worker` e, para continuar após o logout, `loginctl enable-linger`. Um reinício no meio de um provider deixa a submissão para `runs reconcile`; ela nunca é repetida sozinha.

## Capability `runsSubmit`

`initialize.capabilities.runsSubmit=true` é anunciado quando o RunStore canônico oferece o contrato completo de admissão: `putExecutableManifest`, `saveApprovalReceipt`, `saveTask`, `getExecutableManifest`, `admitRunSubmission` e projetos. Isso anuncia **admissão**, não execução. Sem um worker ativo, a submissão permanece `PENDING_WORKER`. O cliente deve negociar a capability e não inferir execução apenas pelo ACK; `bridge --with-worker` é o que adiciona um consumidor no mesmo processo.

A capability é independente de o Bridge ter sido iniciado com `--with-worker`. Um Bridge sem worker ainda pode admitir e observar submissões duráveis, mas não as executa.

## `runs.submit` — admissão

Requisição mínima:

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "runs.submit",
  "params": {
    "clientKey": "nexus-mission-42-attempt-1",
    "approvedModelUse": true,
    "artifact": {
      "id": "composer-artifact-42",
      "version": 1,
      "content": "Plano aprovado e revisado pelo operador.",
      "sha256": "<SHA-256 do conteúdo UTF-8>"
    },
    "plan": {
      "tasks": [
        {
          "id": "task-api-001",
          "title": "Implementar endpoint",
          "objective": "Expor o endpoint com validação de payload",
          "dependsOn": [],
          "acceptanceCriteria": ["Entrada inválida retorna erro tipado"]
        },
        {
          "id": "task-ui-001",
          "title": "Integrar a tela",
          "objective": "Consumir o endpoint na tela existente",
          "dependsOn": ["task-api-001"],
          "acceptanceCriteria": ["A tela trata sucesso e erro"]
        }
      ]
    },
    "assignments": [
      { "taskId": "task-api-001", "providerId": "codex", "sandbox": "workspace-write" },
      { "taskId": "task-ui-001", "providerId": "codex", "sandbox": "workspace-write" }
    ],
    "approval": { "decision": "approved", "approvedBy": "operador" },
    "budget": { "maxCostUSD": 5 }
  }
}
```

Regras da admissão:

- `clientKey` é idempotente por projeto. Repetir a mesma chave com o mesmo request digest devolve a mesma submissão com `replayed: true`; mudar plano, artefato, orçamento, provider ou worktree com a mesma chave falha com conflito.
- `artifact.sha256` precisa corresponder exatamente ao conteúdo enviado. O conteúdo é limitado a 64.000 caracteres.
- O plano passa pelo `GraphValidator` do Maestro. Tarefas têm IDs únicos, dependências válidas e critérios de aceitação concretos. O limite é de 1 a 32 tarefas.
- Cada tarefa exige exatamente uma assignment com `providerId` registrado e `sandbox` explícito. Campos extras são rejeitados.
- `none` é aceito por qualquer provider. `enabled` exige AGY com controle de sandbox. `read-only` e `workspace-write` exigem Codex com controle de sandbox. OpenCode e Claude não declaram sandbox control neste contrato.
- A v1 durável despacha o modelo padrão do provider ou um `model` específico somente quando o adaptador certifica o lock (`supportsExplicitModelLock` e `observeModelLock`) e o modelo observado coincide ao final. Um modelo não certificado falha na admissão com `MODEL_LOCK_DISPATCH_UNSUPPORTED`; lock divergente ou ausente bloqueia o Run como `failed` com `MODEL_LOCK_MISMATCH` ou `MODEL_LOCK_UNVERIFIED`.
- `approvedModelUse` precisa ser `true`; `approval.decision` precisa ser `approved`. O recibo persistido é ligado ao manifesto, plano, artefato e projeto; o verificador confiável também confere os digests de tarefa do recibo (`taskId`, `promptDigest`, `acceptanceDigest`) contra as `executableTasks` do manifesto antes da admissão e de cada dispatch.
- `budget` aceita somente `maxCostUSD`, um limite em USD entre `0` e `100`. Se omitido, o valor padrão é `0`, o que impede correções automáticas e leva o Goal Loop a `BLOCKED_NEEDS_USER`.
- O projeto precisa estar registrado no RunStore e o root físico do Bridge precisa corresponder exatamente a ele.

Resposta de admissão:

```json
{
  "schemaVersion": 1,
  "submissionId": "submission-...",
  "requestDigest": "<SHA-256>",
  "manifestId": "manifest-<SHA-256>",
  "manifestDigest": "<SHA-256>",
  "approvalDigest": "<SHA-256>",
  "status": "PENDING_WORKER",
  "replayed": false,
  "workspaceFingerprint": "<SHA-256>",
  "branch": "v1",
  "headCommit": "<SHA>"
}
```

Bloqueios de admissão são fail-closed e usam códigos estáveis, por exemplo `APPROVAL_NOT_VERIFIED`, `MODEL_USE_NOT_APPROVED`, `PROVIDER_NOT_REGISTERED`, `SANDBOX_NOT_SUPPORTED`, `PLAN_NOT_EXECUTABLE`, `WORKSPACE_RESERVED` e `MODEL_LOCK_DISPATCH_UNSUPPORTED`. Um modelo explícito aceito na admissão ainda é verificado após a execução pelo `observeModelLock` do adaptador; ausência de prova ou divergência falha o Run (`MODEL_LOCK_UNVERIFIED`/`MODEL_LOCK_MISMATCH`) e nunca produz estado validado. O Bridge devolve o código de domínio em `error.data.code`, sem incluir prompt, token ou output bruto.

## DAG multi-tarefa e worktrees

- O worker cria **um Run por tarefa** e registra a correlação em `taskRuns`.
- A ordem de dispatch é topológica: uma tarefa só começa quando todas as dependências terminaram `completed`.
- Tarefas independentes em worktrees distintos executam em paralelo, com no máximo cinco lanes simultâneas (o limite de worktrees reservados). Tarefas no mesmo worktree e cadeias de dependência continuam serializadas.
- Falha, timeout ou bloqueio de uma tarefa impede o dispatch dos descendentes, sem efeitos externos para eles; tarefas independentes já em andamento continuam. Erro incerto de dispatch (sem Run terminal persistido) aborta as demais lanes e deixa a submissão para reconciliação, sem fabricar terminal.
- Cancelamento sinaliza todas as lanes ativas. Se ainda houver tarefa não despachada, a submissão permanece `CANCEL_REQUESTED` para revisão em vez de fabricar um terminal; quando todas as tarefas já foram despachadas, o terminal agrega os resultados reais dos Runs.
- O status agregado da submissão é provado contra todos os Runs de tarefa persistidos, não contra o último evento recebido.
- A submissão reserva atomicamente o worktree canônico e até quatro worktrees adicionais, totalizando no máximo cinco. O mesmo fingerprint não pode estar em duas submissões ativas, mesmo em projetos diferentes.
- Os caminhos operacionais ficam em `workspacePaths` e não entram no digest. O fingerprint é derivado server-side de `realpath`, Git repository ID e Git common directory; aliases do mesmo checkout convergem, worktrees independentes recebem reservas distintas.
- Antes do dispatch, o Maestro revalida fingerprint, branch e HEAD de cada worktree. Uma mudança concorrente de checkout falha com `WORKSPACE_CHANGED_DURING_APPROVAL`.
- O supervisor mantém heartbeat de lease e sinaliza `AbortSignal` quando há cancelamento ou falha de renovação. `DISPATCHED` exige Run `pending` já persistido, Task do mesmo projeto e provider presente no plano aprovado.

## Ciclo de vida e cancelamento

| Status | Significado |
| --- | --- |
| `PENDING_WORKER` | Admissão durável concluída; nenhum worker reivindicou a submissão. |
| `CLAIMED` | Um worker possui lease/fencing; o provider ainda pode não ter começado. |
| `DISPATCHED` | Runs de tarefa foram persistidos e o dispatch começou. |
| `CANCEL_REQUESTED` | Cancelamento solicitado a um worker em voo; não é prova de interrupção. |
| `COMPLETED` | Todos os Runs de tarefa terminaram; isso não é aprovação do Goal. |
| `FAILED` / `BLOCKED` / `TIMED_OUT` | Terminal não aprovado; o Goal Loop avalia a correção. |
| `CANCELLED` | Cancelamento confirmado antes de qualquer dispatch. |
| `RECONCILIATION_REQUIRED` | Lease expirado ou estado ambíguo; exige inspeção humana. Com `pauseReason=GOAL_LOOP_PAUSED`, é só uma correção pausada antes de qualquer dispatch. |

- `PENDING_WORKER` e correção pausada transitam atomicamente para `CANCELLED`, sem dispatch.
- `CLAIMED`, `DISPATCHED` e `CANCEL_REQUESTED` aceitam apenas uma **solicitação** de cancelamento. Efeitos externos podem já ter ocorrido.
- Cancelamento tardio com resultados mistos permanece `CANCEL_REQUESTED` para revisão operacional; o Maestro não fabrica um terminal.
- Repetições de cancelamento devolvem o estado atual e não alcançam submissões de outro projeto.
- Claim expirado vira `RECONCILIATION_REQUIRED`; o worker nunca o redispatcha automaticamente.

## Goal Loop

Depois que uma submissão atinge `COMPLETED`, `FAILED`, `BLOCKED` ou `TIMED_OUT`, o worker executa uma avaliação read-only e persiste uma decisão imutável em `goalLoopDecisions`.

As decisões possíveis são:

- `PASS`: as evidências disponíveis satisfazem o objetivo. No caminho durável, isso exige todas as tarefas `completed`, verificação e evidência vinculadas ao mesmo Run/tarefa, `Resolution.outcome.state=validated` e contrato de aceitação não vazio.
- `CORRECTIVE_REVIEW`: a política delimitada identifica tarefas falhadas e preserva os ramos independentes já verificados. Sem `goalPolicy` aprovada, custo não medido bloqueia com `COST_USAGE_UNAVAILABLE` e nada é repetido; com ela, vale a seção "Prova por critério e correção limitada".
- `BLOCKED_NEEDS_USER`: falta evidência, orçamento, custo verificável ou a falha se repete além do limite; a decisão precisa de intervenção humana.

**Integridade dos terminais e evidências:** a finalização de manifesto confere todos os Runs vinculados e as tarefas esperadas do DAG; uma tarefa sem Run só é admissível se estiver bloqueada por dependência não concluída. O primeiro Run não basta. Evidências vindas do pedido ou provider ficam como `REQUEST_REPORTED` / `AGENT_REPORTED`, sem autoridade para satisfazer critérios no Runtime durável. O Goal rejeita evidências históricas sem proveniência, e só o check aprovado executado pelo Maestro emite prova determinística por critério. Um teste genérico verde não substitui essa prova. Decisões históricas imutáveis não são reescritas; não tratá-las como certificação sob a nova política. O fluxo convencional (não durável) mantém a semântica legada.

Fora da `goalPolicy` opt-in, o Goal Loop **não re-despacha** nenhuma tarefa: uma correção exige novo `runs.submit` e novo recibo de aprovação. As decisões guardam `failedTaskIds`, `affectedTaskIds`, `preservedTaskIds`, fingerprints determinísticos de falha e usage auditável, sem guardar prompt ou output bruto. Reavaliar o mesmo terminal devolve a decisão já persistida em vez de duplicar histórico.

`Run.status=completed` registra conclusão operacional do provider, não aprovação do Goal. `Verification.status=passed` atesta checks executados, mas não prova isoladamente cada critério de negócio.

## Observação de submissões

O Bridge v1 expõe, quando o RunStore suporta o contrato:

- `runs.submissions.list` com `limit` de 1 a 100.
- `runs.submissions.get` por `submissionId`.
- `runs.submissions.poll` com `cursor`, `limit` e `offset`; é um **snapshot poll**, com `delivery:"SNAPSHOT_POLL"` e `replayable:false`, não um event stream replayável. Quando o cursor não muda, a página vem vazia.
- `runs.submissions.cancel` por `submissionId`.

As projeções são redigidas e limitadas ao projeto do root físico do Bridge. Elas omitem `approvalDigest`, `clientKey`, fingerprints, leases, fence, worker ID e metadados internos. IDs de outro projeto retornam `null`, sem revelar existência.

Quando a submissão tem Runs vinculados (`runId` e/ou `taskRuns`) e cada Run persistido contém `metadata.cognitiveTelemetry` com fonte `provider-reported` ou `derived`, as projeções incluem um campo opcional `usage`. Em DAGs multi-tarefa, os campos são somados entre todos os Runs vinculados somente quando o campo está medido em todos eles; se algum Run não tiver medição, `usage` é omitido por inteiro para não apresentar um total parcial como completo. `durationMs` é a soma das durações dos Runs, não a latência de parede.

```json
{
  "schemaVersion": 1,
  "evidence": "RUN_STORE_OBSERVED",
  "tokensInput": 1200,
  "tokensOutput": 300,
  "tokensCached": null,
  "tokensReasoning": null,
  "durationMs": 8400
}
```

Campos sem medição real ficam `null`, nunca `0`. Sem nenhum token medido, ou em DAG multi-tarefa quando algum Run vinculado não tem telemetria medida, `usage` é omitido por inteiro. O cursor de snapshot muda quando `usage` passa a existir; clientes antigos continuam funcionando.

### Campo opcional `tasks` nas projeções de submissão

Quando a submissão tem bindings por tarefa (`taskRuns` e/ou
`correction.preserved`) e o RunStore oferece leitura de Runs, as mesmas
projeções incluem um campo opcional `tasks`, ordenado por `taskId` e limitado a
32 entradas: `{ taskId, runId, preserved, status }`. `preserved` marca o Run
reaproveitado de uma correção e tem precedência sobre `taskRuns`, como no
runtime. O status é o status persistido do Run entre os valores canônicos;
`missing` indica binding sem Run legível e `unknown` indica status ausente ou
não reconhecido. Sem bindings por tarefa ou sem leitor de Runs, `tasks` é
omitido. `tasks` também muda o cursor de snapshot quando aparece; nenhum
caminho, comando, prompt ou saída bruta é exposto.

## Recuperação operacional

```bash
# inspeção read-only de status, contagens e reservas
orquestrador-maestro runs admissions --project-path /repo --limit 100

# dry-run de claims expirados
orquestrador-maestro runs reconcile --project-path /repo --limit 100

# marca claims expirados como RECONCILIATION_REQUIRED
orquestrador-maestro runs reconcile --project-path /repo --limit 100 --apply
```

`runs admissions` e `runs reconcile` aceitam `--limit` de 1 a 200. Um claim expirado **nunca é redispatchado automaticamente**. O processo anterior pode ter produzido alterações externas. `RECONCILIATION_REQUIRED` mantém a reserva do workspace e exige inspeção humana. O `--apply` revalida a expiração sob o lock multiprocesso, para não sobrescrever um worker que renovou o lease. Nunca use `--apply` como permissão de replay.

## Segurança e limites

- A fila, os manifestos, os recibos e as decisões usam o mesmo `JsonFileRunStore`, com lock multiprocesso e fsync. Arquivos legados recebem as coleções vazias; conteúdo existente corrompido falha fechado.
- O RunStore e o Bridge não guardam prompt bruto, tokens, credenciais ou output de provider nas projeções de submissão.
- `approval.approvedBy` é uma asserção do cliente local; não é autenticação de usuário. Integrações remotas precisam de autenticação e autorização próprias.
- A execução do provider é um efeito externo real: pode consumir tokens, modificar o worktree e acessar a rede. Sandbox só vale quando o adapter declara suporte.
- Cobertura de plataforma: a suíte completa passou na CI pública em `1c3cb32` para Linux, Windows (Node 20 e 24) e macOS (Node 20 e 24). macOS arm64 permanece sem gate.
- Ainda não homologado: CLIs reais de AGY/OpenCode/Codex/Claude, macOS arm64, dois clientes em hosts distintos, restart durante execução e aprovação, e cursor replayável de eventos.
- O worker despacha tarefas independentes em worktrees distintos em paralelo (até cinco lanes); `--concurrency` continua limitando o número de submissões supervisionadas, não o número de lanes de uma submissão.
- O preflight de Goal nativo permanece read-only e bloqueia autonomia overnight em Codex, Claude e OpenCode até comprovação de lifecycle headless.

## Evidência automatizada

Suítes principais:

- `runtime/runs/__tests__/executable-submission.test.js`: ACK durável, replay, conflito, fail-closed e resolução de conteúdo aprovado.
- `runtime/runs/__tests__/submission-worker.test.js`: claim, ordem topológica, lanes paralelas em worktrees distintos, bloqueio de descendentes, cancelamento paralelo e reserva atômica de worktrees.
- `runtime/runs/__tests__/submission-supervisor.test.js`: fencing, heartbeat, cancelamento e estados ambíguos.
- `runtime/runs/__tests__/application-submission-ports.test.js`: dispatch real pelo application port, cancelamento e integridade do verificador.
- `runtime/runs/__tests__/goal-loop-driver.test.js`: decisões imutáveis, PASS com evidência vinculada, fingerprints, orçamento e replay.
- `runtime/runs/__tests__/bridge-admission-gate.test.js`: anúncio de `runsSubmit` apenas com o contrato completo.
- `runtime/bridge/__tests__/cli-submissions-real-stdio.test.js`: admissão real via Bridge stdio e observação por segundo cliente.
- `tests/cli-durable-worker-e2e.test.js`: Bridge stdio real, worker em processo separado, provider shim e reconciliação via CLI real.

O E2E usa um shim de provider. Ele prova o caminho de admissão, claim, dispatch, observação e reconciliação, não a homologação de um provider real.

Ref: [Maestro #48](https://github.com/IAPro-Community/Orquestrador-Maestro/issues/48), [Maestro #67](https://github.com/IAPro-Community/Orquestrador-Maestro/issues/67), [Nexus #185](https://github.com/IAPro-Community/nexus/issues/185).


## Diagnóstico e integridade operacional (hardening 1.2.0)

- `maestro runs worker --once` emite diagnóstico JSON e retorna código não zero quando a supervisão ou recuperação operacional falha. `lastCompletedPollAt` registra o fim da sondagem; `lastSuccessfulPollAt` somente ciclos saudáveis. Erros de supervisão, recuperação e avaliação não são escondidos por uma consulta ao store bem-sucedida. A saúde é local ao processo, não uma sonda de liveness remota. Um Run funcionalmente falho pode ser processado por um worker saudável.
- `maestro run report RUN_ID --project-path PATH` consolida o estado da execução, verificação vinculada, evidências por proveniência, submissões, lock de modelo, roteamento selecionado/observado e métricas bounded de contexto quando presentes, além dos impedimentos no projeto ativo; não despacha, não reabre o Goal e não expõe comandos, prompts ou saídas brutas. `RECORDED_VALIDATION` não é certificação de provider real.
- Para submissões manifest-bound multi-tarefa, `run report` inclui uma projeção `dag` bounded (até 32 tarefas): status de cada Run de tarefa, Run preservado por correção, contagem de evidências determinísticas por critério, verificação por tarefa (status, integridade, aplicabilidade e número de checks) e contagens agregadas. Run preservado ausente do store vira `missing` e tarefa sem binding vira `not_dispatched`; comandos, prompts e saídas brutas nunca entram na projeção. Submissões de tarefa única mantêm o formato anterior sem `dag`. Qualquer tarefa não concluída, verificação incompleta, Resolution não validada ou falta de prova determinística requisitada gera blocker próprio (`DAG_TASK_NOT_COMPLETED`, `DAG_VERIFICATION_INCOMPLETE`, `DAG_ACCEPTANCE_NOT_VALIDATED`, `DAG_CRITERION_PROOF_MISSING`) e o relatório não pode alegar validação do DAG só pelo primeiro Run.
- O guard durável passa a hashear inputs conhecidos, scripts de verificação em diretórios convencionais e testes rastreados, com limites de arquivos/bytes e rejeição de paths inseguros. Compara HEAD/repositório/worktree e snapshots antes/depois da execução e após os checks. Mudanças nos inputs protegidos exigem revisão e nova aprovação; isso inclui alterações legítimas em testes existentes ou adicionados aos diretórios protegidos.
- `Verification.metadata.inputIntegrity` registra digest inicial, antes/depois dos checks, digest dos comandos e vínculo Run/task/worktree/commit. `BOUNDED_INPUTS_MATCH` **não** é prova transitiva de toda a árvore, nem prova por critério. O runtime só emite `DETERMINISTIC_VERIFIED` para o critério ligado a um check aprovado, nunca pelo exit code genérico. Proteção TOCTOU completa requer ambiente isolado/imutável e autoridade do verificador.
- A recuperação continua conservadora: uma lease expirada é reconciliada/quarentenada, nunca redespachada automaticamente; decisões Goal terminais permanecem imutáveis.
