"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { computePolicyDigest } = require("../integrations/openai/context-ledger");
const { summarizeEvidence, routingDecision, collectEvidence } = require("./routing-strategy");
const { rotateFull } = require("../governance/rotate-file");

/**
 * Bridge between Versioned routing policy, observed RunStore outcomes and
 * project-level knowledge. This module only records/replays evidence; it never
 * changes safety rules, permissions, budgets or Human Gates.
 */
function safeProjectId(value) {
  const id = String(value || "project");
  return /^[A-Za-z0-9._-]{1,128}$/.test(id) && id !== "." && id !== ".." ? id : null;
}

const O_NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
const MAX_OBSERVATION_BYTES = 2 * 1024 * 1024; // of the current file and of the previous one

function routingDirectory(projectRoot, safeId, { create = false } = {}) {
  let root;
  try {
    root = fs.realpathSync(path.resolve(projectRoot));
  } catch {
    return null;
  }
  let current = root;
  for (const part of [".orquestrador", "routing", safeId]) {
    current = path.join(current, part);
    if (create) {
      try { fs.mkdirSync(current, { mode: 0o700 }); }
      catch (error) { if (error.code !== "EEXIST") return null; }
    }
    let info;
    try { info = fs.lstatSync(current); }
    catch { return null; }
    if (info.isSymbolicLink() || !info.isDirectory()) return null;
  }
  return current;
}

function recordRoutingObservation({ projectRoot, projectId = "project", outcome = null } = {}) {
  if (!outcome?.decision || typeof projectRoot !== "string" || !projectRoot.trim()) return null;
  const safeId = safeProjectId(projectId);
  if (!safeId) return null;
  const base = routingDirectory(projectRoot, safeId, { create: true });
  if (!base) return null;
  const event = {
    schemaVersion: 1,
    runId: typeof outcome.runId === "string" && outcome.runId.trim() ? outcome.runId.trim() : null,
    taskId: typeof outcome.taskId === "string" && outcome.taskId.trim() ? outcome.taskId.trim() : null,
    policyId: outcome.decision.policy?.id || null,
    policyFingerprint: outcome.decision.policy?.fingerprint || null,
    selectedProvider: outcome.decision.selected?.provider || null,
    selectedModel: outcome.decision.selected?.model || null,
    observedProvider: outcome.observed?.observedProvider || null,
    observedModel: outcome.observed?.observedModel || null,
    matched: outcome.observed?.match === true && outcome.observed?.modelVerified === true,
    modelVerified: outcome.observed?.modelVerified === true,
    outcome: outcome.outcome || null,
    resolutionValidated: outcome.resolutionValidated === true,
    tokens: outcome.tokens ?? null,
    durationMs: outcome.durationMs ?? null,
    createdAt: new Date().toISOString()
  };
  const file = path.join(base, "outcomes.jsonl");
  const buffer = Buffer.from(JSON.stringify(event) + "\n", "utf8");
  try {
    const existing = fs.lstatSync(file);
    if (existing.isSymbolicLink() || !existing.isFile()) return null;
    if (!rotateFull(file, buffer.length, MAX_OBSERVATION_BYTES)) return null;
  } catch (error) {
    if (error.code !== "ENOENT") return null;
  }
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | O_NOFOLLOW, 0o600);
    const info = fs.fstatSync(fd);
    if (!info.isFile()) return null;
    let written = 0;
    while (written < buffer.length) {
      const count = fs.writeSync(fd, buffer, written, buffer.length - written);
      if (!(count > 0)) return null;
      written += count;
    }
  } catch (error) {
    if (error.code === "ELOOP" || error.code === "ENOENT") return null;
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return Object.freeze({ file, event, digest: computePolicyDigest({ mode: "evidence", complexity: event.outcome, profile: event.policyId, contextBudget: null, selectedSkills: [], allowSubagents: false }) });
}

function recordAsRun({ entry }) {
  const hasTokens = Number.isFinite(entry.tokens);
  return {
    ...(entry.runId ? { id: entry.runId } : {}),
    providerId: entry.observedProvider,
    status: entry.outcome,
    metadata: {
      cognitiveTelemetry: {
        model: entry.observedModel,
        tokenInput: hasTokens ? entry.tokens : null,
        // The ledger stores only an aggregate observed total. Reassembling it
        // as complete input/output usage would invent an output count.
        tokenOutput: null,
        tokenSource: hasTokens ? "derived" : "unavailable",
        durationMs: entry.durationMs,
        usageComplete: false,
        resolution: { hardValidated: entry.resolutionValidated === true },
        budgetTier: entry.outcome
      },
      routeOutcome: {
        policyId: entry.policyId,
        policyFingerprint: entry.policyFingerprint,
        matched: entry.matched === true,
        resolutionValidated: entry.resolutionValidated === true
      },
      routingObservation: {
        match: entry.matched === true,
        modelVerified: entry.modelVerified === true
      }
    }
  };
}

function readObservationFile(file, limit) {
  let fd;
  try {
    const existing = fs.lstatSync(file);
    if (existing.isSymbolicLink() || !existing.isFile()) return [];
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const info = fs.fstatSync(fd);
    if (!info.isFile()) return [];
    const start = Math.max(0, info.size - MAX_OBSERVATION_BYTES);
    const length = Math.max(0, info.size - start);
    const buffer = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const read = fs.readSync(fd, buffer, offset, length - offset, start + offset);
      if (!read) break;
      offset += read;
    }
    let text = buffer.subarray(0, offset).toString("utf8");
    if (start > 0) {
      const newline = text.indexOf("\n");
      text = newline >= 0 ? text.slice(newline + 1) : "";
    }
    const rows = [];
    for (const line of text.replace(/^\uFEFF/u, "").split(/\r?\n/u).filter(Boolean).slice(-limit)) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === "object") rows.push(parsed);
      } catch { /* ignore a truncated trailing observation */ }
    }
    return rows;
  } catch { return []; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function readRoutingObservations({ projectRoot, projectId = "project", max = 1000 } = {}) {
  if (typeof projectRoot !== "string" || !projectRoot.trim()) return [];
  const safeId = safeProjectId(projectId);
  if (!safeId) return [];
  const base = routingDirectory(projectRoot, safeId);
  if (!base) return [];
  const limit = Number.isInteger(max) && max > 0 ? max : 1000;
  const file = path.join(base, "outcomes.jsonl");
  const current = readObservationFile(file, limit);
  return current.length < limit ? [...readObservationFile(file + ".1", limit - current.length), ...current] : current;
}

function summarizeRoutingFeedback({ projectRoot, projectId = "project", catalog = [] } = {}) {
  const observations = readRoutingObservations({ projectRoot, projectId });
  const runs = observations.map((entry) => recordAsRun({ entry }));
  const evidence = collectEvidence({ runs, modelCatalog: catalog });
  return Object.freeze({ observations: observations.length, evidence, summary: summarizeEvidence(evidence) });
}

module.exports = { recordRoutingObservation, readRoutingObservations, summarizeRoutingFeedback, recordAsRun, safeProjectId };
