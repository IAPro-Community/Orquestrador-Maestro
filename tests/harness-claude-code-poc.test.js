"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const poc = require("../runtime/integrations/harness/claude-code-poc");
const {
  BLOCK_CODES,
  ISOLATION_FLAGS,
  READ_ONLY_ALLOWED_TOOLS,
  READ_ONLY_DISALLOWED_TOOLS,
  buildReadOnlyArgv,
  runClaudeCodePoc
} = poc;

const PROMPT = "review the staged diff and list risks (SECRET-PROMPT-MARKER)";

function okRunner() {
  return async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" });
}

function recordingRunner(response) {
  const calls = [];
  const runner = async (argv) => { calls.push([...argv]); return typeof response === "function" ? response(calls.length) : response; };
  return { calls, runner };
}

function resultEvent(costUsd, usage) {
  return JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: costUsd, usage });
}

// Contract-level isolation: the PoC module must not pull in the production
// Claude adapter or the model-lock module. Must run before any test requires
// those files.
test("poc module never imports the production claude adapter or model-lock", () => {
  const pulled = Object.keys(require.cache).filter((key) => /providers[\\/](claude-adapter|model-lock)\.js$/.test(key));
  assert.deepEqual(pulled, []);
  // Source-level assertion too: no require/reference to the production path.
  const source = fs.readFileSync(path.join(__dirname, "..", "runtime", "integrations", "harness", "claude-code-poc.js"), "utf8");
  assert.doesNotMatch(source, /claude-adapter|model-lock|checkModelLock|supportsExplicitModelLock|observeModelLock/);
});

test("read-only argv carries the exact isolation flags and bounded turns", () => {
  const { argv, argvFlags, maxTurns } = buildReadOnlyArgv({ prompt: PROMPT, maxTurns: 5 });
  assert.equal(maxTurns, 5);
  assert.deepEqual(argv, [
    ...ISOLATION_FLAGS,
    "--permission-mode", "default",
    "--allowedTools=" + READ_ONLY_ALLOWED_TOOLS.join(","),
    "--disallowedTools=" + READ_ONLY_DISALLOWED_TOOLS.join(","),
    "--max-turns", "5",
    "--print", "--output-format", "stream-json", "--verbose",
    PROMPT
  ]);
  // The reported argv never carries user content.
  assert.deepEqual(argvFlags, argv.slice(0, -1));
  assert.equal(JSON.stringify(argvFlags).includes("SECRET-PROMPT-MARKER"), false);
  // No write, execution, network or notebook tool is allowed; all are denied.
  for (const tool of ["Edit", "Write", "Bash", "Task", "WebFetch", "WebSearch", "NotebookEdit"]) {
    assert.equal(READ_ONLY_ALLOWED_TOOLS.includes(tool), false);
    assert.equal(READ_ONLY_DISALLOWED_TOOLS.includes(tool), true);
  }
  assert.equal(READ_ONLY_DISALLOWED_TOOLS.length, 7);
});

test("max turns is bounded", () => {
  assert.equal(buildReadOnlyArgv({}).maxTurns, 8);
  assert.deepEqual(buildReadOnlyArgv({ maxTurns: 500 }).argv.filter((a) => a === "40").length, 1);
  assert.equal(buildReadOnlyArgv({ maxTurns: 500 }).maxTurns, 40);
  assert.equal(buildReadOnlyArgv({ maxTurns: 0 }).maxTurns, 8);
});

test("host rejection of an isolation flag fails closed with no permissive retry", async () => {
  const { calls, runner } = recordingRunner({ ok: false, exitCode: 2, stdout: "", stderr: "error: unknown option '--restricted'" });
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner });
  assert.equal(report.status, "blocked");
  assert.equal(report.blockedCode, BLOCK_CODES.ISOLATION_UNSUPPORTED);
  assert.equal(report.runnerInvocations, 1);
  // Exactly one dispatch, and it already carried the full isolation surface:
  // no retry without isolation, no retry with broader tools.
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 3), ISOLATION_FLAGS);
  assert.ok(calls[0].includes("--allowedTools=" + READ_ONLY_ALLOWED_TOOLS.join(",")));
  assert.ok(calls[0].includes("--disallowedTools=" + READ_ONLY_DISALLOWED_TOOLS.join(",")));
  assert.equal(report.isolationArgvProven, false);
  assert.equal(report.capabilities.readOnlyReview.provenInPoc, false);
  assert.equal(report.promotionAllowed, false);
});

test("any generic dispatch failure also fails closed on the exact argv", async () => {
  const { calls, runner } = recordingRunner({ ok: false, exitCode: 1, stdout: "", stderr: "fatal: provider exploded" });
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner });
  assert.equal(report.blockedCode, BLOCK_CODES.EXECUTION_FAILED);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 3), ISOLATION_FLAGS);
});

test("out-of-scope intents are blocked before any dispatch", async () => {
  const cases = [
    [{ write: true }, BLOCK_CODES.WRITE_MODE_UNSUPPORTED],
    [{ allowWrite: true }, BLOCK_CODES.WRITE_MODE_UNSUPPORTED],
    [{ stage: "implement" }, BLOCK_CODES.WRITE_MODE_UNSUPPORTED],
    [{ sessionId: "sess_1" }, BLOCK_CODES.SESSION_RESUME_UNSUPPORTED],
    [{ resumeSession: true }, BLOCK_CODES.SESSION_RESUME_UNSUPPORTED],
    [{ accountRotation: true }, BLOCK_CODES.ACCOUNT_ROTATION_UNSUPPORTED],
    [{ goalLifecycle: true }, BLOCK_CODES.GOAL_LIFECYCLE_UNSUPPORTED],
    [{ goal: true }, BLOCK_CODES.GOAL_LIFECYCLE_UNSUPPORTED]
  ];
  for (const [request, code] of cases) {
    const { calls, runner } = recordingRunner(okRunner());
    const report = await runClaudeCodePoc({ prompt: PROMPT, ...request }, { runner });
    assert.equal(report.status, "blocked", JSON.stringify(request));
    assert.equal(report.blockedCode, code);
    assert.equal(report.runnerInvocations, 0);
    assert.equal(calls.length, 0);
  }
});

test("model lock requests keep MODEL_LOCK_DISPATCH_UNSUPPORTED and never claim a model", async () => {
  for (const request of [{ model: "claude-haiku-4-5" }, { modelLock: true }]) {
    const { calls, runner } = recordingRunner(okRunner());
    const report = await runClaudeCodePoc({ prompt: PROMPT, ...request }, { runner });
    assert.equal(report.status, "blocked");
    assert.equal(report.blockedCode, BLOCK_CODES.MODEL_LOCK_DISPATCH_UNSUPPORTED);
    assert.equal(calls.length, 0);
    assert.equal(report.capabilities.explicitModelSelection.status, "unsupported");
    assert.equal(report.capabilities.explicitModelSelection.reason, BLOCK_CODES.MODEL_LOCK_DISPATCH_UNSUPPORTED);
    // No model claim anywhere in the report.
    assert.equal(JSON.stringify(report).includes("claude-haiku-4-5"), false);
    assert.equal(report.capabilities.readOnlyReview.provenInPoc, false);
  }
});

test("dispatch without a prompt or runner is blocked", async () => {
  const noRunner = await runClaudeCodePoc({ prompt: PROMPT }, {});
  assert.equal(noRunner.blockedCode, BLOCK_CODES.RUNNER_REQUIRED);
  assert.equal(noRunner.runnerInvocations, 0);
  const { calls, runner } = recordingRunner(okRunner());
  const noPrompt = await runClaudeCodePoc({}, { runner });
  assert.equal(noPrompt.blockedCode, BLOCK_CODES.PROMPT_REQUIRED);
  assert.equal(calls.length, 0);
});

test("maxCalls is enforced; provider-reported cost is recorded, not guessed", async () => {
  const { runner } = recordingRunner(() => ({
    ok: true, exitCode: 0,
    stdout: [JSON.stringify({ type: "system", subtype: "init", model: "claude-haiku-4-5" }), resultEvent(0.0123, { input_tokens: 10, output_tokens: 5 })].join("\n"),
    stderr: ""
  }));
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner, maxCalls: 3 });
  assert.equal(report.status, "completed");
  assert.equal(report.dispatch.runnerInvocations, 3);
  assert.equal(report.blockedCode, BLOCK_CODES.MAX_CALLS_REACHED);
  assert.equal(report.dispatch.totals.calls, 3);
  assert.equal(report.dispatch.totals.knownSpendUsd, 0.0369);
  assert.equal(report.dispatch.totals.costsComplete, true);
  for (const call of report.dispatch.calls) {
    assert.equal(call.costSource, "provider-reported");
    assert.equal(call.costUsd, 0.0123);
    assert.deepEqual(call.usage, { input_tokens: 10, output_tokens: 5 });
  }
});

test("unavailable cost is recorded as null, never zero, and stops further authorization", async () => {
  const { runner } = recordingRunner(okRunner());
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner, maxCalls: 3 });
  assert.equal(report.dispatch.runnerInvocations, 1);
  const first = report.dispatch.calls[0];
  assert.equal(first.costUsd, null);
  assert.equal(first.costSource, "unavailable");
  assert.equal(first.costUsd === 0, false);
  assert.equal(report.dispatch.totals.knownSpendUsd, null);
  assert.equal(report.dispatch.totals.costsComplete, false);
  assert.equal(report.dispatch.totals.unknownCostCalls, 1);
  assert.equal(report.blockedCode, BLOCK_CODES.COST_UNAVAILABLE);
  // Fail-closed accounting: unknown spend is never bounded by pretending it is zero.
  assert.ok(String(report.reason).includes("unknown spend"));
});

test("soft stop prevents cumulative authorized spend from crossing US$ 4", async () => {
  const { runner } = recordingRunner(() => ({ ok: true, exitCode: 0, stdout: resultEvent(2.0), stderr: "" }));
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner, maxCalls: 10 });
  // 2 + 2 = 4 is allowed; the third call would cross 4 and is refused before dispatch.
  assert.equal(report.dispatch.runnerInvocations, 2);
  assert.equal(report.blockedCode, BLOCK_CODES.BUDGET_SOFT_CAP);
  assert.equal(report.dispatch.totals.knownSpendUsd, 4);
});

test("assumed per-call cost keeps the soft stop honest under unknown pricing", async () => {
  const { runner } = recordingRunner(okRunner());
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner, maxCalls: 10, assumedCostPerCallUsd: 1.5 });
  // projected 1.5, 3.0 ok; 4.5 would cross 4 → stop at 2 calls.
  assert.equal(report.dispatch.runnerInvocations, 2);
  assert.equal(report.blockedCode, BLOCK_CODES.BUDGET_SOFT_CAP);
  assert.equal(report.dispatch.totals.knownSpendUsd, null);
  assert.equal(report.dispatch.totals.costsComplete, false);
});

test("absolute cap US$ 5 is enforced against recorded provider cost", async () => {
  const { runner } = recordingRunner(() => ({ ok: true, exitCode: 0, stdout: resultEvent(3.0), stderr: "" }));
  const report = await runClaudeCodePoc({ prompt: PROMPT }, { runner, maxCalls: 10 });
  assert.equal(report.dispatch.runnerInvocations, 2);
  assert.equal(report.blockedCode, BLOCK_CODES.BUDGET_CAP_EXCEEDED);
  // The overshoot itself is recorded honestly, but no further call is authorized.
  assert.equal(report.dispatch.totals.knownSpendUsd, 6);
});

test("default budget limits are the safe ones", () => {
  assert.equal(poc.DEFAULT_MAX_CALLS, 10);
  assert.equal(poc.DEFAULT_CAP_USD, 5);
  assert.equal(poc.DEFAULT_STOP_BEFORE_USD, 4);
});

test("reports stay descriptive-only and never promote a capability", async () => {
  const { runner } = recordingRunner(okRunner());
  const completed = await runClaudeCodePoc({ prompt: PROMPT }, { runner, maxCalls: 1 });
  assert.equal(completed.claimPolicy, "descriptive-only");
  assert.equal(completed.promotionAllowed, false);
  // Even a proven shim dispatch is configuration evidence, not homologation.
  assert.equal(completed.isolationArgvProven, true);
  assert.equal(completed.capabilities.readOnlyReview.status, "unverified");
  assert.match(completed.capabilities.readOnlyReview.reason, /SHIM_EVIDENCE_ONLY_NOT_HOST_HOMOLOGATION/);
  for (const cap of Object.values(completed.capabilities)) {
    assert.ok(["unverified", "unsupported"].includes(cap.status));
  }
  const blocked = await runClaudeCodePoc({ prompt: PROMPT }, { runner: async () => ({ ok: false, exitCode: 2, stderr: "unknown option '--restricted'" }) });
  assert.equal(blocked.claimPolicy, "descriptive-only");
  assert.equal(blocked.promotionAllowed, false);
});

test("reports are sanitized: no credentials, no raw prompt, no host config mutation", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "poc-sandbox-"));
  try {
    const before = fs.readdirSync(work).sort();
    const { runner } = recordingRunner({ ok: false, exitCode: 1, stdout: "", stderr: "fatal: api_key=sk-abcdefgh12345678 rejected" });
    const report = await runClaudeCodePoc({ prompt: PROMPT, cwd: work }, { runner });
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes("sk-abcdefgh12345678"), false);
    assert.equal(serialized.includes("SECRET-PROMPT-MARKER"), false);
    assert.match(report.dispatch.calls[0].diagnostic, /api_key=\[redacted\]/);
    assert.deepEqual(fs.readdirSync(work).sort(), before);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test("the production adapter and model-lock behavior remain untouched", () => {
  const { ClaudeAdapter } = require("../runtime/providers/claude-adapter");
  const { checkModelLock, supportsModelLock } = require("../runtime/providers/model-lock");
  const adapter = new ClaudeAdapter();
  assert.equal(typeof adapter.supportsExplicitModelLock, "function");
  assert.equal(typeof adapter.observeModelLock, "function");
  assert.equal(adapter.supportsExplicitModelLock("claude-haiku-4-5"), true);
  assert.equal(adapter.supportsExplicitModelLock("haiku"), false);
  const stdout = [resultEvent(0.01, { input_tokens: 1 })].join("\n");
  assert.equal(checkModelLock("claude", "claude-haiku-4-5", stdout).verified, false);
  assert.equal(supportsModelLock(adapter, "claude-haiku-4-5"), true);
});
