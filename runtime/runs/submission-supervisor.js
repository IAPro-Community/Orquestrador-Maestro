"use strict";

const { validateID, isPausedCorrection, bad } = require("./submission-admission");
const { validateStoredExecutableManifest } = require("./executable-manifest");
const { goalUsage } = require("./goal-loop-driver");

const TERMINAL_BY_RUN_STATUS = Object.freeze({
  completed: "COMPLETED",
  failed: "FAILED",
  blocked: "BLOCKED",
  timed_out: "TIMED_OUT",
  cancelled: "CANCELLED"
});
// A manifest reserves at most five distinct worktrees, so at most five
// independent tasks can have disjoint write scopes at once.
const MAX_PARALLEL_TASKS = 5;

function requirePort(name, value) {
  if (typeof value !== "function") {
    throw bad(name + " must be a trusted Maestro callback", "SUBMISSION_SUPERVISOR_UNAVAILABLE");
  }
}

function approvalSubject(row, manifest) {
  return Object.freeze({
    submissionId: row.id, projectId: row.projectId,
    requestDigest: row.requestDigest, manifestId: row.manifestId || null,
    planDigest: row.planDigest, artifactDigest: row.artifactDigest,
    approvalDigest: row.approvalDigest, workspaceFingerprint: row.workspaceFingerprint,
    taskCount: row.taskCount, maxCostUSD: row.maxCostUSD,
    maxAttempts: row.maxAttempts, maxDurationMs: row.maxDurationMs,
    providers: Object.freeze([...row.providers]),
    ...(manifest ? {
      executableTasks: Object.freeze(manifest.tasks.map((task) => Object.freeze({
        taskId: task.taskId, providerId: task.providerId, modelId: task.modelId,
        promptDigest: task.promptDigest, acceptanceDigest: task.acceptanceDigest,
        workspaceFingerprint: task.workspaceFingerprint, branch: task.branch,
        headCommit: task.headCommit
      })))
    } : {})
  });
}

// Deterministic Kahn topological order; the manifest itself already rejects
// cycles, so an unorderable graph is a corrupted store and must fail closed.
function topoOrder(tasks) {
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  const remaining = new Map(tasks.map((task) => [task.taskId, [...task.dependsOn]]));
  const ordered = [];
  while (remaining.size > 0) {
    const ready = [...remaining.entries()]
      .filter(([, deps]) => deps.every((dep) => !remaining.has(dep)))
      .map(([id]) => id);
    if (ready.length === 0) throw bad("manifest dependencies are cyclic", "RUN_STORE_CORRUPTED");
    for (const id of ready.sort()) {
      ordered.push(byId.get(id));
      remaining.delete(id);
    }
  }
  return ordered;
}

/**
 * Execute one already-admitted submission, never re-claim a crashed one.
 *
 * This internal coordinator is not a daemon and never exposed by the Bridge.
 * Trusted callbacks must implement server-side human approval, create
 * persisted PENDING Maestro Runs, and dispatch providers only after each Run
 * ID is fenced in the ledger. Multi-task manifests execute in dependency
 * order: a task runs only when all its manifest dependencies completed, and
 * the descendants of a failed task are blocked without any provider effects.
 *
 * A crashed/expired/uncertain dispatch is quarantined by the reconciler:
 * it is NEVER replayed by this function. A cancellation requested after some
 * tasks already dispatched is left as CANCEL_REQUESTED for operator review
 * when the remaining outcomes cannot be honestly aggregated.
 */
async function superviseSubmissionOnce({
  store, submissionId, workerId, verifyApproval, prepareRun, dispatchRun,
  releasePreparedRun, onClaim, resumePaused = false, leaseMs = 30000, heartbeatMs = 5000
} = {}) {
  validateID(submissionId, "submissionId");
  validateID(workerId, "workerId");
  if (!store?.getRunSubmission || !store?.claimRunSubmission ||
      !store?.bindPreparedRunSubmission ||
      !store?.markRunSubmissionDispatched || !store?.finishRunSubmission ||
      !store?.renewRunSubmissionLease || !store?.requestRunSubmissionCancellation) {
    throw bad("canonical Maestro RunStore is required", "SUBMISSION_SUPERVISOR_UNAVAILABLE");
  }
  requirePort("verifyApproval", verifyApproval);
  requirePort("prepareRun", prepareRun);
  requirePort("dispatchRun", dispatchRun);
  if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 600000 ||
      !Number.isInteger(heartbeatMs) || heartbeatMs < 200 || heartbeatMs >= leaseMs / 2) {
    throw bad("heartbeat must be positive and less than half the lease", "INVALID_SUPERVISOR_LEASE");
  }
  const pending = await store.getRunSubmission(submissionId);
  if (!pending || (pending.status !== "PENDING_WORKER" && !(resumePaused === true && isPausedCorrection(pending)))) {
    throw bad("only fresh pending submissions may be dispatched", "SUBMISSION_NOT_CLAIMABLE");
  }
  if (await verifyApproval(approvalSubject(pending)) !== true) {
    throw bad("trusted approval evidence unavailable", "APPROVAL_NOT_VERIFIED");
  }
  // The storage lock is the authoritative concurrency gate. Two processes
  // racing here cannot claim/dispatch the same submission.
  const claimed = await store.claimRunSubmission(submissionId, { workerId, leaseMs, resumePaused });
  if (!claimed) throw bad("submission disappeared", "SUBMISSION_NOT_CLAIMABLE");

  const controller = new AbortController();
  let leaseFailure = null;
  let heartbeatPending = null;
  const heartbeat = setInterval(() => {
    if (heartbeatPending) return;
    heartbeatPending = Promise.resolve().then(() => store.renewRunSubmissionLease(submissionId, {
      workerId, fence: claimed.fence, leaseMs
    })).then((row) => {
      if (row.status === "CANCEL_REQUESTED" && !controller.signal.aborted) {
        controller.abort(bad("cancellation requested", "SUBMISSION_CANCEL_REQUESTED"));
      }
    }).catch((err) => {
      leaseFailure = err;
      if (!controller.signal.aborted) controller.abort(err);
    }).finally(() => { heartbeatPending = null; });
  }, heartbeatMs);
  // Keep the lease/cancellation monitor alive while a provider Run is pending.
  // With unref(), the only active operation may be a provider Promise and the
  // process can exit before CANCEL_REQUESTED is observed (CI #45095130768).
  // The interval is always cleared in finally; it cannot leak post-Run.

  async function cancelBeforeDispatch(preparedRunId) {
    const row = await store.getRunSubmission(submissionId);
    if (row.status !== "CANCEL_REQUESTED") {
      throw bad("cannot confirm cancellation without a request", "SUBMISSION_INVALID_TRANSITION");
    }
    const terminal = await store.finishRunSubmission(submissionId, {
      workerId, fence: claimed.fence, status: "CANCELLED",
      ...(preparedRunId ? { preparedRunId } : {})
    });
    return Object.freeze({ submission: terminal, runId: null, dispatched: false });
  }

  try {
    if (typeof onClaim === "function") onClaim(claimed.id);
    const manifest = claimed.manifestId
      ? validateStoredExecutableManifest(await store.getExecutableManifest(claimed.manifestId))
      : null;
    if (!manifest) {
      // Legacy single-Run contract without an executable manifest binding.
      const first = await store.getRunSubmission(submissionId);
      if (first.status === "CANCEL_REQUESTED") return await cancelBeforeDispatch();

      const prepared = await prepareRun({
        submission: Object.freeze({ ...claimed }),
        signal: controller.signal
      });
      if (typeof prepared?.runId !== "string") {
        throw bad("prepareRun must return a persisted Maestro Run ID", "RUN_PROVENANCE_MISMATCH");
      }

      // Preparation is durable, but it is not execution. Reserve its exact
      // persisted Run identity before cancellation or any provider side effect.
      // A stale worker cannot bind another process's pending Run after fencing.
      await store.bindPreparedRunSubmission(submissionId, {
        workerId, fence: claimed.fence, runId: prepared.runId
      });

      if (leaseFailure) throw leaseFailure;
      const latest = await store.getRunSubmission(submissionId);
      if (latest.status === "CANCEL_REQUESTED") return await cancelBeforeDispatch(prepared.runId);

      // Approval may have been revoked while a Run was being prepared.
      if (await verifyApproval(approvalSubject(claimed)) !== true) {
        await store.requestRunSubmissionCancellation(submissionId);
        return await cancelBeforeDispatch(prepared.runId);
      }
      if (leaseFailure) throw leaseFailure;

      const dispatched = await store.markRunSubmissionDispatched(submissionId, {
        workerId, fence: claimed.fence, runId: prepared.runId
      });

      // This callback may cause external effects. Never call it unless the
      // ledger already holds the real Run ID and the current worker fence.
      await dispatchRun({
        submission: Object.freeze({ ...dispatched }),
        runId: prepared.runId, signal: controller.signal
      });
      if (leaseFailure) throw leaseFailure;

      const run = await store.getRun(prepared.runId);
      const terminalStatus = TERMINAL_BY_RUN_STATUS[run?.status];
      if (!terminalStatus) {
        throw bad("provider returned without a persisted terminal Run", "RUN_RESULT_UNCERTAIN");
      }
      const terminal = await store.finishRunSubmission(submissionId, {
        workerId, fence: claimed.fence, status: terminalStatus
      });
      return Object.freeze({ submission: terminal, runId: prepared.runId, dispatched: true });
    }

    // Manifest-bound DAG execution: independent tasks in distinct worktrees
    // may run concurrently. Dependency order and workspace exclusivity are
    // enforced before every dispatch; a failed task blocks only descendants.
    const ordered = topoOrder(manifest.tasks);
    const byId = new Map(ordered.map((task) => [task.taskId, task]));
    const pending = new Set(ordered.map((task) => task.taskId));
    const outcomes = new Map();
    const dispatchedRunIds = [];
    const active = new Set();
    const runningWorkspaces = new Set();
    let dispatchedAny = false;
    let ranToCompletion = true;
    let stoppingScheduling = false;
    // Goal budgets are checked against the durable chain. Parallel lanes could
    // both observe the same remaining calls before either execution is
    // recorded, so an approved goalPolicy runs its tasks serially.
    const maxParallelTasks = manifest.goalPolicy ? 1 : MAX_PARALLEL_TASKS;

    for (const task of ordered) {
      if (!claimed.correction?.preserved[task.taskId]) continue;
      const preserved = claimed.correction.preserved[task.taskId];
      const preservedRun = await store.getRun(preserved.runId);
      if (!preservedRun || preservedRun.status !== "completed" ||
          preservedRun.metadata?.durableSubmissionId !== preserved.submissionId ||
          preservedRun.metadata?.durableManifestId !== claimed.manifestId ||
          preservedRun.metadata?.semanticTaskId !== task.taskId) {
        throw bad("preserved Run is not a completed bound Run", "RUN_STORE_CORRUPTED");
      }
      outcomes.set(task.taskId, "completed");
      pending.delete(task.taskId);
    }

    const settleBlocked = () => {
      let changed = true;
      while (changed) {
        changed = false;
        for (const taskId of [...pending]) {
          const task = byId.get(taskId);
          if (!task.dependsOn.every((dep) => outcomes.has(dep))) continue;
          if (task.dependsOn.some((dep) => outcomes.get(dep) !== "completed")) {
            outcomes.set(taskId, "blocked");
            pending.delete(taskId);
            changed = true;
          }
        }
      }
    };

    const isReady = (task) => pending.has(task.taskId) &&
      task.dependsOn.every((dep) => outcomes.get(dep) === "completed") &&
      !runningWorkspaces.has(task.workspaceFingerprint);

    const drainActive = async (error) => {
      if (error && !controller.signal.aborted) controller.abort(error);
      await Promise.allSettled([...active].map((lane) => lane.promise));
    };

    const abortActiveLanes = () => {
      if (!controller.signal.aborted) {
        controller.abort(bad("cancellation requested", "SUBMISSION_CANCEL_REQUESTED"));
      }
    };

    try {
      while (pending.size > 0 || active.size > 0) {
        if (leaseFailure) throw leaseFailure;
        if (!stoppingScheduling && pending.size > 0) {
          const latest = await store.getRunSubmission(submissionId);
          if (latest.status === "CANCEL_REQUESTED") {
            ranToCompletion = false;
            stoppingScheduling = true;
            if (!dispatchedAny) return await cancelBeforeDispatch();
            abortActiveLanes();
          }
        }
        settleBlocked();

        if (!stoppingScheduling && [...pending].some((taskId) => isReady(byId.get(taskId)))) {
          if (await verifyApproval(approvalSubject(claimed, manifest)) !== true) {
            ranToCompletion = false;
            stoppingScheduling = true;
            await store.requestRunSubmissionCancellation(submissionId);
            if (!dispatchedAny) return await cancelBeforeDispatch();
            abortActiveLanes();
          }
        }
        if (leaseFailure) throw leaseFailure;

        if (!stoppingScheduling) {
          for (const task of ordered) {
            if (active.size >= maxParallelTasks) break;
            if (!isReady(task)) continue;

            // The approved Goal limits cover the first attempt too, not only
            // its corrections.
            let goalDeadline, remainingCalls;
            if (manifest.goalPolicy) {
              const sampledAt = Date.now();
              const latest = await store.getRunSubmission(submissionId);
              const usage = await goalUsage(store, latest, sampledAt);
              const remainingMs = manifest.goalPolicy.maxDurationMs - usage.elapsedMs;
              // A fixed instant: whatever the preparation takes still counts
              // against the approved time.
              goalDeadline = sampledAt + remainingMs;
              remainingCalls = manifest.goalPolicy.maxProviderCalls - usage.providerCalls;
              const overBudget = usage.knownCostUSD > 0 && usage.knownCostUSD >= latest.maxCostUSD;
              if (remainingMs <= 0 || remainingCalls <= 0 || overBudget) {
                if (!dispatchedAny) {
                  // Nothing ran: a correction that waited past the deadline is
                  // cancelled, which ends the chain.
                  await store.requestRunSubmissionCancellation(submissionId, {
                    reason: remainingMs <= 0 ? "DURATION_BUDGET_EXHAUSTED" : remainingCalls <= 0 ? "PROVIDER_CALL_BUDGET_EXHAUSTED" : "COST_BUDGET_EXHAUSTED" });
                  return await cancelBeforeDispatch();
                }
                outcomes.set(task.taskId, "blocked");
                pending.delete(task.taskId);
                continue;
              }
            }

            const prepared = await prepareRun({
              submission: Object.freeze({ ...claimed }), task, signal: controller.signal,
              completedTaskIds: Object.freeze([...outcomes].filter(([, status]) => status === "completed").map(([id]) => id)),
              ...(goalDeadline === undefined ? {} : { goalDeadline, remainingCalls })
            });
            if (typeof prepared?.runId !== "string") {
              throw bad("prepareRun must return a persisted Maestro Run ID", "RUN_PROVENANCE_MISMATCH");
            }
            await store.bindPreparedRunSubmission(submissionId, {
              workerId, fence: claimed.fence, runId: prepared.runId, taskId: task.taskId
            });
            if (leaseFailure) throw leaseFailure;

            const before = await store.getRunSubmission(submissionId);
            if (before.status === "CANCEL_REQUESTED") {
              ranToCompletion = false;
              stoppingScheduling = true;
              if (!dispatchedAny) return await cancelBeforeDispatch(prepared.runId);
              abortActiveLanes();
              break;
            }

            // Preparation can be asynchronous: recheck the authorization at
            // the last boundary before any provider side effect.
            if (await verifyApproval(approvalSubject(claimed, manifest)) !== true) {
              ranToCompletion = false;
              stoppingScheduling = true;
              await store.requestRunSubmissionCancellation(submissionId);
              if (!dispatchedAny) return await cancelBeforeDispatch(prepared.runId);
              abortActiveLanes();
              break;
            }
            if (leaseFailure) throw leaseFailure;

            const dispatched = await store.markRunSubmissionDispatched(submissionId, {
              workerId, fence: claimed.fence, runId: prepared.runId, taskId: task.taskId
            });
            dispatchedAny = true;
            dispatchedRunIds.push(prepared.runId);
            pending.delete(task.taskId);
            runningWorkspaces.add(task.workspaceFingerprint);

            const lane = {
              task, runId: prepared.runId,
              promise: (async () => {
                await dispatchRun({
                  submission: Object.freeze({ ...dispatched }), task,
                  runId: prepared.runId, signal: controller.signal
                });
                if (leaseFailure) throw leaseFailure;
                const run = await store.getRun(prepared.runId);
                if (!TERMINAL_BY_RUN_STATUS[run?.status]) {
                  throw bad("provider returned without a persisted terminal Run", "RUN_RESULT_UNCERTAIN");
                }
                return run;
              })().then(
                (run) => ({ ok: true, run }),
                (error) => ({ ok: false, error })
              )
            };
            active.add(lane);
          }
        }

        if (active.size === 0) {
          if (pending.size === 0 || stoppingScheduling) break;
          settleBlocked();
          if (pending.size > 0) throw bad("manifest dependencies could not be scheduled", "RUN_STORE_CORRUPTED");
          break;
        }

        if (stoppingScheduling) {
          const settled = await Promise.all([...active].map((lane) => lane.promise));
          const failure = settled.find((entry) => !entry.ok);
          active.clear();
          runningWorkspaces.clear();
          if (failure) throw failure.error;
          break;
        }

        const settled = await Promise.race([...active].map((lane) =>
          lane.promise.then((result) => ({ lane, result }))
        ));
        active.delete(settled.lane);
        runningWorkspaces.delete(settled.lane.task.workspaceFingerprint);
        if (!settled.result.ok) throw settled.result.error;
        if (leaseFailure) throw leaseFailure;
        outcomes.set(settled.lane.task.taskId, settled.result.run.status);
      }
    } catch (error) {
      await drainActive(error);
      throw error;
    }

    if (!ranToCompletion) {
      // No fabricated terminal state: the reconciler quarantines after the
      // lease expires and the operator decides from the persisted evidence.
      return Object.freeze({ submission: await store.getRunSubmission(submissionId), runId: null, dispatched: dispatchedAny });
    }

    const statuses = [...outcomes.values()].map((raw) => TERMINAL_BY_RUN_STATUS[raw] || "BLOCKED");
    const aggregate = statuses.includes("FAILED") ? "FAILED"
      : statuses.includes("TIMED_OUT") ? "TIMED_OUT"
      : statuses.includes("BLOCKED") ? "BLOCKED"
      : statuses.includes("CANCELLED") ? "CANCELLED"
      : "COMPLETED";
    const terminal = await store.finishRunSubmission(submissionId, {
      workerId, fence: claimed.fence, status: aggregate
    });
    return Object.freeze({
      submission: terminal,
      // Backwards compatibility: the first dispatched Run identity.
      runId: dispatchedRunIds[0] || null,
      dispatched: dispatchedAny,
      taskOutcomes: Object.freeze(Object.fromEntries(outcomes))
    });
  } finally {
    clearInterval(heartbeat);
    if (!controller.signal.aborted) controller.abort();
    // Drain an already-started renewal before returning ownership to the caller.
    if (heartbeatPending) await heartbeatPending;
    // The RunStore handles the durable cancellation; this cleanup only
    // drops unconsumed same-process handles and is not permission to retry.
    if (typeof releasePreparedRun === "function") {
      try { await releasePreparedRun({ submissionId }); }
      catch { /* cleanup must not mask the original dispatch failure */ }
    }
    // Do not change CLAIMED/DISPATCHED to FAILED here: errors and crashes can
    // leave external side effects uncertain. Let the normal expired-lease
    // reconciler quarantine the submission for operator inspection.
  }
}

module.exports = { superviseSubmissionOnce };
