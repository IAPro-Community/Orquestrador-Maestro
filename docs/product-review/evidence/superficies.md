# EVD-F01 · Índice de superfícies

Inventário estático da [cópia local e do pacote](baseline.md). Identificação pelo despacho principal em `bin/orquestrador-maestro.js` com comparações literais de command, sem opções iniciadas por hífen. Para a semântica ver [decisões por família](../05-feature-inventory.md).

## Entradas CLI

Presentes nos dois (45) — `adapters`, `benchmark`, `bridge`, `changelog`, `check-dev-gates`, `check-recurrence`, `compact-worklog`, `context`, `desktop-hook`, `desktop-mcp`, `desktop-plugin`, `doctor`, `dry-run`, `go`, `governance`, `harness`, `help`, `init-dev`, `install`, `interaction`, `list-targets`, `memory`, `mission`, `missions`, `plan`, `project`, `projects`, `providers`, `rollback`, `route`, `run`, `runs`, `skill-catalog`, `skills`, `status`, `targets`, `telemetry`, `terminal`, `uninstall`, `update`, `usage`, `verify`, `version`, `workflow-lock`, `workflow-state`

Somente na cópia local — `session`. Somente no pacote — nenhuma.

A cópia local também expõe `bin/maestro-cli.js` com ajuda, diagnóstico, instalação isolada, atualização, remoção, sessão clássica e abertura de OMP. MCP e hooks Desktop são entradas de integração. Os 11 destinos de instrução são `antigravity`, `claude`, `codex`, `cursor`, `freebuff`, `gemini`, `grok`, `kimi`, `mimo`, `opencode`, `windsurf`.

## Bridge v1

Extração das chaves em `runtime/bridge/bridge.js`, objeto methods. Presença não assegura permissão, implementação ou disponibilidade no cliente. Verificar initialize e as capacidades antes de invocar.

- `project.compose`, `project.context`, `project.inspect`, `projects.get`, `projects.list`, `projects.register`

- `plans.routePreview`, `plans.validate`

- `context.brief`

- `memory.get`, `memory.record`, `memory.search`, `memory.timeline`

- `missions.create`, `missions.get`, `missions.list`, `missions.update`

- `skills.list`

- `providers.list`

- `runs.cancel`, `runs.create`, `runs.get`, `runs.inspect`, `runs.list`, `runs.observe`, `runs.submissions.cancel`, `runs.submissions.get`, `runs.submissions.list`, `runs.submissions.poll`, `runs.submit`, `runs.subscribe`

- `resolution.get`

- `evidence.get`, `evidence.list`

- `proof.mission`, `proof.task`

- `artifacts.get`, `artifacts.list`

- `verification.get`

- `terminals.input`, `terminals.start`, `terminals.stop`

- `events.subscribe`

- `approvals.respond`

Os métodos `runs.subscribe`, `events.subscribe` e `approvals.respond` respondem como indisponíveis em v1.

## Matriz e evidência declarada

Extração de `docs/product/CAPABILITY_MATRIX.json`. A coluna de referência mostra o primeiro teste declarado, sem supor que cubra a capacidade integralmente.

| ID | Estado | Referência |
|---|---|---|
| shared-contract | stable | `tests/installer-contract.test.js` |
| progressive-context | stable | `tests/cognitive-budget-benchmark.test.js` |
| dev-memory | stable | `tests/memory-retention.test.js` |
| episodic-memory | stable | `tests/memory-retention.test.js` |
| skill-routing | stable | `tests/frontend-excellence.test.js` |
| execution-profiles | stable | `tests/orchestration-contracts.test.js` |
| governance | stable | `tests/governance-hardening.test.js` |
| provider-execution | stable | `runtime/providers/__tests__/adapters.test.js` |
| runs-artifacts | stable | `tests/hardening.test.js` |
| verification | stable | `runtime/verification/__tests__/engine.test.js` |
| workspaces-worktrees | stable | `runtime/workspaces/__tests__/manager.test.js` |
| git-observation | stable | `tests/orchestration-contracts.test.js` |
| usage-observability | stable | `runtime/telemetry/__tests__/durable-privacy.test.js` |
| remote-telemetry | stable | `tests/telemetry.test.js` |
| benchmark-harness | stable | `benchmark-harness/tests/` |
| bridge-api | stable | `runtime/bridge/__tests__/bridge.test.js` |
| resolution-engine | stable | `runtime/resolution/__tests__/resolution-engine.test.js` |
| resolution-evidence-proof | stable | `runtime/application/__tests__/resolution-lifecycle.test.js` |
| provider-handoff | stable | `runtime/application/__tests__/resolution-lifecycle.test.js` |
| durable-run-admission | experimental | `runtime/runs/__tests__/executable-submission.test.js` |
| resolution-enforce | planned | `runtime/resolution/__tests__/promotion-gate.test.js` |
| third-party-runtime | planned | `sem teste` |
| openai-desktop-governor | experimental | `tests/openai-desktop-integration.test.js` |
| harness-tranche | experimental | `runtime/telemetry/__tests__/cost-estimator.test.js` |
| harness-adapter-lifecycle | experimental | `tests/harness-installer.test.js` |

## Catálogo deduplicado

`skill-library/PUBLIC_SKILLS_MANIFEST.json` registra 188 fontes, 106 duplicatas sombreadas e 82 IDs únicos. Todos integram F11. A decisão sobre conteúdo individual depende de uso, que o manifesto não mede.

**codex** — `ask-claude`, `ask-gemini`, `autopilot`, `cancel`, `code-review`, `deep-interview`, `doctor`, `imagegen`, `openai-docs`, `orquestrador-maestro`, `plan`, `plugin-creator`, `ralph`, `ralplan`, `review-agent`, `security-review`, `skill-creator`, `skill-installer`, `team`, `ultrawork`, `web-clone`, `worker`

**community** — `improve-codebase-architecture`

**maestro** — `skill-abacatepay-integration`, `skill-adr`, `skill-agent-observability`, `skill-ai-orchestration`, `skill-aionui-cowork-orchestration`, `skill-browser-agent`, `skill-cobranca-automatizada-saas-abacatepay`, `skill-database-migrations`, `skill-deep-wiki`, `skill-dependency-upgrade`, `skill-design-engineering-craft`, `skill-doublecheck`, `skill-elevenlabs-voice-cloning`, `skill-engineering-quality`, `skill-estudio-de-sites`, `skill-evolution-api`, `skill-frontend-excellence`, `skill-frontend-ux-guardrails`, `skill-google-workspace-sync`, `skill-impeccable`, `skill-incident-response`, `skill-lgpd-brasil`, `skill-live-processing`, `skill-manual-video-processing`, `skill-mcp-builder`, `skill-melhorar-ux-ui-por-referencia`, `skill-modern-ui-patterns`, `skill-motion-design-principles`, `skill-multiagent-orchestration`, `skill-open-code-delegate`, `skill-open-code-review`, `skill-open-design-ui`, `skill-optimize-images`, `skill-preflight`, `skill-premium-web-experience`, `skill-product-ux-architecture`, `skill-quality-gate`, `skill-release-engineering`, `skill-repo-health`, `skill-research-and-synthesis`, `skill-saas-admin-dashboard`, `skill-saas-core-limits`, `skill-saas-dast-recon`, `skill-saas-factory`, `skill-saas-security-scan`, `skill-scope-control`, `skill-security-hooks`, `skill-skill-development`, `skill-smart-clip-detection`, `skill-stripe-integration`, `skill-supabase-rls`, `skill-systematic-debugging`, `skill-threat-modeling`, `skill-unified-analytics`, `skill-verification-before-completion`, `skill-watch-evidence`, `skill-web-clone`, `skill-webapp-testing`, `skill-whatsapp-meta-ads-leads`
