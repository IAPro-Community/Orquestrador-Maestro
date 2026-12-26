# Real provider certification

Durable execution is only certified for a provider after it runs the real CLI
through the canonical RunStore path on a recorded host. A shim proves the
dispatch plumbing; it does not certify a provider.

## How to run it

```bash
MAESTRO_REAL_PROVIDER_E2E=1 MAESTRO_REAL_PROVIDER_IDS=codex,claude,opencode,agy \
MAESTRO_REAL_PROVIDER_EVIDENCE=./evidence/real-providers.json \
node --test tests/cli-durable-worker-real-provider.test.js
```

The test is skipped by default and always skipped in CI, because it spends real
tokens and needs the operator's authenticated CLIs.

## What the evidence records

- platform, architecture, OS release and Node version;
- each provider's `--version` output, or `not-installed`;
- the durable submission status and persisted `runId`;
- the persisted Run's `providerId`, proving no silent fallback occurred;
- the execution count and, when reported by the provider, `costUSD` and
  `costSource` (never estimated from tokens);
- the provider-reported token counters (`tokenInput`, `tokenOutput`) and their
  `tokenSource`, so a provider that reports usage is distinguishable from one
  that reports nothing;
- queued-cancellation and stale-claim recovery results on the same RunStore.

The evidence `verdict` is `PASS` only when every requested provider executed,
`PARTIAL` when some provider was missing on that host, and `NOT_EXECUTED` when
no provider ran. A stubbed CLI is visible in the recorded version string, so a
stub run can never be mistaken for provider homologation.

## Status

Nothing in this repository certifies macOS arm64, Windows amd64, two distinct
hosts, or the provider matrix by itself. Those rows stay unverified until the
command above is executed on that host and the evidence is attached to the
issue with the exact commit SHA.

**Scope decision (2026-11-30):** Linux is the certified platform for this
release. macOS arm64, Windows amd64 and a second host are deliberately left
**open** (`NOT_TESTED`) rather than claimed. The CI matrix does exercise
`install`/`verify`/`doctor` on Windows and macOS runners, but that is
installation evidence, not provider certification.

### Recorded on the Linux host (2026-11-30, Linux 6.17.0-23-generic, x86_64, Node v22.17.0)

Two independent runs, both on Linux:

- Issue #44 homologation (`scripts/homologate-linux-claude.sh`) with the real
  `claude 2.1.332 (Claude Code)` in a throwaway HOME: **8/8 PASS**
  (`install-into-temp-home`, `npm-prefix-diagnostic`, `doctor-portable-unix`,
  `targets-json-coherent`, `claude-skill-host-neutral`, `no-absolute-user-paths`,
  `claude-hooks-textual`, `new-session-notice`).
- Installer E2E (`bash scripts/test-install.sh --full`): exit 0,
  `Installer smoke test passed.`

Provider matrix (`MAESTRO_REAL_PROVIDER_IDS=codex,agy,opencode`,
`verdict: PASS`, `requested: 3`, `executed: 3`, `notInstalled: 0`):

| Provider | Version | Result | Reported cost | Reported tokens (in/out) |
| --- | --- | --- | --- | --- |
| `codex` | `codex-cli 0.172.0` | `COMPLETED` | `null` (`unavailable`) | `23741` in / `36` out |
| `agy` | `1.5.20` | `COMPLETED` | `null` (`unavailable`) | `13401` in / `175` out |
| `opencode` | `opencode v2.4.2` | `COMPLETED` | `0` (`provider-reported`) | `28026` in / `2` out |
| `claude` | `2.1.332 ([CC])` | **BLOCKED (host account quota)** | n/a | n/a |

`claude` is **not** certified by this run and is not a product defect: the host
account's five-hour limit was exhausted at execution time, which the CLI reports
as `rate_limit_event` with `status: "rejected"`, `rateLimitType: "five_hour"`,
`utilization: 1`. The adapter reached the real CLI and received `stream-json`
output, but the provider could not run. It stays `NOT_TESTED` until the window
resets and the matrix is re-run; the previous host record (`2.1.325`,
`COMPLETED`) is historical evidence for that older binary, not for `2.1.332`.

Queued cancellation returned `CANCELLED` and the stale claim returned
`RECONCILIATION_REQUIRED` on the same RunStore.

This is dispatch, execution and persistence evidence. It is **not** native Goal
lifecycle evidence: no Goal was started, observed, paused, cancelled or
recovered through a host Goal API, so every `goal.*` capability stays
`unknown` and `overnight` stays `BLOCKED`.

### Recorded on the release-candidate host (2026-11-26, Linux x86_64, Node v22.17.0)

Evidence file: `evidence` is never committed; regenerate it with the command above on the exact candidate SHA. The table below records one observed run.

| Provider | Version | Result | Reported cost | Reported tokens (in/out) |
| --- | --- | --- | --- | --- |
| `codex` | `codex-cli 0.172.0` | `COMPLETED` | `null` (`unavailable`) | `27433` in / `27` out |
| `claude` | `2.1.325 ([CC])` | `COMPLETED` | `0.20` (`provider-reported`) | reported (mostly cache reads) |
| `agy` | `1.5.18` | `COMPLETED` | `null` (`unavailable`) | `12862` in / `135` out |
| `opencode` | `opencode v2.4.1` | `COMPLETED` | `0` (`provider-reported`) | `168` in / `2` out |

Queued cancellation returned `CANCELLED` and the stale claim returned
`RECONCILIATION_REQUIRED` on the same RunStore. `verdict: PASS` covers these
four providers on this host only.

This is dispatch, execution and persistence evidence. It is **not** native Goal
lifecycle evidence: no Goal was started, observed, paused, cancelled or
recovered through a host Goal API, so every `goal.*` capability stays
`unknown` and `overnight` stays `BLOCKED`. `codex` reports no billed cost in
this mode, and `agy` reports no cost at all, so both keep `costUSD: null` with
`costSource: "unavailable"` instead of a number derived from tokens.

### Recorded on Linux x86_64 (2026-12-23, Node v22.17.0, commit 7c9ede3)

`claude 2.1.357`, `opencode v2.4.6`, `agy 1.6.3`. `codex-cli 0.179.0` was not
authenticated on this host and is `NOT_TESTED`.

| Case | claude | opencode | agy |
| --- | --- | --- | --- |
| Approved write reaches only the worktree | FAIL | PASS | PASS |
| Replay of the same `clientKey` does not dispatch again | not reached | PASS | PASS |
| Cancel an active run, no orphan processes | PASS | PASS | PASS |
| Timeout, no orphan processes | PASS | PASS | PASS |
| Killed worker is quarantined, never redispatched | PASS | PASS | PASS |

A failed task blocked its dependant in a `claude` + `opencode` DAG. A
model-specific request and a sandbox request from `claude` or `opencode` were
rejected at submission.

Known limits:

- **`claude` cannot write through durable submission.** Headless `--print`
  needs an edit permission that admission does not offer, and the run still ends
  `completed` with no change. Do not treat its exit status as delivery.
- **A killed worker leaves its provider running.** The submission is
  quarantined, but the orphan can keep editing the worktree. Stop it before
  reconciling.
- The timeout case runs through `MaestroApplication` directly: `runs.submit`
  has no way to set a short deadline.


## Goal Loop com correção limitada (2026-12-23, Linux x86_64)

SHA `edf9ab1`; opencode v2.4.6 e agy 1.6.3; Node v22.17.0. Verificadores fora do repositório, para que o valor esperado só chegue ao provider pelo relato de falha do Maestro.

| Caso | Resultado |
| --- | --- |
| DAG OpenCode → AGY: falha, correção e revalidação | `PASS` em 3 submissões e 4 chamadas; custo desconhecido |
| Mesma falha repetida (OpenCode) | `BLOCKED_NEEDS_USER` (`REPEATED_FAILURE_LIMIT`) após 3 chamadas |
| Worker em `systemd --user`, `restart` com provider ativo | Run em curso drenado, cadeia retomada até `PASS` |
| `SIGKILL` da unidade com provider ativo, depois `runs reconcile --apply` | `RECONCILIATION_REQUIRED`, sem novo dispatch |

Os ensaios duraram minutos: **não** houve execução de uma noite inteira. Codex (sem login) e Claude (sem escrita no caminho durável) não participaram da correção.
