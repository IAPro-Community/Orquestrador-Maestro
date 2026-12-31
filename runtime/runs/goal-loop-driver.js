"use strict";

const { matchesDurableTask } = require("../core/task-identity");
const crypto = require("node:crypto");
const { bad, validateID } = require("./submission-admission");
const { validateStoredExecutableManifest } = require("./executable-manifest");
const { approvedTaskContent } = require("./executable-submission");
const { assessGoalCorrection } = require("./goal-loop-policy");
const { resolveOutcomes } = require("./task-outcome-resolution");
const { estimateCost, addCosts, loadPricing } = require("../telemetry/cost-estimator");

const HASH = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const DECISIONS = new Set(["PASS", "CORRECTIVE_REVIEW", "BLOCKED_NEEDS_USER"]);
const MAX_EVIDENCE_ITEMS = 20;
const MAX_TASK_IDS = 32;

function diagnosticCode(error, fallback) {
  const code = String(error?.code || "");
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : fallback;
}

// A malformed operator price table must degrade the financial estimate, not
// the Goal assessment itself: the decision stays auditable and the cost is
// reported as unknown.
function safeLoadPricing() {
  try {
    return loadPricing();
  } catch {
    return null;
  }
}

const hash = (value) => crypto.createHash("sha256").update(value, "utf8").digest("hex");

/**
 * A durable, immutable Goal Loop audit record. The correction policy is
 * read-only; this record is its persisted evidence. It never dispatches.
 */
function validateGoalLoopDecision(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw bad("malformed goal loop decision", "RUN_STORE_CORRUPTED");
  }
  if (typeof row.id !== "string" || !SAFE_ID.test(row.id) ||
      row.schemaVersion !== 1 ||
      typeof row.submissionId !== "string" || !SAFE_ID.test(row.submissionId) ||
      typeof row.projectId !== "string" || !SAFE_ID.test(row.projectId) ||
      typeof row.planDigest !== "string" || !HASH.test(row.planDigest) ||
      typeof row.artifactDigest !== "string" || !HASH.test(row.artifactDigest) ||
      !DECISIONS.has(row.decision) ||
      (row.reason !== undefined && (typeof row.reason !== "string" || row.reason.length > 64)) ||
      typeof row.iteration !== "number" || !Number.isInteger(row.iteration) ||
      row.iteration < 1 || row.iteration > 20 ||
      typeof row.createdAt !== "string" || !Number.isFinite(Date.parse(row.createdAt)) ||
      !Array.isArray(row.failedTaskIds) || !Array.isArray(row.affectedTaskIds) ||
      !Array.isArray(row.preservedTaskIds) ||
      [row.failedTaskIds, row.affectedTaskIds, row.preservedTaskIds]
        .some((ids) => ids.length > MAX_TASK_IDS || new Set(ids).size !== ids.length) ||
      [...row.failedTaskIds, ...row.affectedTaskIds, ...row.preservedTaskIds]
        .some((id) => typeof id !== "string" || !SAFE_ID.test(id)) ||
      (row.decision === "CORRECTIVE_REVIEW" &&
        row.failedTaskIds.some((id) => !row.affectedTaskIds.includes(id))) ||
      row.affectedTaskIds.some((id) => row.preservedTaskIds.includes(id))) {
    throw bad("malformed goal loop decision payload", "RUN_STORE_CORRUPTED");
  }
  if (row.failureFingerprints !== undefined) {
    if (!row.failureFingerprints || typeof row.failureFingerprints !== "object" ||
        Array.isArray(row.failureFingerprints) ||
        Object.entries(row.failureFingerprints).some(([taskId, fingerprint]) =>
          !SAFE_ID.test(taskId) || typeof fingerprint !== "string" || !HASH.test(fingerprint))) {
      throw bad("malformed goal loop failure fingerprints", "RUN_STORE_CORRUPTED");
    }
  }
  if (row.usage === undefined || !row.usage || typeof row.usage !== "object" ||
      !Number.isInteger(row.usage.iterations) || row.usage.iterations < 0 ||
      (row.usage.totalCostUSD !== null &&
        (!Number.isFinite(row.usage.totalCostUSD) || row.usage.totalCostUSD < 0)) ||
      !Number.isFinite(row.usage.elapsedMs) || row.usage.elapsedMs < 0) {
    throw bad("malformed goal loop usage record", "RUN_STORE_CORRUPTED");
  }
  // Financial provenance is optional for historical records and mandatory to
  // be coherent when present: a per-iteration cost is either a real number or
  // an explicit unknown, and it can never exceed the cumulative total.
  if (row.usage.iterationCostUSD !== undefined &&
      row.usage.iterationCostUSD !== null &&
      (!Number.isFinite(row.usage.iterationCostUSD) || row.usage.iterationCostUSD < 0)) {
    throw bad("malformed goal loop iteration cost", "RUN_STORE_CORRUPTED");
  }
  if (typeof row.usage.iterationCostUSD === "number" &&
      typeof row.usage.totalCostUSD === "number" &&
      row.usage.iterationCostUSD > row.usage.totalCostUSD + 1e-9) {
    throw bad("iteration cost exceeds cumulative cost", "RUN_STORE_CORRUPTED");
  }
  if (row.usage.costBasis !== undefined &&
      (typeof row.usage.costBasis !== "string" || row.usage.costBasis.length < 1 ||
        row.usage.costBasis.length > 64)) {
    throw bad("malformed goal loop cost basis", "RUN_STORE_CORRUPTED");
  }
  return Object.freeze({
    id: row.id,
    schemaVersion: 1,
    submissionId: row.submissionId,
    projectId: row.projectId,
    planDigest: row.planDigest,
    artifactDigest: row.artifactDigest,
    decision: row.decision,
    ...(row.reason !== undefined ? { reason: row.reason } : {}),
    iteration: row.iteration,
    failedTaskIds: Object.freeze([...row.failedTaskIds]),
    affectedTaskIds: Object.freeze([...row.affectedTaskIds]),
    preservedTaskIds: Object.freeze([...row.preservedTaskIds]),
    ...(row.failureFingerprints !== undefined
      ? { failureFingerprints: Object.freeze({ ...row.failureFingerprints }) } : {}),
    usage: Object.freeze({
      iterations: row.usage.iterations,
      totalCostUSD: row.usage.totalCostUSD,
      ...(row.usage.iterationCostUSD !== undefined ? { iterationCostUSD: row.usage.iterationCostUSD } : {}),
      ...(row.usage.costBasis !== undefined ? { costBasis: row.usage.costBasis } : {}),
      elapsedMs: row.usage.elapsedMs
    }),
    createdAt: row.createdAt
  });
}

/**
 * Deterministic failure provenance: same task + same persisted failure
 * evidence yields the same fingerprint, so repeated failures are auditable.
 */
function failureFingerprint({ taskId, runStatus, verificationStatus }) {
  return hash(`${taskId}\0${runStatus}\0${verificationStatus || "none"}`);
}

async function collectTaskResults({ store, manifest, submission, taskOutcomes }) {
  if (!store?.getRun || !store?.listVerifications || !store?.listEvidence || !store?.getTask) {
    throw bad("canonical RunStore readers are required for goal assessment",
      "GOAL_LOOP_UNAVAILABLE");
  }
  const semanticTask = async (taskId) => {
    const legacyId = `exec-${manifest.planDigest.slice(0, 16)}-${taskId}`.slice(0, 200);
    const persistedId = manifest.projectId ? require("./executable-submission").approvedPlanTaskId(manifest.projectId, manifest.planDigest, taskId) : legacyId;
    const persisted = await store.getTask(persistedId) || (persistedId !== legacyId ? await store.getTask(legacyId) : null);
    if (manifest.projectId && (persisted?.projectId !== manifest.projectId || persisted?.metadata?.executablePlanDigest !== manifest.planDigest)) throw bad("Approved plan task scope mismatch", "EXECUTABLE_ARTIFACT_MISMATCH");
    const semantic = persisted?.metadata?.semantic;
    if (!semantic || semantic.id !== taskId) {
      throw bad("approved task content is not resolvable for goal assessment",
        "EXECUTABLE_ARTIFACT_MISMATCH");
    }
    return semantic;
  };
  const failedDeps = (taskId) => (manifest.tasks.find((task) => task.taskId === taskId)?.dependsOn || [])
    .filter((dep) => taskOutcomes[dep] && taskOutcomes[dep] !== "completed");
  const results = new Map();
  for (const task of manifest.tasks) {
    // A correction keeps earlier validated Runs under their own submission.
    const preserved = submission.correction?.preserved?.[task.taskId];
    const runId = preserved?.runId || submission.taskRuns?.[task.taskId];
    const owner = preserved ? await store.getRunSubmission(preserved.submissionId) : submission;
    if (preserved && !owner) throw bad("preserved Run owner submission is missing", "RUN_STORE_CORRUPTED");
    if (!runId) {
      const deps = failedDeps(task.taskId);
      results.set(task.taskId, {
        status: "failed",
        error: deps.length > 0
          ? `blocked by failed dependency: ${deps.join(",")}`
          : `blocked by ${taskOutcomes[task.taskId] || "unknown"}`
      });
      continue;
    }
    const run = await store.getRun(runId);
    if (!run) throw bad("bound task Run is missing from the RunStore", "RUN_STORE_CORRUPTED");
    // Verification IDs are not Run IDs. Resolve the canonical Run association
    // and refuse ambiguous records rather than choosing a potentially stale check.
    const checks = await store.listVerifications({ runId });
    const verification = Array.isArray(checks) && checks.length === 1 &&
      checks[0]?.runId === runId ? checks[0] : null;
    if (run.status === "completed") {
      // The approved plan's namespace is used for the *stored plan Task*,
      // but createRun deliberately persists a Run under the semantic taskId
      // (runtime/core/task-identity.js). Never confuse those two identities.
      // Require the Run/task/verification/evidence linkage to agree, without
      // trusting arbitrary provider text or cross-run receipts.
      const rawEvidence = await store.listEvidence({ runId }) || [];
      const modern = run.metadata?.durableSubmissionId || run.metadata?.durableManifestId;
      const boundTask = (modern ? matchesDurableTask(run, await store.getTask(run.taskId), owner, task.taskId) : run.taskId === task.taskId) &&
        run.metadata?.semanticTaskId === task.taskId &&
        run.metadata?.semanticTask?.id === task.taskId;
      // Old, unclassified evidence or agent-reported claims are not proof.
      // Only Maestro's run of an approved check mints DETERMINISTIC_VERIFIED
      // criterion receipts; provider claims are recorded as AGENT_REPORTED.
      const evidence = verification?.runId === runId && boundTask &&
        run.metadata?.evidencePolicyVersion === 1
        ? rawEvidence.filter((item) => item?.runId === runId &&
            item.taskId === run.taskId && item.verificationId === verification.id &&
            item.producer === "DETERMINISTIC_VERIFIED" &&
            item.metadata?.provenance === "DETERMINISTIC_VERIFIED")
          .slice(0, MAX_EVIDENCE_ITEMS)
          // Binding checked above: completion rules key on the plan task id.
          .map((item) => ({ ...item, taskId: task.taskId }))
        : [];
      results.set(task.taskId, {
        status: "completed",
        verification,
        evidence,
        resolutionState: run.metadata?.resolution?.outcome?.state || null,
        qualityFindings: run.metadata?.qualityFindings || []
      });
    } else {
      results.set(task.taskId, {
        status: "failed",
        // Only a verifier that ran on untouched inputs justifies a correction.
        correctable: verification?.status === "failed" &&
          verification.metadata?.inputIntegrity?.status === "BOUNDED_INPUTS_MATCH",
        error: `task run ended ${run.status}`,
        verification,
        failureFingerprint: failureFingerprint({
          taskId: task.taskId, runStatus: run.status,
          verificationStatus: manifest.goalPolicy
            ? JSON.stringify((verification?.checks || []).filter((check) => check.exitCode !== 0)
              .map((check) => [check.name, check.exitCode]))
            : verification?.status
        })
      });
    }
  }
  return { results, semanticTasks: await Promise.all(manifest.tasks.map((task) => semanticTask(task.taskId))) };
}

// Decisions are immutable per terminal submission. A later invocation must
// replay the persisted result, never recompute a new verdict from changed
// history or mutable verification state.
function decisionFromRecord(row) {
  return Object.freeze({
    schemaVersion: 1, authority: "MAESTRO", planDigest: row.planDigest,
    executionEnabled: false, requiresApproval: row.decision !== "PASS",
    decision: row.decision, ...(row.reason !== undefined ? { reason: row.reason } : {}),
    failedTaskIds: row.failedTaskIds, affectedTaskIds: row.affectedTaskIds,
    preservedTaskIds: row.preservedTaskIds
  });
}

async function readExistingDecision(store, submission) {
  const rows = await store.listGoalLoopDecisions({ submissionId: submission.id });
  if (!Array.isArray(rows) || rows.length > 1) {
    throw bad("multiple or unreadable immutable Goal decisions", "GOAL_LOOP_DECISION_CONFLICT");
  }
  if (rows.length === 0) return null;
  const record = validateGoalLoopDecision(rows[0]);
  if (record.submissionId !== submission.id || record.projectId !== submission.projectId ||
      record.planDigest !== submission.planDigest || record.artifactDigest !== submission.artifactDigest) {
    throw bad("Goal decision does not match submission identity", "GOAL_LOOP_DECISION_CONFLICT");
  }
  return Object.freeze({ decision: decisionFromRecord(record), record });
}

/**
 * Evidence-bound cost of the submission being assessed, plus the cumulative
 * spend of the same approved artifact across earlier iterations.
 *
 * The value comes from the provider's own billed number or from
 * provider-reported tokens multiplied by an operator-maintained price table.
 * Anything else stays null: a Goal correction must never be unlocked by an
 * invented (or optimistically partial) total.
 */
async function collectSubmissionCost({ store, submission, history = [], pricing = null } = {}) {
  if (typeof store?.listExecutions !== "function") {
    return Object.freeze({ currentUSD: null, totalCostUSD: null, basis: "unavailable", reason: "EXECUTIONS_UNREADABLE", unknown: Object.freeze([]), invocations: 0 });
  }
  const usages = [];
  const taskRuns = submission?.taskRuns && typeof submission.taskRuns === "object" ? submission.taskRuns : {};
  for (const runId of Object.values(taskRuns)) {
    const executions = typeof runId === "string" && SAFE_ID.test(runId)
      ? await store.listExecutions({ runId }) : null;
    // A dispatched Run counts at least once, as in providerCalls(). Preserve
    // missing telemetry so the estimator marks the whole total unknown.
    if (!Array.isArray(executions) || executions.length === 0) usages.push(null);
    else for (const execution of executions) usages.push(execution?.metadata?.usage);
  }
  const current = estimateCost({ usages, pricing });
  // What was certainly spent, even when another call reported nothing. Never shown as the total.
  const knownUSD = usages.map((usage) => estimateCost({ usages: [usage], pricing }).usd)
    .filter((usd) => usd !== null).reduce((sum, usd) => addCosts([sum, usd]), 0);
  // The stored `totalCostUSD` is cumulative, so only the highest iteration is
  // added to; summing every record would count previous spend twice.
  const latest = history.reduce((best, row) =>
    (best === null || (Number(row?.iteration) || 0) > (Number(best?.iteration) || 0) ? row : best), null);
  const priorTotal = latest ? (latest.usage?.totalCostUSD ?? null) : 0;
  const total = current.usd === null ? null : addCosts([priorTotal, current.usd]);
  let basis = current.basis;
  if (latest && current.usd !== null) {
    const priorBasis = latest.usage?.costBasis ?? null;
    const priorHasCost = typeof priorTotal === "number" && priorTotal > 0;
    if (current.invocations === 0) basis = priorBasis || (priorHasCost ? "mixed" : basis);
    else if (priorBasis ? priorBasis !== current.basis : priorHasCost) basis = "mixed";
  }
  return Object.freeze({
    currentUSD: current.usd,
    knownUSD,
    totalCostUSD: total,
    basis,
    reason: current.usd === null ? (current.unknown[0]?.reason || "COST_UNAVAILABLE") : null,
    unknown: current.unknown,
    invocations: current.invocations
  });
}

// Maximum number of corrections; a full chain has the original submission
// plus up to six corrections (seven links), matching normalizeCorrection's
// iteration bound.
const GOAL_CHAIN_DEPTH = 6;

/** The original submission followed by every correction up to this one. */
async function goalChain(store, submission) {
  const chain = [submission];
  const seen = new Set([submission?.id]);
  while (chain[0].correction) {
    const parentId = chain[0].correction.parentSubmissionId;
    if (seen.has(parentId) || chain.length > GOAL_CHAIN_DEPTH) {
      throw bad("correction chain is corrupt or exceeds the allowed depth", "RUN_STORE_CORRUPTED");
    }
    const parent = await store.getRunSubmission(parentId);
    if (!parent) throw bad("correction parent is missing", "RUN_STORE_CORRUPTED");
    seen.add(parent.id);
    chain.unshift(parent);
  }
  return chain;
}

// Calls, time and reported cost already used by an approved Goal, from the first submission on.
async function goalUsage(store, submission, now = Date.now()) {
  const chain = await goalChain(store, submission);
  let knownCostUSD = 0;
  const pricing = safeLoadPricing();
  for (const link of chain) {
    // Missing telemetry stays unknown here; calls and time still limit it.
    try { knownCostUSD = addCosts([knownCostUSD, (await collectSubmissionCost({ store, submission: link, pricing })).knownUSD || 0]); } catch { /* unknown */ }
  }
  return { knownCostUSD, providerCalls: await providerCalls(store, chain), elapsedMs: Math.max(0, now - Date.parse(chain[0].createdAt)) };
}

async function providerCalls(store, chain) {
  let calls = 0;
  for (const row of chain) {
    for (const runId of Object.values(row.taskRuns || {})) {
      calls += Math.max(1, ((await store.listExecutions?.({ runId })) || []).length);
    }
  }
  return calls;
}

/**
 * Assess a finished submission with the read-only correction policy and
 * persist the decision as a durable audit record. Corrective dispatch is
 * NOT performed here: a CORRECTIVE_REVIEW must be re-admitted through
 * runs.submit with fresh human approval within the approved budget.
 */
async function assessSubmissionGoal({
  store, submissionId, now = new Date(), pricing
} = {}) {
  validateID(submissionId, "submissionId");
  if (!store?.getRunSubmission || !store?.listGoalLoopDecisions || !store?.saveGoalLoopDecision) {
    throw bad("canonical RunStore with goal decisions is required", "GOAL_LOOP_UNAVAILABLE");
  }
  const submission = await store.getRunSubmission(submissionId);
  if (!submission?.manifestId) {
    throw bad("goal assessment requires a manifest-bound submission", "GOAL_LOOP_UNAVAILABLE");
  }
  if (!["COMPLETED", "FAILED", "BLOCKED", "TIMED_OUT"].includes(submission.status)) {
    throw bad("goal assessment requires a terminal submission", "GOAL_LOOP_INVALID_STATE");
  }
  const existingDecision = await readExistingDecision(store, submission);
  if (existingDecision) return existingDecision;
  const manifest = validateStoredExecutableManifest(
    await store.getExecutableManifest(submission.manifestId));

  // Raw per-task statuses for dependency reasoning. Tasks without a bound
  // Run were dependency-blocked by the supervisor and never dispatched.
  const taskOutcomes = {};
  for (const task of manifest.tasks) {
    const runId = submission.correction?.preserved?.[task.taskId]?.runId ||
      submission.taskRuns?.[task.taskId];
    if (runId) {
      const run = await store.getRun(runId);
      taskOutcomes[task.taskId] = run?.status || "unknown";
    } else {
      taskOutcomes[task.taskId] = "blocked";
    }
  }
  const { results, semanticTasks } = await collectTaskResults({
    store, manifest, submission, taskOutcomes
  });

  // Lineage: every prior decision over the same approved artifact, bounded.
  // Decisions of the submission under assessment are excluded: a replay of
  // the same terminal evidence must not count itself as a new iteration.
  const chain = await goalChain(store, submission);
  const history = (await store.listGoalLoopDecisions({ projectId: submission.projectId }) || [])
    .filter((row) => row.artifactDigest === submission.artifactDigest &&
      row.submissionId !== submissionId &&
      chain.some((link) => link.id === row.submissionId))
    .slice(-100);
  const priorEntries = history.flatMap((row) =>
    Object.entries(row.failureFingerprints || {})
      .map(([taskId, fingerprint]) => ({ taskId, failureFingerprint: fingerprint })));
  const failureFingerprints = {};
  for (const [taskId, result] of results) {
    if (result?.failureFingerprint) failureFingerprints[taskId] = result.failureFingerprint;
  }

  const elapsedMs = Math.max(0, now.getTime() - Date.parse((chain?.[0] || submission).createdAt));
  let cost, knownCostUSD = 0;
  const prices = pricing === undefined ? safeLoadPricing() : pricing;
  try {
    cost = await collectSubmissionCost({
      store, submission, history,
      pricing: prices
    });
    for (const link of chain || []) {
      const { knownUSD } = await collectSubmissionCost({ store, submission: link, pricing: prices });
      knownCostUSD = addCosts([knownCostUSD, knownUSD || 0]);
    }
  } catch (error) {
    cost = Object.freeze({
      currentUSD: null, totalCostUSD: null, basis: "unavailable",
      reason: diagnosticCode(error, "COST_TELEMETRY_UNAVAILABLE"),
      unknown: Object.freeze([]), invocations: 0
    });
  }
  const decision = assessGoalCorrection({
    tasks: semanticTasks,
    results,
    planDigest: manifest.planDigest,
    limits: {
      // Without an approved goalPolicy a correction always needs fresh approval.
      maxIterations: manifest.goalPolicy ? manifest.goalPolicy.maxCorrections + 1 : 3,
      maxRepeatSameFailure: 2,
      maxTotalCostUSD: submission.maxCostUSD,
      maxDurationMs: manifest.goalPolicy?.maxDurationMs || submission.maxDurationMs,
      ...(manifest.goalPolicy ? { bounded: {
        maxProviderCalls: manifest.goalPolicy.maxProviderCalls,
        knownCostUSD,
        providerCalls: await providerCalls(store, chain)
      } } : {})
    },
    usage: {
      iterations: history.length + 1,
      totalCostUSD: cost.totalCostUSD,
      elapsedMs
    },
    history: priorEntries,
    failureFingerprints
  });
  const iteration = history.length + 1;
  // The store enforces one immutable decision per terminal submission.
  const record = validateGoalLoopDecision({
    // Keep the existing ID format for historical compatibility; uniqueness
    // is enforced by the canonical submission identity in the store.
    id: `goal-${hash(`${submissionId}\0${decision.decision}\0${decision.reason || ""}\0${[...decision.failedTaskIds].sort().join(",")}`).slice(0, 40)}`,
    schemaVersion: 1,
    submissionId,
    projectId: submission.projectId,
    planDigest: manifest.planDigest,
    artifactDigest: submission.artifactDigest,
    decision: decision.decision,
    reason: decision.reason,
    iteration,
    failedTaskIds: [...decision.failedTaskIds],
    affectedTaskIds: [...decision.affectedTaskIds],
    preservedTaskIds: [...decision.preservedTaskIds],
    failureFingerprints,
    usage: {
      iterations: history.length + 1,
      totalCostUSD: cost.totalCostUSD,
      iterationCostUSD: cost.currentUSD,
      costBasis: cost.basis,
      elapsedMs
    },
    createdAt: now.toISOString()
  });
  try {
    await store.saveGoalLoopDecision(record);
  } catch (error) {
    if (error?.code !== "GOAL_LOOP_DECISION_CONFLICT") throw error;
    // Another process may have committed the first decision while we assessed.
    const winner = await readExistingDecision(store, submission);
    if (winner) return winner;
    throw error;
  }
  return Object.freeze({ decision: decisionFromRecord(record), record });
}

module.exports = { validateGoalLoopDecision, assessSubmissionGoal, failureFingerprint, collectTaskResults, collectSubmissionCost, goalChain, goalUsage };
