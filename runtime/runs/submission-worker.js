"use strict";

const { validateID, isPausedCorrection, bad } = require("./submission-admission");
const { superviseSubmissionOnce } = require("./submission-supervisor");
const { withWorkerLifetime } = require("./provider-lifetime");
const { createApplicationSubmissionPorts } = require("./application-submission-ports");
const { createTrustedApprovalVerifier, createApprovedTaskResolver, resolveProjectIdForRoot } = require("./executable-submission");
const { assessSubmissionGoal } = require("./goal-loop-driver");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { admitGoalCorrection } = require("./goal-correction");
const GOAL_TERMINALS = new Set(["COMPLETED", "FAILED", "BLOCKED", "TIMED_OUT"]);

function diagnosticCode(error, fallback) {
  const code = String(error?.code || "");
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : fallback;
}

/**
 * Persistent, Maestro-owned bounded polling worker. It claims admitted
 * submissions with lease/fencing and dispatches them through the trusted
 * application ports — one process, one claim loop, no second scheduler.
 *
 * A crashed or expired claim is never replayed here: the reconciler
 * quarantines it (`RECONCILIATION_REQUIRED`) and a human decides. The worker
 * therefore only ever claims fresh `PENDING_WORKER` entries, plus corrections
 * paused before any dispatch, and those only with the correction opt-in.
 */

function createSubmissionWorker({
  application, store, projectRoot, workerId,
  concurrency = 1, pollIntervalMs = 1000, leaseMs = 30000, heartbeatMs = 5000,
  pendingBatchLimit = 10, goalLoop = true, onError = null,
  goalCorrection = process.env.MAESTRO_GOAL_LOOP === "bounded",
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
  validateID(workerId, "workerId");
  if (!application?.createRun || !application?.executePreparedRun) {
    throw bad("trusted Maestro application is required", "SUBMISSION_WORKER_UNAVAILABLE");
  }
  if (!store?.listRunSubmissions || !store?.getRunSubmission || !store?.claimRunSubmission) {
    throw bad("canonical Maestro RunStore is required", "SUBMISSION_WORKER_UNAVAILABLE");
  }
  if (!goalCorrection && !store.pauseRunSubmissionCorrection) {
    throw bad("the RunStore cannot pause corrections", "SUBMISSION_WORKER_UNAVAILABLE");
  }
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw bad("concurrency must be between 1 and 8", "INVALID_SUBMISSION_WORKER");
  }
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 50 || pollIntervalMs > 60000 ||
      !Number.isInteger(pendingBatchLimit) || pendingBatchLimit < 1 || pendingBatchLimit > 32) {
    throw bad("invalid worker polling limits", "INVALID_SUBMISSION_WORKER");
  }
  if (onError !== null && typeof onError !== "function") {
    throw bad("onError must be a function", "INVALID_SUBMISSION_WORKER");
  }
  const ports = createApplicationSubmissionPorts({
    application, store, projectRoot, workspacePath: projectRoot,
    verifyApproval: createTrustedApprovalVerifier({ store }),
    resolveApprovedTask: createApprovedTaskResolver({ store })
  });

  let stopping = false;
  let stepPending = null;
  let projectIdPromise = null;
  // undefined: this folder is not a registered project yet, so nothing can be queued for it. Asked again on each poll.
  function workerProjectId() {
    if (typeof store.listProjects !== "function") return Promise.resolve(null);
    if (!projectIdPromise) {
      projectIdPromise = resolveProjectIdForRoot({ store, projectRoot, optional: true }).then((projectId) => {
        if (projectId !== null) return projectId;
        projectIdPromise = null;
        return undefined;
      }, (error) => {
        projectIdPromise = null;
        throw error;
      });
    }
    return projectIdPromise;
  }
  let pendingCursor = 0;
  let goalCursor = 0;
  const lastReported = new Map();
  const inFlight = new Set();
  let lastPollError = null;
  let consecutivePollErrors = 0;
  let lastSuccessfulPollAt = null;
  let lastCompletedPollAt = null;
  let lastOperationalError = null;
  let operationalErrors = 0;
  let consecutiveUnhealthyPolls = 0;
  let pausedCorrections = Object.freeze([]);

  function recordPollError(error) {
    const code = diagnosticCode(error, "WORKER_POLL_ERROR");
    const previousCode = lastPollError?.code || null;
    lastPollError = Object.freeze({
      code,
      message: sanitizeDiagnostic(error?.message || "Worker polling failed", { maxChars: 512 }),
      at: new Date().toISOString()
    });
    consecutivePollErrors++;
    if (onError && (consecutivePollErrors === 1 || code !== previousCode ||
        consecutivePollErrors % 60 === 0)) {
      try {
        onError(Object.freeze({ workerId, ...lastPollError, consecutivePollErrors }));
      } catch { /* Operational logging must never kill the worker. */ }
    }
  }


  function reportOperationalError(stage, error, submissionId) {
    const code = diagnosticCode(error, "SUBMISSION_WORKER_ERROR");
    operationalErrors++;
    lastOperationalError = Object.freeze({ stage, submissionId, code,
      message: sanitizeDiagnostic(error?.message || "Worker operation failed", { maxChars: 512 }),
      at: new Date().toISOString() });
    const key = stage + ":" + code;
    const now = Date.now();
    if (lastReported.has(key) && now - lastReported.get(key) < 60000) return;
    if (lastReported.size >= 64) lastReported.clear();
    lastReported.set(key, now);
    if (onError) {
      try { onError(Object.freeze({
        workerId, stage, submissionId, code,
        message: sanitizeDiagnostic(error?.message || "Worker operation failed", { maxChars: 512 }),
        at: new Date(now).toISOString()
      })); } catch { /* Diagnostics must not change execution. */ }
    }
  }

  // Admission only queues the next attempt; it runs through the normal claim path.
  async function correct(submissionId) {
    if (!goalCorrection || stopping) return;
    try { await admitGoalCorrection({ store, projectRoot, submissionId }); }
    catch (error) { reportOperationalError("goal-correction", error, submissionId); }
  }

  // Recovery only reads terminal manifests and persists missing decisions.
  // It never claims a submission or dispatches a provider.
  async function recoverGoals() {
    if (!goalLoop || !store.listGoalLoopDecisions) return;
    const projectId = await workerProjectId();
    const allRows = await store.listRunSubmissions(projectId ? { projectId } : {});
    const rows = projectId ? allRows.filter((row) => row?.projectId === projectId) : allRows;
    const allDecisions = await store.listGoalLoopDecisions(projectId ? { projectId } : {});
    const decisions = projectId ? allDecisions.filter((row) => row?.projectId === projectId) : allDecisions;
    const existing = new Set(decisions.map((row) => row.submissionId));
    // A crash between decision and admission must not lose the correction.
    const corrected = new Set(rows.map((row) => row.correction?.parentSubmissionId).filter(Boolean));
    for (const decision of decisions) {
      if (decision.decision === "CORRECTIVE_REVIEW" && !corrected.has(decision.submissionId)) {
        await correct(decision.submissionId);
      }
    }
    const missing = rows.filter((row) => row.manifestId &&
      GOAL_TERMINALS.has(row.status) && !existing.has(row.id));
    if (!missing.length) return;
    const offset = goalCursor % missing.length;
    const batch = missing.slice(offset).concat(missing.slice(0, offset)).slice(0, pendingBatchLimit);
    goalCursor = offset + batch.length;
    for (const row of batch) {
      if (stopping) break;
      try {
        await assessSubmissionGoal({ store, submissionId: row.id });
        await correct(row.id);
      }
      catch (error) { reportOperationalError("goal-recovery", error, row.id); }
    }
  }

  async function performStep() {
    if (stopping) return { claimed: 0, outcomes: [] };
    const projectId = await workerProjectId();
    if (projectId === undefined) return { claimed: 0, outcomes: [] };
    const allQueued = (await store.listRunSubmissions({ status: "PENDING_WORKER", ...(projectId ? { projectId } : {}) }) || []);
    const queued = projectId ? allQueued.filter((row) => row?.projectId === projectId) : allQueued;
    const allPaused = (await store.listRunSubmissions({ status: "RECONCILIATION_REQUIRED", ...(projectId ? { projectId } : {}) }) || []).filter(isPausedCorrection);
    const paused = projectId ? allPaused.filter((row) => row?.projectId === projectId) : allPaused;
    // Turning the opt-in off also stops corrections queued while it was on. The pause is written to the store, so a
    // worker of an older version on the same queue cannot claim them either. Turning it on again resumes them.
    if (!goalCorrection) {
      for (const row of queued.filter((item) => item.correction)) {
        const result = await store.pauseRunSubmissionCorrection(row.id);
        if (isPausedCorrection(result)) paused.push(result);
      }
    }
    pausedCorrections = Object.freeze(goalCorrection ? [] : paused.map((row) => row.id));
    const pending = goalCorrection ? [...queued, ...paused] : queued.filter((row) => !row.correction);
    await recoverGoals();
    if (stopping) return { claimed: 0, outcomes: [] };
    const slots = Math.max(0, concurrency - inFlight.size);
    const offset = pending.length ? pendingCursor % pending.length : 0;
    const batch = pending.slice(offset).concat(pending.slice(0, offset))
      .slice(0, Math.min(slots, pendingBatchLimit));
    pendingCursor = offset + batch.length;
    if (batch.length === 0) return { claimed: 0, outcomes: [] };
    let claimed = 0;
    const executions = batch.map((row) => {
      const execution = superviseSubmissionOnce({
        store, submissionId: row.id, workerId, resumePaused: goalCorrection,
        verifyApproval: ports.verifyApproval,
        prepareRun: ports.prepareRun,
        dispatchRun: args => withWorkerLifetime(() => ports.dispatchRun(args)),
        releasePreparedRun: ports.releasePreparedRun,
        onClaim: () => { claimed++; },
        leaseMs, heartbeatMs
      }).finally(() => inFlight.delete(execution));
      inFlight.add(execution);
      return execution;
    });
    const settled = await Promise.allSettled(executions);
    const outcomes = [];
    for (const [index, entry] of settled.entries()) {
      if (entry.status !== "fulfilled") {
        reportOperationalError("supervision", entry.reason, batch[index].id);
        outcomes.push({ status: "SUPERVISION_ERROR", submissionId: batch[index].id, code: diagnosticCode(entry.reason, "SUBMISSION_WORKER_ERROR") });
        continue;
      }
      const value = entry.value || {};
      const outcome = {
        status: "COMPLETED_SUPERVISION",
        submissionStatus: value.submission?.status || null,
        submissionId: value.submission?.id || null,
        runId: value.runId || null,
        taskOutcomes: value.taskOutcomes || null
      };
      // A submission COMPLETED means only that the provider's Run(s)
      // finished. It NEVER proves a Goal was validated. Assess successful
      // as well as failed terminals through canonical verification/resolution.
      // Still read-only: no unattended correction is authorized by this step.
      if (goalLoop && outcome.submissionId &&
          GOAL_TERMINALS.has(outcome.submissionStatus)) {
        try {
          const assessment = await assessSubmissionGoal({ store, submissionId: outcome.submissionId });
          await correct(outcome.submissionId);
          outcome.goalLoop = {
            decision: assessment.decision.decision,
            reason: assessment.decision.reason || null,
            affectedTaskIds: [...assessment.decision.affectedTaskIds],
            preservedTaskIds: [...assessment.decision.preservedTaskIds]
          };
        } catch (error) {
          reportOperationalError("goal-assessment", error, outcome.submissionId);
          outcome.goalLoop = { decision: "ASSESSMENT_ERROR", code: diagnosticCode(error, "GOAL_LOOP_UNAVAILABLE") };
        }
      }
      outcomes.push(outcome);
    }
    return { claimed, outcomes };
  }

  function step() {
    if (stepPending) return stepPending;
    const errorsBefore = operationalErrors;
    stepPending = performStep().then(result => {
      const healthy = operationalErrors === errorsBefore;
      lastCompletedPollAt = new Date().toISOString();
      consecutivePollErrors = 0;
      if (healthy) {
        consecutiveUnhealthyPolls = 0;
        lastSuccessfulPollAt = lastCompletedPollAt;
      } else {
        consecutiveUnhealthyPolls++;
      }
      return { ...result, healthy };
    }, error => {
      consecutiveUnhealthyPolls++;
      recordPollError(error);
      throw error;
    }).finally(() => { stepPending = null; });
    return stepPending;
  }

  async function run() {
    stopping = false;
    while (!stopping) {
      let claimed = 0;
      try {
        const result = await step();
        claimed = result.healthy ? result.claimed : 0;
      } catch (error) {
        // Transient storage failures are recoverable but must be explainable.
        // step() recorded the failure; do not double-count it.
        claimed = 0;
      }
      if (claimed === 0) await sleep(pollIntervalMs);
    }
    await Promise.allSettled([...inFlight]);
  }

  return {
    workerId,
    step,
    run,
    async stop() {
      stopping = true;
      if (stepPending) await Promise.allSettled([stepPending]);
      await Promise.allSettled([...inFlight]);
    },
    diagnostics() {
      return Object.freeze({ workerId, stopping, inFlightCount: inFlight.size, pausedCorrections,
        health: consecutiveUnhealthyPolls > 0 ? "DEGRADED" : lastSuccessfulPollAt ? "HEALTHY" : "UNKNOWN",
        consecutivePollErrors, consecutiveUnhealthyPolls, operationalErrors,
        lastCompletedPollAt, lastSuccessfulPollAt, lastPollError, lastOperationalError });
    },
    get inFlightCount() { return inFlight.size; },
    get stopping() { return stopping; }
  };
}

module.exports = { createSubmissionWorker };
