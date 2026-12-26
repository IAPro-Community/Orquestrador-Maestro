# Arquitetura — Maestro CLI com OMP

```text
maestro-cli (bin/maestro-cli.js)                              orquestrador-maestro (inalterado)
  │ detecta OMP compatível ──não──▶ sessão clássica (cli/commands/session.js)
  ▼ sim
OMP 19.8.x (host: TUI, composer, histórico, diffs, teclado, Agent Hub)
  │  -e cli/extensions/omp/maestro.mjs  (somente comandos explícitos; 0 inferência do host)
  ├─ /maestro … ──▶ worker.cjs (NDJSON, 1 processo/tarefa) ──▶ runMode()  ← runtime/interaction/session-modes.js
  └─ seletores ───▶ catalog.cjs                                     │
                                                                    ▼
                                         executeTaskSession  (planejar → aprovar → implementar → [revisar])
                                                                    │
                       createRun / executePreparedRun  ← RunStore único, worktree isolada, verificação determinística
                                                                    │
                  adapters: claude · codex · opencode · agy  ──(opcional)──▶  nexus <provider>:<perfil> -- <args nativos>
```

## O que vem do OMP (não reimplementado)

TUI completa, composer e menções `@arquivo`, histórico/retomada de sessões, Markdown/diffs/ferramentas, navegação por teclado, diálogos (`select`, `confirm`, `input`), widgets e status, Agent Hub (`/jobs`, `agent://`), cancelamento de jobs, atalhos e a API de extensões. O Maestro Mode **não** usa o modelo do host, o `task`/Vibe, o Task Executor nem `modelRoles` do OMP; no Native Mode o OMP segue com os próprios agentes.

## O que é do Maestro

Escolha de estratégia (Complexity Gate), perfis por papel, worktrees isoladas, model lock, escopo de arquivos, verificação determinística, RunStore, Goal Loop (política), limites/orçamento, contas via Nexus, governança. A extensão só projeta esse estado na UI.

## Decisões e evidências

| Decisão | Motivo medido |
| --- | --- |
| Extensão + subprocesso, sem fork do OMP nem SDK embarcado | A API pública de extensões cobre UI, comandos, Hub e cancelamento; versão fixada e e2e contra o OMP real |
| Agente do Hub encerrado com `close()` | `run` resolvendo faz o OMP injetar um aviso ao modelo do host (+1 inferência, medido); `close()` não faz (0). Ver [OMP_AGENT_HUB.md](OMP_AGENT_HUB.md) |
| `maestro-run` é mensagem de exibição fora do contexto, e o plano só aparece em diálogos | O OMP persiste transcrições; tarefa, plano e diff não devem ficar nelas |
| Estado do Maestro em `MAESTRO_HOME` → `NEXUS_REAL_HOME` → `HOME` | Sob um perfil Nexus, `HOME` é o do perfil; o RunStore e as worktrees devem ser um só |
| Nexus delega, Maestro não copia o isolamento | Copiar só o HOME sem o chaveiro privado faria o agy usar a conta errada em silêncio |
| Codex verificado por registro de sessão | `codex exec --json` não informa o modelo; ver [OMP_REAL_HOMOLOGATION.md](OMP_REAL_HOMOLOGATION.md) |
| Sem fallback pago/automático | Perfil só aceita `fallback: none`; conta indisponível bloqueia |

## Protocolo extensão ⇄ worker (NDJSON)

Extensão → worker: `start{task, approved:true}`, `approval{approved}`, `continue{approved}`, `cancel`.
Worker → extensão: `workspace`, `strategy`, `stage`, `run{usage}`, `plan-ready` (modo plan), `approval-required`, `continue-required` (goal), `result{ok, verification, runs, mode, strategy, iterations, decision, review, tokens}`. Frame desconhecido ou duplicado aborta a execução. O worker lê modo e perfil ativos do estado persistido; a extensão não os envia.

## Limitações assumidas

Linux apenas homologado; OMP 19.8.x; Hub mostra `cancelled` ao fim; reviewer só em perfis que o definem; opencode/agy não foram exercitados com contas reais nesta entrega; OMP "agentes nativos" não foi medido no benchmark (exige login próprio no OMP).
