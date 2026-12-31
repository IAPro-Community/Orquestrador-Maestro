# Universal harness coexistence — candidato 1.5.0

Scope: issues #67, #82 and #86. This increment is additive; it is not native Goal certification, automated corrective execution, or a new orchestrator.

## Positioning and the three axes (ADR 0070)

Maestro is a **meta-harness/control plane, not a harness replacement** ("Seu
harness executa. O Maestro decide, coordena e prova."). The decision, the
alternatives and the non-duplication rationale are recorded in
[ADR 0070](ADR_0070_META_HARNESS_POSITIONING.md). "Harness" is always split
into three axes that are never collapsed: (1) **host/surface** where the agent
loop and session live, (2) **runtime provider** that performs the dispatch
(headless `claude -p`/`codex exec`/`opencode run`), and (3) **model provider**
that serves the inference. ACP and MCP are protocol/planned surfaces, not
verified harnesses, and only count as host equivalents after separate
verification.

This document stays the canonical capability matrix and the per-host
incremental plan. The current honest status remains **0 governed and
0 goal-integrated** (see the matrix below and
`HARNESS_HOMOLOGATION_CHECKLIST.md`); no document may change it without
checklist evidence. The isolated Claude Code read-only PoC
(`runtime/integrations/harness/claude-code-poc.js`) proves only a
shim-verified argv/capability contract — fail-closed isolation, no permissive
retry, `MODEL_LOCK_DISPATCH_UNSUPPORTED` preserved — and is configuration
evidence, never host homologation.

The OMP extension now applies extension-level deterministic policy on `tool_call`
while Maestro is active (deny-listed shell commands and file writes/edits
outside the workspace, including symlink escapes) and appends bounded, sanitized
audit entries under `.orquestrador/audit/tool-call.jsonl`; plain OMP/native mode
stays untouched. This is extension evidence, not host-level Governed or Goal
homologation. Provider handoff checkpoints also bind git `HEAD` and a bounded
`worktreeHash` (no paths/content), and the advisory resume plan fails closed as
stale/unverified when a current git capture is supplied. The registry still
reports **0 governed and 0 goal-integrated**.

Two opt-in surfaces were added without host promotion: the read-only MCP state
server (`runtime/integrations/harness/mcp-state-server.js`) exposes
`maestro_status`, `maestro_plan`, `maestro_checkpoint` and `maestro_audit`
over stdio using existing projections; it is not registered in any host yet,
so `mcp` stays `unverified`/`unsupported`. Claude Code has an opt-in
`PreToolUse` contract (`runtime/integrations/harness/pre-tool-guard.js`,
rendered only with `--include-pre-tool-use`) that reuses the deterministic
guard and returns `permissionDecision: deny` for denied commands/paths; no
live Claude event has been homologated, so Claude `blockTool` is `unverified`,
never `supported`. The registry remains **0 governed and 0 goal-integrated**.

## Authority and compatibility levels

- Portable: the installed Maestro protocol and skills instruct the host to prepare context and verify against project criteria, regardless of whether it has a Goal.
- Governed: a real, trusted host hook can apply context budgets or other deterministic policy. Textual hooks are not executable hooks.
- Goal integrated: requires real lifecycle observation, single continuation owner, independent acceptance bound to the exact revision, and version/surface-specific evidence. No host is certified at this level by this increment.

| Surface | Delivered integration | Missing proof |
| --- | --- | --- |
| Codex / OpenAI hook-capable desktop | existing governor; prompt-visible slash command advisory; Stop observation | slash commands may bypass prompt hooks; native Goal state, terminal event and independent acceptance not certified |
| Claude Code | portable protocol; ordinary runtime adapter; opt-in command hooks | live registration/trust and Goal binding |
| OpenCode | portable protocol; ordinary runtime adapter; opt-in V2 plugin | SDK/runtime compatibility and native Goal binding; V1 remains portable |
| Antigravity | portable profile; ordinary runtime adapter | native lifecycle support unknown |
| Gemini CLI | portable profile; opt-in command hooks | live registration/trust and Goal binding |
| Cursor, Windsurf | portable profiles, textual guidance | executable hook configuration, trust and real tests |
| Grok CLI, MiMo Code, Kimi Code, Freebuff | portable profile | Goal lifecycle unknown; no Maestro-owned headless provider |
| Junie, Goose, OpenHands, Continue, Cline, Copilot | catalog/blueprint coverage varies | certify per tool, version and surface before advertising enforcement |

Every opt-in adapter in this table can also be installed, updated, removed and rolled back through the `harness` lifecycle CLI described below. A configured adapter still raises the level only to *governed*, and only while the host keeps its own approval of the hook.

The authoritative current headless checks remain in `runtime/providers/goal-preflight.js` and `docs/product/GOAL_PROVIDER_CAPABILITIES.json`. Ollama and LM Studio are model providers, not coding harnesses. Do not infer integration from installation, a tool name, a skill or a generic event.

## Behavior and rollback

The OpenAI plugin only recognizes an anchored literal /goal when the host actually forwards it. Control commands also count as observations, not creation. The native state remains unknown. The existing policy digest differentiates observed-command turns; the next ordinary prompt retains the existing policy shape. Stop only records the most recent matching observed-command turn with verification not performed. It does not request continuation, cancel a Goal, start a provider or execute untrusted project scripts. Observe mode records without injecting; off mode disables the plugin. Host trust is unchanged.

Existing managed submissions, RunStore, worker, Goal Loop, VerificationEngine and ResolutionEngine remain authoritative and unchanged. No parallel store, scheduler, new dependency, automatic credentials change, or external Goal completion claim.

## Opt-in executable adapters

Run these commands from the installed npm package root or a trusted checkout (Node 20.19+):

```bash
node scripts/harness-hook.js --render claude
node scripts/harness-hook.js --render gemini
```

Review the generated JSON and append only its hook groups to the existing trusted user or project settings; never replace existing settings blindly. To prepare a merged configuration or remove only the exact generated groups, pipe the existing strict JSON settings into the helper and write its output to a **different** file:

```bash
node scripts/harness-hook.js --merge claude < settings.json > settings.maestro.json
node scripts/harness-hook.js --remove claude < settings.json > settings.rollback.json
```

Use `gemini` instead of `claude` for Gemini. Back up the original, review the diff and apply through the host's trusted configuration procedure. The helper is idempotent, preserves unrelated hooks and settings, and rejects malformed input. It never edits files itself. Removal uses exact generated groups from the same package path; customized or relocated entries require manual review. Do not redirect output to the input file. Claude uses seconds and Gemini uses milliseconds for timeout. Disable/remove only the added groups to roll back. These hooks do not persist raw prompts, run project commands, or request retries. Stop/AfterAgent return neutral JSON. A host may intercept slash commands before prompt delivery.

For OpenCode V2, install the pinned SDK in the local plugin directory explicitly (not a Maestro runtime dependency), then append its absolute directory to the existing V2 `plugins` array in `opencode.json(c)`. Keep the full Maestro package in place; the plugin imports its shared contract. V1 uses a different plugin API and is not supported by this plugin.

```bash
cd tool-profiles/opencode/maestro-harness-v2
npm install --ignore-scripts
```

The V2 prompt hook observes without changing the user text or attachment offsets. The model-context hook adds at most one short advisory block per request for sessions whose latest observed prompt exposed /goal. Bounded in-memory state (256 sessions) is cleared on unload; it is not a Goal ledger or reliable lifecycle state. Remove only this plugin entry to roll back.

### Adapter lifecycle CLI

The installed CLI exposes the opt-in lifecycle of those adapters (Node 20.19+):

```bash
orquestrador-maestro harness status [--home-path PATH] [--json]
orquestrador-maestro harness install <claude|gemini|opencode|detected> [--home-path PATH] [--dry-run]
orquestrador-maestro harness update <claude|gemini|opencode|detected> [--home-path PATH] [--dry-run]
orquestrador-maestro harness remove <claude|gemini|opencode> [--home-path PATH] [--dry-run]
orquestrador-maestro harness rollback <claude|gemini|opencode> [--home-path PATH] [--to STAMP]
orquestrador-maestro harness doctor [--home-path PATH] [--json]
orquestrador-maestro harness capabilities [host] [--surface cli|tui|ide|desktop|headless] [--home-path PATH] [--json]
```

`capabilities` is read-only and produces the explicit capability schema described below. It never modifies host settings, never changes `compatibilityLevel` and never promotes a host: every report carries `claimPolicy: "descriptive-only"` and `promotionAllowed: false`. The current registry state remains **0 governed** and **0 goal-integrated** until live host evidence is attached (see `docs/architecture/HARNESS_HOMOLOGATION_CHECKLIST.md`).

### Capability schema (`runtime/integrations/harness/capabilities.js`)

Each host/version/surface report has `schemaVersion`, `harnessId`, `version`, `surface`, `capabilities`, `compatibilityLevel`, `unavailabilityReasons`, `evidence`, `checkedAt`, `claimPolicy` and `promotionAllowed`. Each capability row (`observeEvents`, `blockTool`, `injectContext`, `setModel`, `rotateAccount`, `readUsage`, `resumeSession`, `goalLifecycle`, `mcp`, `hooks`, `plugin`) carries `status` (`supported`, `advisory`, `unsupported`, `unverified`), `failClosed`, a `reason` and `evidence` items naming the file, test, version or date that grounds the status. Statuses are derived from `HARNESS_SPECS`, `compatibilityLevel`, `adapterState` and the shared event contract; nothing is declared without evidence. `supported`/`advisory` are descriptive only: the hook surface stays fail-open and advisory, `blockTool` is `unverified` for Claude (opt-in `PreToolUse` contract, no real host event homologated) and `unsupported` for the other hosts, `mcp` stays `unverified`/`unsupported` until host registration/evidence, and `goalLifecycle` stays `unverified` even with hooks configured. `harness capabilities` is not homologation evidence — only the per-host checklist with real host events promotes a capability, and `doctor`/synthetic hooks never do.

The capability status is a function of the registry probe, which memoizes per command inside one process. Re-run the report in a new process after a host install, upgrade or config change instead of trusting a long-lived process's cached probe.

`healthy` não significa a mesma coisa para todos os hosts. Para Claude/Gemini o estado vem dos hooks casados com a configuração gerada no `settings.json` do host; para OpenCode, do plugin registrado no `opencode.json` com o SDK presente. Para Codex, `desktopPluginStatus` prova apenas manifesto/registro/versão do plugin — portanto `observeEvents` e `injectContext` permanecem `unverified` para Codex (`HOOK_EVENT_DELIVERY_NOT_VERIFIED`) mesmo com o plugin saudável; só `plugin` é lastreado nesse estado. Evento real entregue pelo host é o que promove (checklist de homologação).

`install` and `update` merge only the generated groups into the host settings file, keep every unrelated setting and user hook, and are idempotent: a second run reports `unchanged`. `--dry-run` reports the planned change without writing the file or a backup. `remove` strips only the exact generated groups, and `rollback` restores the previous content recorded in the harness backup, or deletes a file that the integration itself created.

`install --with-harness-hooks` performs the same merge for every detected host after the regular install. `--only` narrows that set to the selected tools, and `--dry-run` keeps the whole flow read-only.

Backups of the previous host settings content are written to `~/.maestro-harness-backups` (private directory, mode 0700). They are deliberately kept out of `~/.orquestrador`: the installer copies that core root into `~/.orquestrador-public-backups` on every install and update, and the previous settings content can carry credentials.

The host still owns trust. Maestro writes the configuration; the operator approves it in the host tool.

### Release-candidate host evidence (2026-11-26, Linux x86_64)

Detected on the release-candidate host: `codex-cli 0.172.0`, [CC] `2.1.325`, `opencode v2.4.1`, `gemini 0.62.0`, `agy 1.5.18`, `grok 1.0.1`, `cline 3.0.76`, `copilot 1.0.83`. Registry summary: 8 of 17 harnesses installed, **0 governed**, **0 goal-integrated**.

These are binary detections and adapter-configuration states, not lifecycle evidence. No native Goal was started, observed, cancelled or recovered on any host in this increment. `harness doctor` runs the generated hook with a synthetic payload, which is a self-check and never a live host event. A green doctor result certifies the configuration and the helper, not the host.

The shared event contract returns `dispatchAllowed: false`, `goalState: unknown`, and `verification: not-performed` for all external events. The runtime Goal assessor continues to accept only manifest-bound canonical submissions. A generic host event cannot create a verification receipt. This increment is advisory and **does not provide enforcement or independent external acceptance**.

Synthetic checks:

```bash
node --test tests/harness-contract.test.js
```

Live tests must record host version, hook/plugin registration, delivered events, and absence of duplicate execution. See the official [Gemini hook reference](https://geminicli.com/docs/hooks/reference/) and [OpenCode V2 plugin migration](https://opencode.ai/docs/build/plugins/migrate-v1).

## Operator-reviewed external delivery checks

The public CLI exposes the existing configuration helper as `orquestrador-maestro harness --render|--merge|--remove claude|gemini`. The host still owns hook trust.

For a delivery produced by any external harness, a trusted local operator can review a **clean committed worktree** and explicitly approve a bounded set of checks. Stop the agent first. Review all code and scripts (including dependencies); do not treat an allowed npm or Maven command as a sandbox. Keep the JSON and its output outside the reviewed worktree:

```json
{"workspacePath":"/path/to/project","checks":[{"criterionId":"unit-tests","command":"npm run test","timeoutMs":60000}]}
```

```bash
orquestrador-maestro harness --preview-review < review.json
orquestrador-maestro harness --verify-review APPROVAL_DIGEST < review.json
```

Use the displayed approvalDigest after human review. On Windows use the equivalent PowerShell pipeline with `Get-Content -Raw`. The digest binds the worktree identity, Git HEAD, existing verifier-input snapshot, criterion IDs, commands and timeouts. The same scope is rechecked before and after every check. Drift, errors and failed checks stop the review; a non-green result exits nonzero. Checks use the canonical VerificationEngine command runner, with its policy, diagnostic and timeout handling. No hook or remote client can trigger this operation through an event.

This is a local diagnostic, not an authenticated approval, sandbox, transitive integrity proof or complete acceptance contract. Ignored/generated inputs, concurrent changes restored before observation, Git configuration and external dependencies are outside the bounded drift guard. The operator must use a trusted isolated workspace. A green result remains `CHECKS_PASSED` for the listed checks only, with `acceptanceCertified: false`, `goalState: unknown` and no RunStore write. It cannot mint a Goal PASS, certify native lifecycle or authorize another loop.

## Release gates and follow-up

- [ ] Run Tests and Security on the final release SHA (release/1.* now triggers the existing workflows without publishing); preserve main ancestry and execute installer/upgrade/rollback gates. The focused tests include a real npm fixture with the canonical verifier; a green fixture is not live provider certification.
- [ ] Test the plugin in actual Codex TUI and Desktop with a native Goal, ordinary prompt, repeated turn, stop, cancel, resume and compact; record whether each event is exposed.
- [ ] Verify Claude and OpenCode separately against current supported versions and extension contracts; do not infer Goal completion from idle/Stop.
- [ ] Exercise Gemini, Cursor and Windsurf integrations only with explicit hook trust and preserve existing user config.
- [ ] Check portable discovery for other advertised profiles; unsupported lifecycle is reported, never emulated silently.
- [ ] Prove independent verifier execution with approved immutable scope, revision and criterion binding before advertising external Goal acceptance.
- [ ] Keep corrective dispatch and headless native Goal blocked until issue #67 gates and real-provider certification pass.

Official extension references for implementers: [Codex Goals](https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex), [Claude hooks](https://code.claude.com/docs/en/hooks), [OpenCode plugins](https://opencode.ai/docs/plugins/).

Only Portable and tested Governed behavior may be claimed on release. This checklist remains open until real evidence is attached.
