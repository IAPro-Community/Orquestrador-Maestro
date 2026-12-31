"use strict";
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { validateStoredExecutableManifest } = require("./executable-manifest");
const safe = (value, maxChars = 128) => typeof value === "string" ? sanitizeDiagnostic(value, {maxChars}) : null;
const active = new Set(["pending", "running", "queued"]);
const pendingStatuses = new Set(["pending", "running", "queued"]);

// Bounded, sanitized projection of a manifest-bound multi-task submission.
// Each task is resolved from its own persisted Run, Verification and
// deterministic criterion receipts; no command, prompt or output is exposed.
async function buildDagProjection({ store, submission }) {
  if (!submission?.manifestId || typeof store?.getExecutableManifest !== "function") return null;
  let manifest;
  try {
    manifest = validateStoredExecutableManifest(
      await store.getExecutableManifest(submission.manifestId));
  } catch {
    return null;
  }
  if (!Array.isArray(manifest.tasks) || manifest.tasks.length <= 1) return null;
  const taskRuns = submission.taskRuns && typeof submission.taskRuns === "object" && !Array.isArray(submission.taskRuns)
    ? submission.taskRuns : {};
  const preserved = submission.correction?.preserved && typeof submission.correction.preserved === "object" && !Array.isArray(submission.correction.preserved)
    ? submission.correction.preserved : {};
  const tasks = [];
  for (const manifestTask of manifest.tasks.slice(0, 32)) {
    const taskId = manifestTask.taskId;
    const preservedBinding = preserved[taskId] && typeof preserved[taskId] === "object"
      ? preserved[taskId] : null;
    const runId = preservedBinding?.runId || taskRuns[taskId] || null;
    const entry = {
      taskId: safe(taskId), runId: safe(runId), preserved: Boolean(preservedBinding),
      status: null, verification: null, resolutionState: null,
      deterministicProofs: 0, requiresCriterionProofs: false
    };
    if (!runId) {
      entry.status = "not_dispatched";
      tasks.push(Object.freeze(entry));
      continue;
    }
    let boundRun = null;
    try { boundRun = await store.getRun(runId); } catch { boundRun = null; }
    if (!boundRun) {
      entry.status = "missing";
      tasks.push(Object.freeze(entry));
      continue;
    }
    entry.status = safe(boundRun.status) || "unknown";
    entry.resolutionState = safe(boundRun.metadata?.resolution?.outcome?.state);
    entry.requiresCriterionProofs = boundRun.metadata?.evidencePolicyVersion === 1 &&
      (boundRun.metadata?.semanticTask?.acceptanceCriteria || []).length > 0;
    let runChecks = [];
    try { runChecks = await store.listVerifications({ runId }) || []; } catch { runChecks = []; }
    const runVerification = Array.isArray(runChecks) && runChecks.length === 1 &&
      runChecks[0]?.runId === runId ? runChecks[0] : null;
    if (runVerification) {
      entry.verification = Object.freeze({
        id: safe(runVerification.id),
        status: safe(runVerification.status),
        integrity: safe(runVerification.metadata?.inputIntegrity?.status),
        applicability: safe(runVerification.metadata?.applicability),
        checks: Array.isArray(runVerification.checks) ? runVerification.checks.length : 0
      });
    }
    if (boundRun.status === "completed" && runVerification &&
        boundRun.metadata?.evidencePolicyVersion === 1 &&
        typeof store.listEvidence === "function") {
      let items = [];
      try {
        const listed = await store.listEvidence({ runId });
        items = Array.isArray(listed) ? listed : [];
      } catch { items = []; }
      entry.deterministicProofs = items.filter((item) => item &&
        item.runId === runId && item.taskId === boundRun.taskId &&
        item.verificationId === runVerification.id &&
        item.producer === "DETERMINISTIC_VERIFIED" &&
        item.metadata?.provenance === "DETERMINISTIC_VERIFIED").length;
    }
    tasks.push(Object.freeze(entry));
  }
  const count = (status) => tasks.filter((item) => item.status === status).length;
  return Object.freeze({
    manifestId: safe(submission.manifestId),
    taskCount: tasks.length,
    counts: Object.freeze({
      completed: count("completed"),
      failed: count("failed"),
      blocked: count("blocked"),
      timed_out: count("timed_out"),
      cancelled: count("cancelled"),
      pending: tasks.filter((item) => pendingStatuses.has(item.status)).length,
      missing: count("missing"),
      not_dispatched: count("not_dispatched")
    }),
    tasks: Object.freeze(tasks)
  });
}
async function buildRunReport({ store, runId, projectId }) {
  const run = await store.getRun(runId);
  if (!run) return null;
  const task = await store.getTask(run.taskId);
  if (!task || task.projectId !== projectId) return null;
  const [rawChecks, rawEvidence, rawSubmissions] = await Promise.all([
    store.listVerifications({runId}), store.listEvidence({runId}), store.listRunSubmissions({projectId})
  ]);
  const checks = Array.isArray(rawChecks) ? rawChecks : [];
  const evidence = Array.isArray(rawEvidence) ? rawEvidence : [];
  const submissions = Array.isArray(rawSubmissions)
    ? rawSubmissions.filter(row => row && typeof row === "object")
    : [];
  const linked = submissions.filter(row => (
    row.runId === runId ||
    (row.taskRuns && typeof row.taskRuns === "object" && !Array.isArray(row.taskRuns) && Object.values(row.taskRuns).includes(runId))
  ));
  const verification = checks.length === 1 && checks[0]?.runId === runId ? checks[0] : null;
  const verificationChecks = Array.isArray(verification?.checks) ? verification.checks : [];
  const outcome = run.metadata?.resolution?.outcome || null;
  const integrity = verification?.metadata?.inputIntegrity;
  const reasons = [];
  if (linked.some(row => row.status === "RECONCILIATION_REQUIRED" ||
      (["CLAIMED","DISPATCHED","CANCEL_REQUESTED"].includes(row.status) &&
      Date.parse(row.leaseExpiresAt || "") <= Date.now()))) {
    reasons.push({code:"LEASE_RECONCILIATION_REQUIRED", action:"Inspect admissions and reconcile expired leases; never redispatch uncertain work."});
  }
  if (linked.length > 1) reasons.push({code:"AMBIGUOUS_SUBMISSION",action:"Inspect canonical Run bindings before accepting results."});
  if (active.has(run.status)) reasons.push({code:"RUN_NOT_TERMINAL",action:"Inspect active worker/provider; do not assume completion."});
  else if (run.status !== "completed") reasons.push({code:"RUN_NOT_COMPLETED",action:"Review failure or cancellation and request approval for a new submission if needed."});
  if (checks.length > 1) reasons.push({code:"AMBIGUOUS_VERIFICATION",action:"Resolve conflicting verification records."});
  else if (!verification) reasons.push({code:"VERIFICATION_MISSING",action:"Obtain canonical verification evidence."});
  else if (integrity?.status === "DRIFT_DETECTED") reasons.push({code:"VERIFICATION_INPUT_DRIFT",action:"Review changed verifier inputs and obtain fresh approval."});
  else if (verification.status !== "passed" && verification.metadata?.applicability !== "not_applicable") reasons.push({code:"VERIFICATION_NOT_PASSED",action:"Inspect failing or skipped checks."});
  if (outcome?.state !== "validated") reasons.push({code:"ACCEPTANCE_NOT_VALIDATED",action:"Review criteria and independent evidence; a completed provider is not proof."});
  const counts = {reported:0, deterministic:0, unclassified:0};
  for (const item of evidence) {
    if (item.runId !== runId || item.taskId !== task.id || !verification || item.verificationId !== verification.id) continue;
    if (["REQUEST_REPORTED","AGENT_REPORTED"].includes(item.producer)) counts.reported++;
    else if (item.producer === "DETERMINISTIC_VERIFIED" && item.metadata?.provenance === "DETERMINISTIC_VERIFIED" && run.metadata?.evidencePolicyVersion === 1) counts.deterministic++;
    else counts.unclassified++;
  }
  if (run.metadata?.evidencePolicyVersion === 1 && counts.deterministic === 0 && (run.metadata?.semanticTask?.acceptanceCriteria || []).length) reasons.push({code:"CRITERION_PROOF_MISSING", action:"Independent per-criterion proof is not available; do not treat this run as certified."});
  // The whole bounded-correction chain this Run belongs to, oldest first.
  const rootOf = row => row.correction?.rootSubmissionId || row.id;
  const roots = new Set(linked.map(rootOf));
  const chain = submissions.filter(row => roots.has(rootOf(row)))
    .sort((a, b) => (a.correction?.iteration || 0) - (b.correction?.iteration || 0)).slice(0, 8);
  const rawDecisions = chain.length && store.listGoalLoopDecisions
    ? await store.listGoalLoopDecisions({projectId})
    : [];
  const decisions = Array.isArray(rawDecisions)
    ? rawDecisions.filter((item) => item && typeof item === "object" && chain.some((row) => row.id === item.submissionId))
    : [];
  const attempts = chain.map(row => {
    const records = decisions.filter(item => item.submissionId === row.id);
    const record = records.length === 1 ? records[0] : null;
    const cost = record?.usage?.totalCostUSD;
    return {submissionId:safe(row.id), status:safe(row.status),
      decision: record ? safe(record.decision) : (records.length > 1 ? "AMBIGUOUS_GOAL_DECISION" : null),
      stopReason: safe(record?.reason || row.cancelReason || row.pause?.reason),
      totalCostUSD: typeof cost === "number" && Number.isFinite(cost) ? cost : "desconhecido"};
  });
  const decidedAttempt = [...attempts].reverse().find(item => item.decision) || attempts.at(-1) || null;
  // Fail closed when a Run is bound to more than one submission: do not pick
  // one submission's manifest and present it as the DAG of the Run.
  const owningSubmission = linked.length === 1 ? linked[0] : null;
  const dag = owningSubmission ? await buildDagProjection({ store, submission: owningSubmission }) : null;
  if (dag) {
    if (dag.tasks.some((item) => item.status !== "completed")) {
      reasons.push({code:"DAG_TASK_NOT_COMPLETED", action:"Inspect every task Run in dag; incomplete or failed tasks block a validated DAG."});
    }
    if (dag.tasks.some((item) => item.status === "completed" &&
        (!item.verification || (item.verification.status !== "passed" &&
          item.verification.applicability !== "not_applicable")))) {
      reasons.push({code:"DAG_VERIFICATION_INCOMPLETE", action:"Inspect verification of every completed task in dag."});
    }
    if (dag.tasks.some((item) => item.status === "completed" &&
        item.resolutionState !== "validated")) {
      reasons.push({code:"DAG_ACCEPTANCE_NOT_VALIDATED", action:"Inspect Resolution state of every completed task in dag."});
    }
    if (dag.tasks.some((item) => item.status === "completed" &&
        item.requiresCriterionProofs && item.deterministicProofs === 0)) {
      reasons.push({code:"DAG_CRITERION_PROOF_MISSING", action:"Independent per-criterion proof is missing for at least one completed task."});
    }
  }
  const modelLock = run.metadata?.modelLock || null;
  const routeOutcome = run.metadata?.routeOutcome || null;
  const contextPerformance = run.metadata?.cognitiveTelemetry?.contextPerformance || null;
  const checkpoint = run.metadata?.providerCheckpoint || (await (async () => {
    if (!store.listArtifacts) return null;
    const rows = await store.listArtifacts({ runId });
    const row = Array.isArray(rows)
      ? rows.find((item) => item?.type === "CHECKPOINT" && item.metadata?.kind === "provider-checkpoint")
      : null;
    return row?.metadata || null;
  })());
  const resumePlan = checkpoint ? require("../resolution/checkpoint/resume-state").checkpointResumePlan(checkpoint) : null;
  return Object.freeze({
    goal: decidedAttempt && attempts.some(item => item.decision) ? {attempts, verdict:decidedAttempt.decision || "desconhecido",
      stopReason:(attempts.at(-1)?.stopReason || decidedAttempt.stopReason || null),
      totalCostUSD:(attempts.at(-1)?.totalCostUSD ?? decidedAttempt.totalCostUSD ?? "desconhecido")} : null,
    schemaVersion:1, authority:"MAESTRO", readOnly:true, executionEnabled:false,
    runId:safe(run.id), taskId:safe(task.id), status:safe(run.status), provider:safe(run.providerId),
    resolution:{state:safe(outcome?.state), reason:safe(outcome?.reason,512)},
    model: {
      requested: safe(modelLock?.requested || run.metadata?.interactiveSession?.requestedModel || null),
      observed: Array.isArray(modelLock?.observed) ? modelLock.observed.slice(0, 8).map((value) => safe(value)) : [],
      verified: modelLock ? modelLock.verified === true : null,
      code: safe(modelLock?.code || null)
    },
    routing: routeOutcome ? {
      selectedProvider: safe(routeOutcome.selectedProvider),
      selectedModel: safe(routeOutcome.selectedModel),
      observedProvider: safe(routeOutcome.observedProvider),
      observedModel: safe(routeOutcome.observedModel),
      matched: routeOutcome.matched === true,
      outcome: safe(routeOutcome.outcome),
      policyId: safe(routeOutcome.policyId),
      policyFingerprint: safe(routeOutcome.policyFingerprint)
    } : null,
    context: contextPerformance ? {
      estimatedTokens: Number.isFinite(contextPerformance.contextEstimatedTokens) ? contextPerformance.contextEstimatedTokens : null,
      selectedItems: Number.isInteger(contextPerformance.selectedItems) ? contextPerformance.selectedItems : null,
      discoveredItems: Number.isInteger(contextPerformance.discoveredItems) ? contextPerformance.discoveredItems : null,
      deduplicatedItems: Number.isInteger(contextPerformance.deduplicatedItems) ? contextPerformance.deduplicatedItems : null,
      contextDigest: safe(contextPerformance.contextDigest),
      providerTokensComplete: contextPerformance.providerTokens?.complete === true,
      tokenEfficiency: Number.isFinite(contextPerformance.tokenEfficiency) ? contextPerformance.tokenEfficiency : null,
      contextLedgerEntries: Number.isInteger(contextPerformance.contextLedgerEntries) ? contextPerformance.contextLedgerEntries : null,
      contextLedgerBytes: Number.isInteger(contextPerformance.contextLedgerBytes) ? contextPerformance.contextLedgerBytes : null,
      contextLedgerDeduplicated: Number.isInteger(contextPerformance.contextLedgerDeduplicated) ? contextPerformance.contextLedgerDeduplicated : null,
      briefUsedChars: Number.isInteger(contextPerformance.briefUsedChars) ? contextPerformance.briefUsedChars : null,
      budgetOverrun: typeof contextPerformance.budgetOverrun === "boolean" ? contextPerformance.budgetOverrun : null
    } : null,
    resume: resumePlan ? {
      resumable: resumePlan.resumable,
      reason: safe(resumePlan.reason),
      gitBinding: safe(resumePlan.gitBinding),
      checkpointId: safe(resumePlan.checkpointId),
      providerId: safe(resumePlan.providerId),
      filesChanged: resumePlan.filesChanged.slice(0, 32).map((value) => safe(value)),
      failureReason: safe(resumePlan.failureReason),
      limitation: safe(resumePlan.limitation, 512)
    } : null,
    verification:verification?{id:safe(verification.id),status:safe(verification.status),integrity:safe(integrity?.status),headCommit:safe(integrity?.headCommit),workspaceId:safe(integrity?.workspaceId),
      checks:verificationChecks.slice(0,100).map(check=>({name:safe(check?.name),exitCode:Number.isInteger(check?.exitCode)?check.exitCode:null}))}:null,
    evidence:counts, submissions:linked.slice(0,32).map(row=>({id:safe(row.id),status:safe(row.status),leaseExpiresAt:safe(row.leaseExpiresAt)})),
    ...(dag ? { dag } : {}),
    assessment:reasons.length?"REVIEW_REQUIRED":"RECORDED_VALIDATION", blockers:reasons,
    certification:"NOT_A_PROVIDER_HOMOLOGATION", safeToRedispatch:false
  });
}
module.exports = {buildRunReport};
