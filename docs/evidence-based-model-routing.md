# Evidence-based model routing (V1)

**Status:** implemented as an advisory, project-scoped routing contract. It does not auto-start provider calls, spend quota, or promote an `enforce` policy.

## What it does

`runtime/planner/routing-strategy.js` combines deterministic task signals with observed outcomes already stored by Maestro:

- complexity, task kind, risk and changed-file evidence;
- capability fit from model metadata when supplied (`domain`, `needsTools`, and `contextExtent` select `tools`, `long-context`, and language/domain capabilities);
- RunStore outcomes when a model lock or terminal resolution exists;
- benchmark reports supplied by a caller;
- model catalogue/configuration entries, explicitly kept distinct from observed performance.

Candidate scores expose a rationale split into observed evidence, capability fit, observed cost and observed latency. A missing observed history is labelled `no observed outcome samples`; catalogue metadata is never presented as performance proof.

The policy contract is fingerprinted in `runtime/resolution/routing-policy.js`:

- ID: `evidence-based-model-routing-v1`
- `automaticPolicyChange: false`
- explicit user-selected provider/model wins;
- fallback to catalogue order when no candidate has observed evidence.

## Integration points

- `orchestrator-discovery.js` uses observed evidence when it exists; without observed samples it preserves the documented catalogue preference.
- `runtime/planner/model-router.js` exposes `selectModelDetailed()` and accepts observed evidence for advisory selection.
- `route explain --json` includes `modelRouting` with selected target, alternatives, policy identity and rationale; non-JSON output appends a concise explanation. It reads project-scoped feedback from `--project-path` (or the current workspace), so observations recorded by completed Runs affect the explained recommendation.
- Terminal Runs persist `metadata.routingObservation` and `metadata.routeOutcome`, then append a bounded project-scoped outcome to `.orquestrador/routing/<projectId>/outcomes.jsonl`; failed observations stay failures and never become validated evidence.
- `runtime/interaction/routing-evidence.js` reads stored evidence files when present and project-scoped `outcomes.jsonl` observations; a missing file is an empty history, not an invented result. `--benchmark-evidence PATH` in `route explain` and `orchestrate` accepts a report JSON, a history snapshot array, or an evidence directory containing `run-report.json` files. The loader bounds files to 2 MiB and 200 sanitized reports, dropping raw agent output, configs and secrets before routing sees them. Evidence and feedback paths reject symlinked files/directories (`lstat` + `O_NOFOLLOW`), and benchmark/evidence files are read through bounded descriptors.
- `selectModel()` now fails closed for explicit targets and evidence-based mode when no eligible candidate exists, and `selectModel()`/discovery explanations stay bound to the actually chosen provider/model; the `explicitProvider` constraint in `routingDecision()` is enforced before scoring.
- `maestro run report` and `maestro usage --json` surface sanitized model verification, routing outcome and context efficiency metrics when present; absent values remain null.

## Evidence model

Observed evidence records source, provider, model, outcome, model-lock verification, validation state, policy fingerprint, complete provider tokens, duration and optional cost. A routing match requires a verified model lock and the exact expected provider/model pair; requested-model telemetry or a provider-reported model label without model-lock verification never counts as matched or validated. A validated observed sample requires both a verified model and a validated terminal resolution; a completed provider run without validated acceptance remains a failure sample. Catalog metadata is never counted as performance. Benchmark evidence is kept separate from RunStore observations. Unknown values remain absent/null.

The project feedback ledger is local and atomic-append only; it never changes budgets, permissions, Human Gates or safety policy. Any future policy promotion still requires reproducible benchmark evidence and explicit authorization.

## CLI examples

```bash
orquestrador-maestro route explain --json "corrigir teste de login"
orquestrador-maestro route explain --benchmark-evidence ./benchmark-evidence --json "corrigir teste de login"
orquestrador-maestro orchestrate --discover --benchmark-evidence ./benchmark-evidence "investigue performance do endpoint"
```
