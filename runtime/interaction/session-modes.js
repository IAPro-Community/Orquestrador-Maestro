"use strict";
// Session modes over the existing interactive session. No second scheduler: every mode ends in
// executeTaskSession; Goal reuses the Maestro Goal Loop policy and never continues without approval.
const crypto = require("node:crypto");
const { executeTaskSession, blocked } = require("./task-session");
const { classifyComplexity } = require("../planner/complexity-gate");
const { assessGoalCorrection } = require("../runs/goal-loop-policy");
const { trackedEditableFile } = require("./session-scope");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");

// What the user can choose and save. "goal" is not one of them: it is the bounded correction cycle behind "Tentar corrigir".
const USER_MODES = Object.freeze(["native", "maestro", "plan"]);
const MODES = Object.freeze([...USER_MODES, "goal"]);
// A path may contain dots but must not end with one (sentence punctuation after the mention).
const MENTION = /(?:^|\s)@([A-Za-z0-9._@+\-]*[A-Za-z0-9_@+\-](?:\/[A-Za-z0-9._@+\-]*[A-Za-z0-9_@+\-])*)(?=[\s,.;:!?)]|$)/g;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");

function extractMentions(task) {
  const files = [];
  for (const match of String(task).matchAll(MENTION)) if (!files.includes(match[1])) files.push(match[1]);
  return files;
}
const stripMentions = task => String(task).replace(MENTION, (_, file) => " " + file).replace(/\s+/g, " ").trim();

// Cheapest sufficient strategy: a tiny, file-scoped task skips the planner call entirely.
function chooseStrategy(task, files = []) {
  const complexity = classifyComplexity(String(task), { changedFiles: files });
  // A question needs an answer, not an edit: only the planner can give one.
  const direct = files.length >= 1 && files.length <= 3 && ["MICRO", "SIMPLE"].includes(complexity.level) && !/\?\s*$/.test(String(task));
  return Object.freeze({ strategy: direct ? "direct" : "planned", level: complexity.level, rationale: complexity.rationale });
}

function goalLimits(raw = {}) {
  const limits = { maxIterations: 3, maxRepeatSameFailure: 2, maxDurationMs: 3600000, maxCalls: 8, ...raw };
  if (!Number.isInteger(limits.maxIterations) || limits.maxIterations < 1 || limits.maxIterations > 5 ||
      !Number.isInteger(limits.maxRepeatSameFailure) || limits.maxRepeatSameFailure < 1 || limits.maxRepeatSameFailure > 5 ||
      !Number.isInteger(limits.maxDurationMs) || limits.maxDurationMs < 1000 || limits.maxDurationMs > 86400000 ||
      !Number.isInteger(limits.maxCalls) || limits.maxCalls < 1 || limits.maxCalls > 20) throw blocked("GOAL_LIMITS_INVALID");
  return Object.freeze(limits);
}

// End of the failing checks' output: enough to correct the cause, bounded and without credentials.
function failureTail(state, max = 2000) {
  const failed = (state?.implement?.verification?.checks || []).filter(check => check.exitCode !== 0 || check.status === "failed");
  return failed.map(check => "$ " + check.command + "\n" + String((check.stdout || "") + "\n" + (check.stderr || "")).split("\n")
    .map(line => sanitizeDiagnostic(line, { maxChars: 300 })).filter(Boolean).join("\n").slice(-max)).join("\n").slice(-max);
}
// The same failure must be recognised across runs, so durations, counters and temporary paths do not count.
const normalizeFailure = text => String(text).replace(/\/\S+/g, "").replace(/\d+(?:\.\d+)?/g, "#");
// Failures another attempt can fix; quota, login, model or cancellation problems never are.
const CORRECTABLE = new Set(["VERIFICATION_FAILED", "SESSION_NO_CHANGES", "SESSION_SCOPE_VIOLATION", "PLAN_INVALID"]);

function sessionArgs(common, { mode, task, files, strategy, level }) {
  const base = { ...common, task, riskLevel: level };
  if (mode === "plan") return { ...base, stopAfterPlan: true };
  if (strategy === "direct") return { ...base, presetPlan: { objective: stripMentions(task), files } };
  return base;
}

async function runMode({ mode, task, profile, limits, autoContinue = false, approveContinue = async () => false, onStrategy = () => {}, now = Date.now, ...common }) {
  if (!MODES.includes(mode) || mode === "native") throw blocked("MODE_UNSUPPORTED", "Modo sem execução Maestro: " + mode);
  const files = extractMentions(task);
  const pick = mode === "plan" ? { strategy: "planned", level: "n/a", rationale: "plan-mode" }
    // A mentioned file that does not exist yet (or is not in Git) needs a plan that says so.
    : chooseStrategy(task, common.flexible && !files.every(file => trackedEditableFile(common.projectPath, file, { allowTests: true })) ? [] : files);
  onStrategy(Object.freeze({ mode, ...pick, files: files.length }));
  const state = common.state || {};
  delete common.state;
  if (mode !== "goal") {
    await executeTaskSession({ ...sessionArgs({ ...common, profile, state }, { mode, task, files, strategy: pick.strategy, level: pick.level }) });
    return Object.freeze({ mode, ...pick, state, iterations: 1 });
  }

  // Goal: bounded iterations, each a fresh minimal session; the Maestro policy decides, the user approves continuing.
  const cap = goalLimits(limits);
  const started = now();
  const history = [];
  const iterations = [];
  let calls = 0;
  let lastNote = "";
  const sessions = state.sessions = [];
  let resume = {};
  for (let iteration = 1; iteration <= cap.maxIterations; iteration++) {
    const iterationState = {};
    let failure = null;
    const stagesBefore = calls;
    try {
      await executeTaskSession({ ...sessionArgs({ ...common, ...resume, profile, state: iterationState },
        { mode, task: lastNote && !resume.previous ? task + "\n\nTentativa anterior falhou: " + lastNote : task, files, strategy: pick.strategy, level: pick.level }) });
    } catch (error) { failure = typeof error.code === "string" ? error.code : "SESSION_ERROR"; }
    calls += iterationState.calls || 0;
    if (iterationState.workspace) sessions.push({ workspace: iterationState.workspace, branch: iterationState.branch });
    state.last = iterationState;
    if (iterationState.answer) return Object.freeze({ mode, ...pick, state, iterations, decision: "PASS", calls });
    // Without tests nothing can ever pass: one attempt, reported as unverified, instead of spending quota in a loop.
    if (!failure && iterationState.unverified) return Object.freeze({ mode, ...pick, state, iterations, decision: "UNVERIFIED", calls });
    const tail = failure === "VERIFICATION_FAILED" ? failureTail(iterationState) : "";
    const plan = iterationState.planArtifact;
    const criteria = plan?.acceptanceCriteria?.length ? [...plan.acceptanceCriteria] : ["Verificação determinística do projeto passou"];
    const passed = !failure && iterationState.implement?.verification?.status === "passed";
    const taskDef = { id: "goal", dependsOn: [], acceptanceCriteria: criteria };
    const results = new Map([["goal", passed
      ? { status: "completed", verification: { status: "passed" },
          // The same deterministic project verification backs every criterion; stated as such, not as per-criterion proof.
          evidence: criteria.map(criterion => ({ taskId: "goal", acceptanceCriterion: criterion, content: "verificação determinística do projeto: passed" })) }
      : { status: "failed", error: failure || "VERIFICATION_FAILED" }]]);
    const fingerprint = sha("goal:" + (failure || "none") + (common.flexible ? normalizeFailure(tail) : ""));
    const decision = assessGoalCorrection({ tasks: [taskDef], results, planDigest: sha(JSON.stringify(plan || task)),
      limits: { maxIterations: cap.maxIterations, maxRepeatSameFailure: cap.maxRepeatSameFailure, maxTotalCostUSD: 1, maxDurationMs: cap.maxDurationMs },
      // USD is unknown on subscription harnesses: stays null, so the policy never unlocks unattended continuation.
      usage: { iterations: iteration, totalCostUSD: null, elapsedMs: now() - started },
      failureFingerprints: { goal: fingerprint }, history });
    iterations.push(Object.freeze({ iteration, decision: decision.decision, reason: decision.reason ?? null, failure,
      calls: calls - stagesBefore, usage: iterationState.usage || {} }));
    if (decision.decision === "PASS") return Object.freeze({ mode, ...pick, state, iterations, decision: "PASS", calls });
    history.push({ taskId: "goal", failureFingerprint: fingerprint });
    const repeated = history.filter(entry => entry.failureFingerprint === fingerprint).length;
    const stop = autoContinue && !CORRECTABLE.has(failure) ? failure : repeated >= cap.maxRepeatSameFailure ? "REPEATED_FAILURE_LIMIT"
      : iteration >= cap.maxIterations ? "ITERATION_BUDGET_EXHAUSTED"
      : now() - started >= cap.maxDurationMs ? "DURATION_BUDGET_EXHAUSTED"
      : calls + Math.max(2, iterationState.calls || 0) > cap.maxCalls ? "CALL_BUDGET_EXHAUSTED" : null;
    if (stop) return Object.freeze({ mode, ...pick, state, iterations, decision: "BLOCKED_NEEDS_USER", reason: stop, calls });
    // autoContinue: the user authorised the whole bounded cycle up front; every limit above still stops it.
    if (!autoContinue && !await approveContinue({ iteration, decision: decision.decision, reason: decision.reason ?? null, failure })) {
      return Object.freeze({ mode, ...pick, state, iterations, decision: "BLOCKED_NEEDS_USER", reason: "CONTINUATION_NOT_APPROVED", calls });
    }
    // Flexible sessions correct the previous result instead of starting over.
    if (common.flexible && tail) resume = { base: "previous", repair: tail,
      previous: { workspace: iterationState.workspace, origin: iterationState.origin, paths: iterationState.paths } };
    lastNote = failure || "VERIFICATION_FAILED"; // a code only: never the previous transcript, plan or diff
  }
  return Object.freeze({ mode, ...pick, state, iterations, decision: "BLOCKED_NEEDS_USER", reason: "ITERATION_BUDGET_EXHAUSTED", calls });
}

module.exports = { MODES, USER_MODES, failureTail, extractMentions, stripMentions, chooseStrategy, goalLimits, runMode };
