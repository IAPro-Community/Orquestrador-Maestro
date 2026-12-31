"use strict";
// Private, one-shot stdio transport; the existing interactive session owns every run.
// Host → worker: start, clarification, approval, continue, decision, cancel. Worker → host: one JSON object per line.
const readline = require("node:readline");
const { createRuntimeApplication } = require("../../shared-context");
const { runMode, failureTail } = require("../../../runtime/interaction/session-modes");
const { getProfile, getActive, describe } = require("../../../runtime/interaction/profiles");
const { total } = require("../../../runtime/telemetry/session-usage");
const { sessionsOf, dropRun, recordPending, settleResult, lockProject } = require("../../../runtime/interaction/result-lifecycle");
const { createActivityTracker } = require("../../../runtime/interaction/activity");
const { git } = require("../../../runtime/interaction/session-scope");
const conversation = require("../../../runtime/interaction/conversation");

const codeOf = (error, fallback) => typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,90}$/.test(error.code) ? error.code : fallback;

const { withAccounts } = require("./profile-roles.cjs");
const { loadProfileV2 } = require("../../../runtime/interaction/task-session");

// The plan is always shown; it only stops the flow when a mistake would be expensive.
const needsApproval = (plan, level) => ["COMPLEX", "DEEP"].includes(level) || plan.files.length > 5 || plan.tests?.length > 0 || plan.steps?.length > 1;

// The profile the user saw when authorizing. Another window may have changed the active one, or its file, since then.
function confirmedProfile(start, active) {
  const seen = start.shown?.profile;
  const profile = getProfile(seen ? String(seen.id) : typeof start.profile === "string" ? start.profile : active.profile);
  const now = describe(profile);
  if (seen && ["planner", "executor", "reviewer", "review"].some(key => (seen[key] ?? null) !== (now[key] ?? null))) {
    throw Object.assign(new Error("O perfil mudou depois da sua confirmação."), { code: "PROFILE_CHANGED" });
  }
  return profile;
}

async function main() {
  const projectPath = process.cwd();
  const input = readline.createInterface({ input: process.stdin, terminal: false });
  const controller = new AbortController();
  // At most one question is open at a time; each accepts only its own answer.
  const CANCELLED = Object.freeze({ cancelled: true });
  let waiting = null, started = false, startResolve, stopping = false;
  const startPromise = new Promise(resolve => { startResolve = resolve; });
  const stop = () => {
    if (stopping) return;
    stopping = true;
    controller.abort(); startResolve(null); const w = waiting; waiting = null; w?.resolve(CANCELLED);
  };
  const emit = (type, data = {}) => process.stdout.write(JSON.stringify({ type, ...data }) + "\n");
  const question = (frame, data, reply, valid, fallback) => new Promise(resolve => {
    if (controller.signal.aborted) return resolve(CANCELLED);
    waiting = { reply, valid, resolve, fallback };
    emit(frame, data);
  });
  input.on("close", stop);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("SIGHUP", stop);
  input.on("line", line => {
    if (line.length > 20000) return stop();
    let msg;
    try { msg = JSON.parse(line); } catch { return stop(); }
    if (msg?.type === "cancel") return stop();
    if (!started && msg?.type === "start" && msg.approved === true && (typeof msg.task === "string" || msg.review === true)) {
      started = true; startResolve(msg); return;
    }
    const value = waiting && msg?.type === waiting.reply ? (waiting.reply === "clarification" ? msg.answer : msg.approved ?? msg.action) : undefined;
    if (value !== undefined && waiting.valid(value)) { const { resolve } = waiting; waiting = null; resolve(value); return; }
    stop();
  });
  const bool = value => typeof value === "boolean";
  let unsubscribe, task = "", state = {};
  const summary = { runs: 0, provider: null };
  let pending = null, release, orchestrating = false, history = conversation;

  const decide = result => settleResult(projectPath, result,
    view => question("decision-required", view, "decision", value => ["apply", "adjust", "fix", "discard", "later"].includes(value), "later"), history);

  try {
    const start = await startPromise;
    if (!start || controller.signal.aborted) throw Object.assign(new Error(), { code: "SESSION_CANCELLED" });
    release = lockProject(projectPath);
    if (start.mode === "orchestrate") {
      if (!start.conversationKey) throw Object.assign(new Error(), { code: "PROFILE_INVALID" });
      history = conversation.forConversation(start.conversationKey);
    }
    pending = history.getPending(projectPath);
    if (start.review === true) {
      if (!pending) throw Object.assign(new Error(), { code: "PENDING_NOTHING" });
      const applied = await decide(pending);
      emit("result", { ok: true, applied, verification: pending.verified ? "passed" : "unverified", runs: 0, mode: "review", tokens: {} });
      return;
    }
    task = start.task;
    const active = getActive();
    const mode = typeof start.mode === "string" ? start.mode : active.mode;
    orchestrating = mode === "orchestrate";
    // Only use the exact roles displayed at confirmation. Never re-resolve them from disk or change accounts.
    const profile = orchestrating ? loadProfileV2(start.orchestrationProfile || {})
      : withAccounts(confirmedProfile(start, active), start.accounts || {},
        { ...(start.shown?.accounts || active.accounts || {}), ...(start.settings?.accounts || {}) });
    const app = await createRuntimeApplication(projectPath);
    const tracker = createActivityTracker(text => emit("activity", { text }));
    unsubscribe = app.subscribe(event => {
      if (event.type === "verification.started") emit("stage", { stage: "verify" });
      if (event.type === "provider.output" && event.data?.stream === "stdout") tracker.push(event.data.chunk);
    });
    let level = null;
    const outcome = await runMode({
      app, projectPath, profile, task, mode, approvedPlannerUse: true, flexible: true, state,
      // An undecided result is the starting point; otherwise the project exactly as it is now.
      ...(pending ? { base: "previous", previous: pending, repair: pending.repair || "" } : { base: "project" }),
      context: history.recall(projectPath),
      signal: controller.signal, limits: start.limits, autoContinue: !orchestrating && start.autoContinue === true,
      askClarification: async text => {
        const reply = await question("clarification-required", { question: text }, "clarification", value => typeof value === "string", "");
        return reply === CANCELLED ? CANCELLED : (reply || null);
      },
      onStrategy: pick => { level = pick.level; emit("strategy", { mode: pick.mode, strategy: pick.strategy, level: pick.level }); },
      approvePlan: (plan, commands) => {
        const view = { objective: plan.objective, failureEvidence: plan.failureEvidence, files: plan.files, create: plan.create || [], tests: plan.tests || [], constraints: plan.constraints,
          acceptanceCriteria: plan.acceptanceCriteria, steps: (plan.steps || []).length > 1 ? plan.steps.map(step => step.objective) : [] };
        const isolatedChecks = Boolean(require("../../../runtime/verification/session-command").isolationTool());
        // Without isolation, the project's scripts run code nobody has read yet with the user's own permissions.
        if (!orchestrating && !needsApproval(plan, level) && (isolatedChecks || !commands.length)) { emit("plan", { plan: view }); return !controller.signal.aborted; }
        return question("approval-required", { plan: view, isolatedChecks, checks: commands.map(c => c.command) }, "approval", bool, false)
          .then(value => value === CANCELLED ? false : value);
      },
      approveContinue: info => question("continue-required", { iteration: info.iteration, reason: info.reason, failure: info.failure, callsRemaining: info.callsRemaining, diagnostic: info.diagnostic }, "continue", bool, false)
        .then(value => value === CANCELLED ? false : value),
      onStage: (stage, data) => {
        if (stage === "workspace") { tracker.workspace(data.workspace); emit("workspace", { path: data.workspace }); }
        if (stage === "answer") emit("answer", { text: data.answer.slice(0, 20000) });
        if (stage === "step") emit("step", { index: data.index, total: data.total, objective: data.objective });
        // Plan mode ends before any approval step, so the plan itself must be handed over for display.
        if (stage === "plan-ready" && mode === "plan") emit("plan-ready", { plan: { objective: data.objective, files: data.files, constraints: data.constraints, acceptanceCriteria: data.acceptanceCriteria } });
        if (stage === "plan" || stage === "implement" || stage === "review") {
          summary.provider = data.provider;
          tracker.reset();
          emit("stage", { stage, provider: data.provider, model: data.model, account: data.account });
        }
        if (stage === "result") {
          summary.runs++;
          emit("run", { stage: data.stage, id: data.result.run.id, status: data.result.run.status,
            observed: data.result.modelLock?.observed || [], verified: data.result.modelLock?.verified === true,
            // Only what the harness reported; null fields stay null.
            usage: data.callUsage ? { input: data.callUsage.inputTokens, output: data.callUsage.outputTokens, cached: data.callUsage.cachedInputTokens } : null });
        }
      }
    });
    state = outcome.state;
    const last = state.last || state;
    const goalFailed = (orchestrating || outcome.mode === "goal") && !["PASS", "UNVERIFIED"].includes(outcome.decision);
    if (goalFailed) throw Object.assign(new Error(), { code: outcome.reason, outcome });
    const verification = last.unverified && last.implement ? "unverified" : last.implement?.verification?.status ?? "not-applicable";
    let applied = null;
    if (last.implement) {
      const result = recordPending(projectPath, { history, last, pending, state, task, extra: { verified: verification === "passed" } });
      history.remember(projectPath, { task, files: last.planArtifact.files, outcome: "pending" });
      if (!controller.signal.aborted) applied = await decide(result);
    } else {
      // An answer or a plan changes nothing: its worktree has no further use.
      dropRun(projectPath, state);
      history.remember(projectPath, { task, files: last.planArtifact?.files, outcome: last.answer ? "answered" : "failed" });
    }
    emit("result", { ok: Boolean(last.answer || last.planArtifact), applied, answered: Boolean(last.answer), verification, runs: summary.runs, mode: outcome.mode, strategy: outcome.strategy, level: outcome.level,
      iterations: outcome.iterations, decision: outcome.decision ?? null,
      review: last.review ? { verdict: last.review.verdict, findings: last.review.findings.length } : null,
      tokens: Object.fromEntries(Object.entries(state.usage || last.usage || {}).map(([stage, usage]) => [stage, usage ? total(usage) : null])) });
  } catch (error) {
    const code = codeOf(error, "SESSION_ERROR");
    // Maestro's own reasons only (blocked() messages); anything else is reduced to its code.
    const message = code !== "SESSION_ERROR" && typeof error.message === "string" && error.message && error.message !== code ? error.message.slice(0, 240) : undefined;
    const last = state.last || state;
    let applied = null;
    if (code === "REVIEW_CHANGES_REQUESTED" && last.review?.verdict === "changes" && !controller.signal.aborted) {
      // Show the whole proposed change, including committed intermediate steps. Never make it pending.
      let diff = "";
      try { diff = git(last.workspace, "diff", "--no-color", "--no-ext-diff", "--no-textconv", last.origin); }
      catch { /* findings remain available even when the worktree cannot be read */ }
      emit("review-blocked", { findings: last.review.findings, patch: diff.slice(0, 250000), truncated: diff.length > 250000 });
    }
    try {
      const repair = ["VERIFICATION_FAILED", "VERIFICATION_DEPENDENCIES_MISSING"].includes(code) && last.implement?.verification?.status === "failed" ? failureTail(last) : "";
      if (task) history.remember(projectPath, { task, files: last.planArtifact?.files, outcome: "failed" });
      if (!orchestrating && repair && !controller.signal.aborted) {
        // The edit exists and only the tests disagree: let the user see it, fix it or drop it.
        applied = await decide(recordPending(projectPath, { history, last, pending, state, task, extra: { verified: false, repair } }));
      } else dropRun(projectPath, state); // nothing usable; an earlier pending result is kept
    } catch { /* cleanup is best effort; the original reason is what matters */ }
    emit("result", { ok: false, code, message, applied, provider: error.provider || summary.provider, runs: summary.runs, iterations: error.outcome?.iterations });
    process.exitCode = 1;
  } finally {
    release?.();
    unsubscribe?.();
    input.close();
    process.stdin.destroy();
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    process.off("SIGHUP", stop);
  }
}
main().catch(() => { process.exitCode = 1; });
