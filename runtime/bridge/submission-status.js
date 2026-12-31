"use strict";

const fs = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");

function invalid(message) {
  const error = new TypeError(message);
  error.code = -32602;
  return error;
}
function sameRoot(a, b) {
  try {
    const first = fs.statSync(fs.realpathSync(a), { bigint: true });
    const second = fs.statSync(fs.realpathSync(b), { bigint: true });
    // Some Windows filesystems report ino=0. In that case comparing only
    // volume IDs could falsely authorize a different project directory.
    // Fail closed unless both identifiers are positive and match.
    return first.isDirectory() && second.isDirectory() &&
      first.ino > 0n && second.ino > 0n &&
      first.dev === second.dev && first.ino === second.ino;
  } catch {
    return false;
  }
}
function projectRootBinding(store, projectRoot) {
  return store.listProjects().then((projects) => {
    if (!Array.isArray(projects)) throw invalid("project registry is malformed");
    const candidates = projects.filter((project) =>
      project && typeof project === "object" && project.path && sameRoot(project.path, projectRoot));
    // Do not guess ownership if the same checkout was registered under
    // multiple project IDs. Caller projectId is never trusted here.
    if (candidates.length !== 1) throw invalid("no unique registered project for Bridge root");
    return candidates[0].id;
  });
}
function project(row) {
  if (!row) return null;
  // Intentionally omit approvalDigest, plan/artifact digests, clientKey,
  // workspaceFingerprint, leases, fence, workerId and raw metadata.
  return Object.freeze({
    schemaVersion: 1,
    authority: "MAESTRO",
    owner: "MAESTRO",
    submissionId: row.id,
    status: row.status,
    ...(row.pause ? { pauseReason: row.pause.reason } : {}),
    ...(row.cancelReason ? { cancelReason: row.cancelReason } : {}),
    runId: row.runId || null,
    manifestId: row.manifestId || null,
    taskCount: row.taskCount,
    providers: Array.isArray(row.providers) ? [...row.providers] : [],
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
    resultEvidence: "RUN_STORE_OBSERVED",
  });
}
// Measured per-run usage, read-only from the canonical RunStore. The single
// evidence source per field is the persisted run's metadata.cognitiveTelemetry
// (written once by the runtime when the run finalizes); the budget reservation
// commit (`budget.reservation.actual`) is DERIVED from that same telemetry, so
// it is never summed here — one source per field, no double counting.
// tokenSource gates evidence: "provider-reported" | "derived" carry provider
// measurements; "estimated"/"unavailable" do not. A field without measurement
// stays null (never 0); when no token field has real evidence the whole usage
// object is omitted so legacy clients keep the exact previous projection.
const MEASURED_TOKEN_SOURCES = new Set(["provider-reported", "derived"]);
function integerOrNull(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}
function usageProjection(run) {
  const telemetry = run?.metadata?.cognitiveTelemetry;
  if (!telemetry || typeof telemetry !== "object") return null;
  if (!MEASURED_TOKEN_SOURCES.has(telemetry.tokenSource)) return null;
  const tokensInput = integerOrNull(telemetry.tokenInput);
  const tokensOutput = integerOrNull(telemetry.tokenOutput);
  // tokensCached maps cachedInputTokens (cachedOutputTokens has no slot in the
  // frozen usage shape and is never summed with it).
  const tokensCached = integerOrNull(telemetry.cachedInputTokens);
  const tokensReasoning = integerOrNull(telemetry.reasoningTokens);
  if (tokensInput === null && tokensOutput === null &&
      tokensCached === null && tokensReasoning === null) return null;
  return Object.freeze({
    schemaVersion: 1,
    evidence: "RUN_STORE_OBSERVED",
    tokensInput,
    tokensOutput,
    tokensCached,
    tokensReasoning,
    durationMs: integerOrNull(telemetry.durationMs),
  });
}
// Run identities bound to a submission. Multi-task DAGs keep one Run per
// task in taskRuns; runId is only the first dispatched Run for compatibility.
// The same 32-task bound as the manifest applies before any lookup.
const MAX_TASK_BINDINGS = 32;
function boundRunIds(row) {
  const ids = [];
  const seen = new Set();
  const add = (value) => {
    if (typeof value === "string" && value.length > 0 && !seen.has(value)) {
      seen.add(value);
      ids.push(value);
    }
  };
  add(row?.runId);
  if (row?.taskRuns && typeof row.taskRuns === "object" && !Array.isArray(row.taskRuns)) {
    for (const value of Object.values(row.taskRuns).slice(0, MAX_TASK_BINDINGS)) add(value);
  }
  return ids;
}

const SAFE_PROJECTION_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const RUN_STATUSES = new Set([
  "pending", "running", "blocked", "completed", "failed", "cancelled", "timed_out"
]);

// Bounded per-task view of the persisted Run bindings. Preserved tasks from a
// Goal correction override the current submission's dispatch map, matching the
// runtime's own `preserved?.runId || taskRuns[taskId]` precedence. Invalid or
// unbounded bindings are ignored rather than projected.
function boundTaskBindings(row) {
  const byTask = new Map();
  const add = (taskId, runId, preserved) => {
    if (typeof taskId !== "string" || !SAFE_PROJECTION_ID.test(taskId)) return;
    if (typeof runId !== "string" || !SAFE_PROJECTION_ID.test(runId)) return;
    byTask.set(taskId, Object.freeze({ taskId, runId, preserved }));
  };
  if (row?.taskRuns && typeof row.taskRuns === "object" && !Array.isArray(row.taskRuns)) {
    for (const [taskId, runId] of Object.entries(row.taskRuns)) add(taskId, runId, false);
  }
  const preserved = row?.correction?.preserved;
  if (preserved && typeof preserved === "object" && !Array.isArray(preserved)) {
    for (const [taskId, binding] of Object.entries(preserved)) {
      if (binding && typeof binding === "object" && !Array.isArray(binding)) {
        add(taskId, binding.runId, true);
      }
    }
  }
  return Object.freeze([...byTask.values()]
    .sort((a, b) => a.taskId.localeCompare(b.taskId))
    .slice(0, MAX_TASK_BINDINGS));
}

function safeRunStatus(run) {
  const status = run?.status;
  return typeof status === "string" && RUN_STATUSES.has(status) ? status : "unknown";
}
function sumCompleteField(usages, key) {
  return usages.every((usage) => Number.isInteger(usage[key]) && usage[key] >= 0)
    ? usages.reduce((total, usage) => total + usage[key], 0)
    : null;
}
function aggregateUsageProjection(usages) {
  if (usages.length === 1) return usages[0];
  const tokensInput = sumCompleteField(usages, "tokensInput");
  const tokensOutput = sumCompleteField(usages, "tokensOutput");
  const tokensCached = sumCompleteField(usages, "tokensCached");
  const tokensReasoning = sumCompleteField(usages, "tokensReasoning");
  if ([tokensInput, tokensOutput, tokensCached, tokensReasoning].every((value) => value === null)) {
    return null;
  }
  return Object.freeze({
    schemaVersion: 1,
    evidence: "RUN_STORE_OBSERVED",
    tokensInput,
    tokensOutput,
    tokensCached,
    tokensReasoning,
    durationMs: sumCompleteField(usages, "durationMs"),
  });
}
async function loadRunMap(store, projectId) {
  if (typeof store?.listRuns !== "function") return null;
  try {
    const runs = await store.listRuns({ projectId });
    if (!Array.isArray(runs)) return null;
    return new Map(runs
      .filter((run) => run && typeof run === "object" && typeof run.id === "string")
      .map((run) => [run.id, run]));
  } catch {
    // Fall back to getRun below; a batch read failure must not hide usage.
    return null;
  }
}
// Fail-closed: without a trusted RunStore reader (or if the lookup fails)
// the projection is returned unchanged, without observed Run fields — never
// guessed. Tasks are projected when bound; usage is all-or-nothing across the
// Runs dispatched by this submission so a missing Run cannot become a total.
async function projectWithUsage(store, row, runMap = null) {
  const base = project(row);
  const usageIds = boundRunIds(row);
  const bindings = boundTaskBindings(row);
  const runIds = [...new Set([...usageIds, ...bindings.map((binding) => binding.runId)])];
  if (runIds.length === 0 ||
      (!runMap && typeof store?.getRun !== "function")) return base;
  try {
    const runsById = new Map();
    if (runMap) {
      for (const runId of runIds) {
        const run = runMap.get(runId);
        if (run) runsById.set(runId, run);
      }
    } else {
      for (const runId of runIds) {
        const run = await store.getRun(runId);
        if (run) runsById.set(runId, run);
      }
    }
    const out = { ...base };
    let added = false;
    if (bindings.length > 0) {
      out.tasks = Object.freeze(bindings.map((binding) => {
        const run = runsById.get(binding.runId);
        return Object.freeze({
          taskId: binding.taskId,
          runId: binding.runId,
          preserved: binding.preserved,
          status: run ? safeRunStatus(run) : "missing",
        });
      }));
      added = true;
    }
    if (usageIds.length > 0) {
      const runs = usageIds.map((runId) => runsById.get(runId));
      if (!runs.some((run) => !run)) {
        const usages = runs.map(usageProjection);
        // A multi-task aggregate is only a total when every bound Run carries
        // measured evidence; one unmeasured task cannot be silently counted as 0.
        if (!usages.some((usage) => !usage)) {
          const usage = aggregateUsageProjection(usages);
          if (usage) {
            out.usage = usage;
            added = true;
          }
        }
      }
    }
    return added ? Object.freeze(out) : base;
  } catch {
    // Omit observed Run fields; the redacted projection itself is still authoritative.
  }
  return base;
}
function createSubmissionStatusReader({ store, projectRoot }) {
  async function scoped() {
    if (!store?.listProjects || !store?.listRunSubmissions || !store?.getRunSubmission) {
      throw invalid("durable submission status is not installed");
    }
    return projectRootBinding(store, path.resolve(projectRoot));
  }
  return Object.freeze({
    async list(params = {}) {
      if (!params || typeof params !== "object" || Array.isArray(params) ||
          Object.keys(params).some((key) => key !== "limit")) {
        throw invalid("runs.submissions.list supports only a bounded limit");
      }
      const limit = params.limit === undefined ? 50 : params.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw invalid("limit must be an integer in [1, 100]");
      }
      const projectId = await scoped();
      const records = await store.listRunSubmissions({ projectId });
      if (!Array.isArray(records)) throw invalid("submission store is malformed");
      const filtered = records.filter((row) => row && typeof row === "object" && row.projectId === projectId);
      filtered.sort((a, b) =>
        String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
      const runMap = await loadRunMap(store, projectId);
      const submissions = [];
      for (const row of filtered.slice(0, limit)) {
        submissions.push(await projectWithUsage(store, row, runMap));
      }
      return Object.freeze({
        schemaVersion: 1, authority: "MAESTRO", projectId,
        total: filtered.length, truncated: filtered.length > limit,
        submissions,
      });
    },
    // Snapshot polling, NOT replayable events or a push subscription. The
    // cursor hashes only redacted project projections plus the requested page.
    // Restarting the Bridge does not reset it because RunStore is canonical.
    async poll(params = {}) {
      if (!params || typeof params !== "object" || Array.isArray(params) ||
          Object.keys(params).some((key) => !["cursor", "limit", "offset"].includes(key))) {
        throw invalid("runs.submissions.poll allows only cursor, limit and offset");
      }
      const limit = params.limit === undefined ? 50 : params.limit;
      const offset = params.offset === undefined ? 0 : params.offset;
      const previous = params.cursor;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
          !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 ||
          (previous !== undefined &&
            (typeof previous !== "string" || !/^s1:[a-f0-9]{64}$/.test(previous)))) {
        throw invalid("invalid bounded submission polling cursor, limit or offset");
      }
      const projectId = await scoped();
      const rows = await store.listRunSubmissions({ projectId });
      if (!Array.isArray(rows)) throw invalid("submission store is malformed");
      const runMap = await loadRunMap(store, projectId);
      // Do not trust backend filtering. Deterministic ordering prevents cursor
      // jitter across processes, and mapping strips secrets before hashing.
      const visible = [];
      for (const row of rows.filter((item) => item && typeof item === "object" && item.projectId === projectId)) {
        visible.push(await projectWithUsage(store, row, runMap));
      }
      visible.sort((a, b) => a.submissionId.localeCompare(b.submissionId));
      const cursor = "s1:" + createHash("sha256").update(
        JSON.stringify(["MAESTRO_SUBMISSIONS_SNAPSHOT_V1", projectId, limit, offset, visible])
      ).digest("hex");
      const changed = cursor !== previous;
      const page = changed ? visible.slice(offset, offset + limit) : [];
      return Object.freeze({
        schemaVersion: 1, authority: "MAESTRO", owner: "MAESTRO",
        delivery: "SNAPSHOT_POLL", replayable: false,
        projectId, cursor, changed, total: visible.length,
        offset, limit, nextOffset: offset + limit < visible.length ? offset + limit : null,
        submissions: page
      });
    },
    async cancel(params = {}) {
      if (!params || typeof params !== "object" || Array.isArray(params) ||
          Object.keys(params).some((key) => key !== "submissionId") ||
          typeof params.submissionId !== "string" ||
          !/^[A-Za-z0-9._:-]{8,128}$/.test(params.submissionId)) {
        throw invalid("runs.submissions.cancel requires a safe submissionId");
      }
      if (typeof store?.requestRunSubmissionCancellation !== "function") {
        throw invalid("durable submission cancellation is not installed");
      }
      const projectId = await scoped();
      const current = await store.getRunSubmission(params.submissionId);
      // Match the read surface: never reveal whether a foreign ID exists.
      if (!current || typeof current !== "object" || current.projectId !== projectId) return null;
      const updated = await store.requestRunSubmissionCancellation(current.id);
      // The RunStore owns the atomic PENDING_WORKER -> CANCELLED transition,
      // or records CANCEL_REQUESTED for a worker already in flight.
      if (!updated || typeof updated !== "object" || updated.projectId !== projectId) {
        throw invalid("submission ownership changed during cancellation");
      }
      return projectWithUsage(store, updated);
    },
    async get(params = {}) {
      if (!params || typeof params !== "object" || Array.isArray(params) ||
          Object.keys(params).some((key) => key !== "submissionId") ||
          typeof params.submissionId !== "string" ||
          !/^[A-Za-z0-9._:-]{1,128}$/.test(params.submissionId)) {
        throw invalid("runs.submissions.get requires a safe submissionId");
      }
      const projectId = await scoped();
      const row = await store.getRunSubmission(params.submissionId);
      if (!row || typeof row !== "object" || row.projectId !== projectId) return null;
      return projectWithUsage(store, row);
    },
  });
}
module.exports = { createSubmissionStatusReader };
