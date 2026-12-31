"use strict";

// Isolated Claude Code read-only PoC (Phase 3b of the meta-harness decision
// validation). Narrow capability/dispatch proof only — NOT a host
// certification, NOT a Goal lifecycle proof, NOT a model lock proof.
//
// Isolation contract (deliberate, test-enforced):
// - This module shares no code path with the production Claude adapter or
//   model lock modules: it never imports, wraps, calls or mutates either
//   module's model verification surface and never touches the production
//   Claude dispatch path.
// - It never writes to host configuration or the filesystem; there is no fs
//   usage in this module.
// - It never dispatches on its own: every call goes through an injected
//   runner (the shim/test seam). The only sanctioned real runner is
//   createChildProcessRunner, and tests must never use it.
// - Fail closed: any host rejection of the isolation argv stops the PoC with
//   an explicit blocked code. There is NO retry without isolation and NO
//   retry with broader tools, ever.

const SCHEMA_VERSION = 1;

const BLOCK_CODES = Object.freeze({
  ISOLATION_UNSUPPORTED: "CLAUDE_POC_ISOLATION_UNSUPPORTED",
  WRITE_MODE_UNSUPPORTED: "CLAUDE_POC_WRITE_MODE_UNSUPPORTED",
  ACCOUNT_ROTATION_UNSUPPORTED: "CLAUDE_POC_ACCOUNT_ROTATION_UNSUPPORTED",
  SESSION_RESUME_UNSUPPORTED: "CLAUDE_POC_SESSION_RESUME_UNSUPPORTED",
  GOAL_LIFECYCLE_UNSUPPORTED: "CLAUDE_POC_GOAL_LIFECYCLE_UNSUPPORTED",
  MODEL_LOCK_DISPATCH_UNSUPPORTED: "MODEL_LOCK_DISPATCH_UNSUPPORTED",
  EXECUTION_FAILED: "CLAUDE_POC_EXECUTION_FAILED",
  MAX_CALLS_REACHED: "CLAUDE_POC_MAX_CALLS_REACHED",
  BUDGET_SOFT_CAP: "CLAUDE_POC_BUDGET_SOFT_CAP",
  BUDGET_CAP_EXCEEDED: "CLAUDE_POC_BUDGET_CAP_EXCEEDED",
  COST_UNAVAILABLE: "CLAUDE_POC_COST_UNAVAILABLE",
  PROMPT_REQUIRED: "CLAUDE_POC_PROMPT_REQUIRED",
  RUNNER_REQUIRED: "CLAUDE_POC_RUNNER_REQUIRED"
});

// Exact read-only isolation surface. Mirrors the plan/review stage policy of
// the production Claude path (sessionPolicyArgs) but is an independent frozen
// constant: changing the adapter must never silently change the PoC proof.
const ISOLATION_FLAGS = Object.freeze(["--restricted", "--safe-mode", "--strict-mcp-config"]);
const READ_ONLY_ALLOWED_TOOLS = Object.freeze(["Read", "Glob", "Grep"]);
const READ_ONLY_DISALLOWED_TOOLS = Object.freeze(["Bash", "Task", "WebFetch", "WebSearch", "NotebookEdit", "Edit", "Write"]);
const READ_ONLY_PERMISSION_MODE = "default";

const DEFAULT_MAX_CALLS = 10;
const DEFAULT_CAP_USD = 5;
const DEFAULT_STOP_BEFORE_USD = 4; // stop before cumulative authorized spend would exceed US$ 4
const DEFAULT_MAX_TURNS = 8;
const MAX_TURNS_CEILING = 40;

// Signatures of a host/CLI rejecting the isolation flags. Any hit is
// terminal: the PoC reports ISOLATION_UNSUPPORTED and stops.
const REJECTION_PATTERN = /unknown option|unrecognized option|unknown flag|unexpected argument|unexpected option|unsupported option|invalid option|not a recognized|does not support/i;

function clampMaxTurns(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_TURNS;
  return Math.min(Math.floor(n), MAX_TURNS_CEILING);
}

/**
 * Read-only argv for one bounded dispatch. The prompt is returned separately
 * from argvFlags so reports never carry user content.
 */
function buildReadOnlyArgv({ maxTurns = DEFAULT_MAX_TURNS, prompt = "" } = {}) {
  const turns = clampMaxTurns(maxTurns);
  const argvFlags = [
    ...ISOLATION_FLAGS,
    "--permission-mode", READ_ONLY_PERMISSION_MODE,
    "--allowedTools=" + READ_ONLY_ALLOWED_TOOLS.join(","),
    "--disallowedTools=" + READ_ONLY_DISALLOWED_TOOLS.join(","),
    "--max-turns", String(turns),
    "--print", "--output-format", "stream-json", "--verbose"
  ];
  const argv = [...argvFlags];
  if (prompt) argv.push(String(prompt));
  return { argv: Object.freeze(argv), argvFlags: Object.freeze(argvFlags), maxTurns: turns };
}

// Fail-closed intent validation. Any out-of-scope capability requested by the
// caller blocks the whole PoC before a single dispatch happens.
function rejectIntent(request) {
  if (request.allowWrite === true || request.write === true || request.stage === "implement") {
    return { code: BLOCK_CODES.WRITE_MODE_UNSUPPORTED, reason: "PoC is read-only only; write/implement stages are out of scope." };
  }
  if (request.resumeSession === true || (typeof request.sessionId === "string" && request.sessionId.length > 0)) {
    return { code: BLOCK_CODES.SESSION_RESUME_UNSUPPORTED, reason: "Session resume is not part of the PoC contract." };
  }
  if (request.accountRotation === true) {
    return { code: BLOCK_CODES.ACCOUNT_ROTATION_UNSUPPORTED, reason: "Account rotation is not part of the PoC contract." };
  }
  if (request.goalLifecycle === true || request.goal === true) {
    return { code: BLOCK_CODES.GOAL_LIFECYCLE_UNSUPPORTED, reason: "Goal lifecycle is unverified in every host and out of PoC scope." };
  }
  if (request.model != null || request.modelLock === true) {
    return { code: BLOCK_CODES.MODEL_LOCK_DISPATCH_UNSUPPORTED, reason: "The PoC cannot dispatch with an explicit model lock or claim a model; model verification stays production-only." };
  }
  return null;
}

function detectIsolationRejection({ stdout, stderr } = {}) {
  return REJECTION_PATTERN.test(String(stderr || "")) || REJECTION_PATTERN.test(String(stdout || ""));
}

// Redacts credential-shaped content and collapses whitespace. Diagnostics in
// reports are always sanitized; raw stderr/stdout never reach a report.
function sanitizeDiagnostic(text) {
  return String(text || "")
    .replace(/(?:sk|pk)[-_][A-Za-z0-9]{8,}/gi, "[redacted]")
    .replace(/((?:api[-_]?key|token|secret|password|authorization)\s*[:=]\s*)\S+/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function isReportedCost(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Extract provider-reported cost/usage from a Claude Code stream-json result
 * event. Unavailable stays unavailable: costUsd null, never zero.
 */
function extractProviderCost(stdout) {
  for (const line of String(stdout || "").split("\n")) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!event || typeof event !== "object" || event.type !== "result") continue;
    const costUsd = isReportedCost(event.total_cost_usd) ? event.total_cost_usd : null;
    const usage = event.usage && typeof event.usage === "object"
      ? Object.freeze(Object.fromEntries(Object.entries(event.usage).filter(([, v]) => typeof v === "number")))
      : null;
    if (costUsd === null && usage === null) continue;
    return { costUsd, costSource: costUsd === null ? "unavailable" : "provider-reported", usage };
  }
  return { costUsd: null, costSource: "unavailable", usage: null };
}

/**
 * Budget/call guard. Defaults: 10 calls max, absolute cap US$ 5, and the PoC
 * stops before cumulative authorized spend would exceed US$ 4.
 *
 * Accounting is honest and fail-closed: a call whose cost the provider does
 * not report is recorded as costUsd:null / costSource:"unavailable" (never
 * zero) and, unless the operator supplies an explicit conservative
 * assumedCostPerCallUsd, no further call is authorized afterwards because
 * unknown spend cannot be bounded.
 */
function createBudgetGuard({
  maxCalls = DEFAULT_MAX_CALLS,
  capUsd = DEFAULT_CAP_USD,
  stopBeforeUsd = DEFAULT_STOP_BEFORE_USD,
  assumedCostPerCallUsd = null
} = {}) {
  const state = { calls: 0, knownSpend: 0, knownCostCalls: 0, unknownCostCalls: 0 };
  const assumption = isReportedCost(assumedCostPerCallUsd) ? assumedCostPerCallUsd : null;

  function authorize() {
    if (state.calls >= maxCalls) {
      return { allowed: false, code: BLOCK_CODES.MAX_CALLS_REACHED, detail: `max calls (${maxCalls}) reached` };
    }
    const projected = state.knownSpend + (state.unknownCostCalls + 1) * (assumption ?? 0);
    if (projected > capUsd) {
      return { allowed: false, code: BLOCK_CODES.BUDGET_CAP_EXCEEDED, detail: `projected spend ${projected} would cross the absolute cap US$ ${capUsd}` };
    }
    // At the soft stop (e.g. exactly US$ 4) any further positive-cost call
    // would cross it; stop before authorizing rather than overshooting.
    if (projected > stopBeforeUsd || state.knownSpend >= stopBeforeUsd) {
      return { allowed: false, code: BLOCK_CODES.BUDGET_SOFT_CAP, detail: `projected spend ${projected} would cross the soft stop US$ ${stopBeforeUsd}` };
    }
    return { allowed: true };
  }

  function record(costUsd) {
    state.calls++;
    if (isReportedCost(costUsd)) {
      state.knownSpend += costUsd;
      state.knownCostCalls++;
    } else {
      state.unknownCostCalls++;
    }
  }

  // Post-call gate: an actual overshoot of the absolute cap, or an unbounded
  // unknown cost, stops the PoC before the next authorization.
  function postCallCheck() {
    if (state.knownSpend > capUsd) {
      return { code: BLOCK_CODES.BUDGET_CAP_EXCEEDED, detail: `recorded spend ${state.knownSpend} exceeds the absolute cap US$ ${capUsd}` };
    }
    if (state.unknownCostCalls > 0 && assumption === null) {
      return { code: BLOCK_CODES.COST_UNAVAILABLE, detail: "provider cost unavailable; unknown spend cannot be bounded without assumedCostPerCallUsd" };
    }
    return null;
  }

  function totals() {
    return {
      calls: state.calls,
      maxCalls,
      capUsd,
      stopBeforeUsd,
      knownSpendUsd: state.knownCostCalls > 0 ? Math.round(state.knownSpend * 1e6) / 1e6 : null,
      unknownCostCalls: state.unknownCostCalls,
      costsComplete: state.unknownCostCalls === 0 && state.calls > 0 ? true : state.calls === 0 ? null : false
    };
  }

  return Object.freeze({ authorize, record, postCallCheck, totals });
}

function capabilityRows({ isolationArgvProven }) {
  return {
    readOnlyReview: {
      status: "unverified",
      failClosed: true,
      provenInPoc: Boolean(isolationArgvProven),
      reason: isolationArgvProven
        ? "ISOLATION_ARGV_PROVEN_IN_POC_SHIM_EVIDENCE_ONLY_NOT_HOST_HOMOLOGATION"
        : "ISOLATION_ARGV_NOT_PROVEN",
      evidence: ["runtime/integrations/harness/claude-code-poc.js", "tests/harness-claude-code-poc.test.js"]
    },
    writeExecution: { status: "unsupported", failClosed: true, reason: BLOCK_CODES.WRITE_MODE_UNSUPPORTED, evidence: ["runtime/integrations/harness/claude-code-poc.js#rejectIntent"] },
    explicitModelSelection: { status: "unsupported", failClosed: true, reason: BLOCK_CODES.MODEL_LOCK_DISPATCH_UNSUPPORTED, evidence: ["runtime/integrations/harness/claude-code-poc.js#rejectIntent"] },
    accountRotation: { status: "unsupported", failClosed: true, reason: BLOCK_CODES.ACCOUNT_ROTATION_UNSUPPORTED, evidence: ["runtime/integrations/harness/claude-code-poc.js#rejectIntent"] },
    sessionResume: { status: "unsupported", failClosed: true, reason: BLOCK_CODES.SESSION_RESUME_UNSUPPORTED, evidence: ["runtime/integrations/harness/claude-code-poc.js#rejectIntent"] },
    goalLifecycle: { status: "unverified", failClosed: true, reason: "GOAL_LIFECYCLE_NOT_OBSERVED", evidence: ["docs/architecture/HARNESS_HOMOLOGATION_CHECKLIST.md"] }
  };
}

function baseReport({ argvFlags, maxTurns }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    host: "claude-code",
    surface: "headless",
    claimPolicy: "descriptive-only",
    promotionAllowed: false,
    readOnly: true,
    isolation: Object.freeze({
      flags: ISOLATION_FLAGS,
      allowedTools: READ_ONLY_ALLOWED_TOOLS,
      disallowedTools: READ_ONLY_DISALLOWED_TOOLS,
      permissionMode: READ_ONLY_PERMISSION_MODE,
      argv: argvFlags,
      maxTurns
    })
  };
}

function blockedReport({ code, reason, argvFlags, maxTurns, runnerInvocations }) {
  return Object.freeze({
    ...baseReport({ argvFlags, maxTurns }),
    status: "blocked",
    blockedCode: code,
    reason,
    runnerInvocations,
    dispatch: Object.freeze({ runnerInvocations, calls: Object.freeze([]), totals: createBudgetGuard().totals() }),
    capabilities: capabilityRows({ isolationArgvProven: false }),
    notes: ["blocked fail-closed; no permissive retry was attempted"]
  });
}

/**
 * Runs the narrow read-only PoC. options.runner is REQUIRED and injected
 * (shim/test seam); without it the PoC blocks and never dispatches.
 */
async function runClaudeCodePoc(request = {}, options = {}) {
  const runner = options.runner;
  const maxTurns = clampMaxTurns(request.maxTurns);
  const argvInfo = buildReadOnlyArgv({ maxTurns, prompt: typeof request.prompt === "string" ? request.prompt : "" });

  if (typeof runner !== "function") {
    return blockedReport({ code: BLOCK_CODES.RUNNER_REQUIRED, reason: "no injected runner; the PoC never dispatches on its own", argvFlags: argvInfo.argvFlags, maxTurns, runnerInvocations: 0 });
  }
  const intent = rejectIntent(request);
  if (intent) {
    return blockedReport({ ...intent, argvFlags: argvInfo.argvFlags, maxTurns, runnerInvocations: 0 });
  }
  if (typeof request.prompt !== "string" || request.prompt.trim().length === 0) {
    return blockedReport({ code: BLOCK_CODES.PROMPT_REQUIRED, reason: "a non-empty prompt is required for one bounded read-only dispatch", argvFlags: argvInfo.argvFlags, maxTurns, runnerInvocations: 0 });
  }

  const guard = createBudgetGuard({
    maxCalls: options.maxCalls,
    capUsd: options.capUsd,
    stopBeforeUsd: options.stopBeforeUsd,
    assumedCostPerCallUsd: options.assumedCostPerCallUsd
  });
  const calls = [];
  let isolationArgvProven = false;
  let stop = null;

  for (;;) {
    const auth = guard.authorize();
    if (!auth.allowed) { stop = auth; break; }
    let result;
    try {
      // The runner owns the environment; the PoC never forwards credentials
      // or host state. argv includes the prompt as the last argument only.
      result = await runner(argvInfo.argv, { cwd: request.cwd });
    } catch (error) {
      const thrown = String((error && error.message) || "");
      stop = detectIsolationRejection({ stderr: thrown })
        ? { code: BLOCK_CODES.ISOLATION_UNSUPPORTED, detail: sanitizeDiagnostic(thrown) }
        : { code: BLOCK_CODES.EXECUTION_FAILED, detail: sanitizeDiagnostic(thrown) };
      guard.record(undefined);
      calls.push({ index: calls.length + 1, ok: false, exitCode: null, costUsd: null, costSource: "unavailable", usage: null, diagnostic: stop.detail });
      break;
    }
    const cost = extractProviderCost(result && result.stdout);
    guard.record(cost.costUsd);
    const ok = Boolean(result && result.ok);
    calls.push({
      index: calls.length + 1,
      ok,
      exitCode: result ? (typeof result.exitCode === "number" ? result.exitCode : null) : null,
      costUsd: cost.costUsd,
      costSource: cost.costSource,
      usage: cost.usage,
      diagnostic: ok ? null : sanitizeDiagnostic(result && (result.stderr || result.stdout))
    });
    if (!ok) {
      stop = detectIsolationRejection(result || {})
        ? { code: BLOCK_CODES.ISOLATION_UNSUPPORTED, detail: sanitizeDiagnostic(result && (result.stderr || result.stdout)) }
        : { code: BLOCK_CODES.EXECUTION_FAILED, detail: sanitizeDiagnostic(result && (result.stderr || result.stdout)) };
      break;
    }
    isolationArgvProven = true;
    const post = guard.postCallCheck();
    if (post) { stop = post; break; }
  }

  const capabilities = capabilityRows({ isolationArgvProven });
  const failedDispatch = Boolean(stop && (stop.code === BLOCK_CODES.ISOLATION_UNSUPPORTED || stop.code === BLOCK_CODES.EXECUTION_FAILED));
  return Object.freeze({
    ...baseReport({ argvFlags: argvInfo.argvFlags, maxTurns }),
    status: failedDispatch ? "blocked" : "completed",
    blockedCode: stop ? stop.code : null,
    reason: stop ? stop.detail : null,
    isolationArgvProven,
    runnerInvocations: calls.length,
    dispatch: Object.freeze({
      runnerInvocations: calls.length,
      calls: Object.freeze(calls),
      totals: guard.totals()
    }),
    capabilities,
    notes: [
      "shim/injected-runner evidence only; it never promotes a capability and never homologates the host",
      "no permissive retry: every dispatch used the exact read-only isolation argv",
      "model lock is never claimed in this report"
    ]
  });
}

/**
 * Sanctioned real runner for an operator-driven PoC session. Tests must NOT
 * use this. Bounded output capture; resolves instead of rejecting so a
 * spawn failure is still fail-closed.
 */
function createChildProcessRunner({ executable = "claude", spawn } = {}) {
  const spawnFn = spawn || require("node:child_process").spawn;
  const CAP = 1_000_000;
  return function runner(argv, { cwd } = {}) {
    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      const child = spawnFn(executable, [...argv], { stdio: ["ignore", "pipe", "pipe"], ...(cwd ? { cwd } : {}) });
      child.stdout?.on("data", (chunk) => { if (stdout.length < CAP) stdout += chunk; });
      child.stderr?.on("data", (chunk) => { if (stderr.length < CAP) stderr += chunk; });
      child.on("error", (error) => resolve({ ok: false, exitCode: null, stdout, stderr: `${stderr}\n${error.message}` }));
      child.on("close", (code) => resolve({ ok: code === 0, exitCode: code, stdout, stderr }));
    });
  };
}

module.exports = Object.freeze({
  SCHEMA_VERSION,
  BLOCK_CODES,
  ISOLATION_FLAGS,
  READ_ONLY_ALLOWED_TOOLS,
  READ_ONLY_DISALLOWED_TOOLS,
  READ_ONLY_PERMISSION_MODE,
  DEFAULT_MAX_CALLS,
  DEFAULT_CAP_USD,
  DEFAULT_STOP_BEFORE_USD,
  DEFAULT_MAX_TURNS,
  MAX_TURNS_CEILING,
  buildReadOnlyArgv,
  rejectIntent,
  detectIsolationRejection,
  sanitizeDiagnostic,
  extractProviderCost,
  createBudgetGuard,
  runClaudeCodePoc,
  createChildProcessRunner
});
