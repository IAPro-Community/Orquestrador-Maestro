"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { collectEvidence, summarizeEvidence } = require("../planner/routing-strategy");
const { readRoutingObservations, recordAsRun, safeProjectId } = require("../planner/routing-feedback");

const O_NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
const MAX_EVIDENCE_FILE_BYTES = 2 * 1024 * 1024;

function readJson(filePath, maxBytes = MAX_EVIDENCE_FILE_BYTES) {
  let fd;
  try {
    const link = fs.lstatSync(filePath);
    if (link.isSymbolicLink() || !link.isFile() || link.size > maxBytes) return null;
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.size > maxBytes) return null;
    const buffer = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < buffer.length) {
      const read = fs.readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (!read) break;
      offset += read;
    }
    return JSON.parse(buffer.subarray(0, offset).toString("utf8"));
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function safeCandidate(base, parts) {
  let root;
  try { root = fs.realpathSync(path.resolve(base)); } catch { return null; }
  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    let info;
    try { info = fs.lstatSync(current); } catch { return null; }
    if (info.isSymbolicLink()) return null;
    if (index < parts.length - 1) {
      if (!info.isDirectory()) return null;
    } else if (!info.isFile()) {
      return null;
    }
  }
  return current;
}

const MAX_BENCHMARK_REPORT_BYTES = 2 * 1024 * 1024;
const MAX_BENCHMARK_REPORTS = 200;
const MAX_BENCHMARK_DIRECTORY_ENTRIES = 4096;

function boundedLabel(value, maxChars = 128) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maxChars) : null;
}

function sanitizeBenchmarkEvidence(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const provider = boundedLabel(value.provider, 96) || "";
  const model = boundedLabel(value.model, 160) || "";
  if (!provider || !model || provider === "unknown" || model === "unknown") return null;
  const driver = value.driver && typeof value.driver === "object" && !Array.isArray(value.driver)
    ? {
        name: boundedLabel(value.driver.name, 96) || "benchmark",
        ...(boundedLabel(value.driver.version, 64) ? { version: boundedLabel(value.driver.version, 64) } : {})
      }
    : null;
  const total = value.tokens && Number.isFinite(value.tokens.total) && value.tokens.total >= 0 ? value.tokens.total : null;
  const source = boundedLabel(
    value.tokens && typeof value.tokens.source === "string"
      ? value.tokens.source : value.usage && typeof value.usage.tokenSource === "string" ? value.usage.tokenSource : null,
    64
  );
  // A report nests these fields; a history snapshot keeps them at the top.
  const elapsed = value.timing?.durationMs ?? value.durationMs;
  const durationMs = Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
  const runId = boundedLabel(value.runId, 160);
  return Object.freeze({
    ...(runId ? { runId } : {}),
    provider,
    model,
    scenarioId: boundedLabel(value.scenarioId, 256),
    driver,
    results: { accepted: (value.results?.accepted ?? value.accepted) === true },
    validation: { passed: value.validation?.passed === true },
    evidence: { publicClaimEligible: (value.evidence?.publicClaimEligible ?? value.publicClaimEligible) === true },
    tokens: { total, source },
    timing: { durationMs }
  });
}

function loadBenchmarkEvidence({ root, maxReports = MAX_BENCHMARK_REPORTS } = {}) {
  if (typeof root !== "string" || !root.trim()) return Object.freeze([]);
  const base = path.resolve(root);
  let info;
  try { info = fs.lstatSync(base); } catch { return Object.freeze([]); }
  if (info.isSymbolicLink()) return Object.freeze([]);
  const files = [];
  if (info.isFile()) files.push(base);
  else if (info.isDirectory()) {
    let entries;
    try {
      entries = fs.readdirSync(base, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name, "en"))
        .slice(0, MAX_BENCHMARK_DIRECTORY_ENTRIES);
    } catch { return Object.freeze([]); }
    const rootReport = path.join(base, "run-report.json");
    if (fs.existsSync(rootReport)) files.push(rootReport);
    for (const entry of entries) {
      if (entry.name === "run-report.json" || entry.name.startsWith(".")) continue;
      const child = path.join(base, entry.name);
      if (entry.isDirectory()) {
        const report = path.join(child, "run-report.json");
        if (fs.existsSync(report)) files.push(report);
      } else if (entry.isFile() && entry.name.endsWith(".json")) {
        files.push(child);
      }
    }
  } else return Object.freeze([]);

  const limit = Number.isInteger(maxReports) && maxReports > 0 ? Math.min(maxReports, MAX_BENCHMARK_REPORTS) : MAX_BENCHMARK_REPORTS;
  const runs = [];
  const seen = new Set();
  for (const file of files) {
    if (runs.length >= limit) break;
    const parsed = readJson(file, MAX_BENCHMARK_REPORT_BYTES);
    if (parsed === null) continue;
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of rows) {
      if (runs.length >= limit) break;
      const sanitized = sanitizeBenchmarkEvidence(row);
      if (!sanitized) continue;
      const key = sanitized.runId || JSON.stringify(sanitized);
      if (seen.has(key)) continue;
      seen.add(key);
      runs.push(sanitized);
    }
  }
  return Object.freeze(runs);
}

function resolveEvidenceFile(root, projectId = null) {
  if (typeof root !== "string" || !root.trim()) return null;
  const base = path.resolve(root);
  const safeId = safeProjectId(projectId);
  const candidates = [];
  if (projectId && !safeId) return null;
  if (safeId && projectId) {
    candidates.push(
      [".orquestrador", "routing", safeId, "routing-evidence.json"],
      [safeId, "routing-evidence.json"]
    );
  } else if (!projectId) {
    candidates.push([".orquestrador", "routing", "routing-evidence.json"], ["routing-evidence.json"]);
  }
  for (const parts of candidates) {
    const candidate = safeCandidate(base, parts);
    if (candidate) return candidate;
  }
  return null;
}

async function loadRoutingEvidence({ root, projectId = null, store = null, benchmarkRuns = [], modelCatalog = [], configured = [] } = {}) {
  // `root` may be either the project root (containing `.orquestrador/routing`)
  // or a legacy evidence directory (containing `routing-evidence.json`).
  const projectRoot = typeof root === "string" && root.trim() ? path.resolve(root) : null;

  const file = resolveEvidenceFile(root, projectId);
  const stored = file ? readJson(file) : null;
  const fileRuns = Array.isArray(stored?.runs) ? stored.runs : [];
  const mergedBenchmark = [
    ...benchmarkRuns,
    ...(Array.isArray(stored?.benchmarkRuns) ? stored.benchmarkRuns : []),
    ...(Array.isArray(stored?.benchmarks) ? stored.benchmarks : [])
  ];
  const mergedCatalog = [
    ...modelCatalog,
    ...(Array.isArray(stored?.modelCatalog) ? stored.modelCatalog : [])
  ];
  const mergedConfigured = [
    ...configured,
    ...(Array.isArray(stored?.configured) ? stored.configured : [])
  ];
  const safeId = safeProjectId(projectId);
  const observations = safeId && projectRoot
    ? readRoutingObservations({ projectRoot, projectId: safeId }).slice(-500)
    : [];
  let storedRuns = [];
  if (store && typeof store.listRuns === "function") {
    try {
      const listed = await store.listRuns(projectId ? { projectId } : {});
      storedRuns = Array.isArray(listed) ? listed : [];
    } catch { storedRuns = []; }
  }
  const baseRuns = [];
  const knownRunIds = new Set();
  for (const run of [...storedRuns, ...fileRuns]) {
    const id = typeof run?.id === "string" ? run.id : null;
    if (id && knownRunIds.has(id)) continue;
    if (id) knownRunIds.add(id);
    baseRuns.push(run);
  }
  const seenObservationIds = new Set();
  const observationRuns = [];
  const seenAnonymous = new Set();
  for (const observation of observations) {
    const runId = typeof observation?.runId === "string" && observation.runId.trim() ? observation.runId.trim() : null;
    if (runId && knownRunIds.has(runId)) continue;
    if (runId && seenObservationIds.has(runId)) continue;
    if (runId) seenObservationIds.add(runId);
    if (!runId) {
      // A ledger line without a run id cannot be correlated to a prior run;
      // avoid multiplying one logical observation across repeated reads.
      const key = JSON.stringify(observation);
      if (seenAnonymous.has(key)) continue;
      seenAnonymous.add(key);
    }
    observationRuns.push(recordAsRun({ entry: observation }));
  }
  const allRuns = [...baseRuns, ...observationRuns];
  const allEvidence = collectEvidence({
    runs: allRuns,
    benchmarkRuns: mergedBenchmark,
    modelCatalog: mergedCatalog,
    configured: mergedConfigured
  });
  return Object.freeze({
    source: file || (observations.length ? path.join(path.resolve(root), ".orquestrador", "routing", safeId, "outcomes.jsonl") : null),
    runs: allRuns,
    observations: observationRuns.length,
    benchmarkRuns: mergedBenchmark,
    modelCatalog: mergedCatalog,
    configured: mergedConfigured,
    evidence: allEvidence,
    summary: summarizeEvidence(allEvidence)
  });
}

module.exports = { resolveEvidenceFile, loadRoutingEvidence, loadBenchmarkEvidence, sanitizeBenchmarkEvidence };
