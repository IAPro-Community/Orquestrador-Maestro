"use strict";

// Bounded, private audit ledger for Maestro's tool-call policy decisions.
//
// The ledger lives at <workspacePath>/.orquestrador/audit/tool-call.jsonl.
// It never receives raw commands, prompts, credentials or host paths: only
// bounded labels, booleans, policy rule ids, sanitized reasons and sha256
// digests are persisted. Writes use O_NOFOLLOW and reject symlinked
// directories/files; reads are capped by size and entry count. Every helper
// returns a safe value instead of throwing, so a broken ledger never breaks
// the host tool hook.

const fs = require("node:fs");
const path = require("node:path");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { rotateFull } = require("./rotate-file");

const MAX_LEDGER_BYTES = 1024 * 1024; // 1 MiB
const MAX_READ_ENTRIES = 200;
const MAX_ENTRY_BYTES = 4096;
const MAX_TOOL_CHARS = 64;
const MAX_RULE_CHARS = 64;
const MAX_REASON_CHARS = 240;
const MAX_PATH_CHARS = 4096;
const LEDGER_RELATIVE_PATH = path.join(".orquestrador", "audit", "tool-call.jsonl");

function auditLedgerPath(workspacePath) {
  if (typeof workspacePath !== "string" || !workspacePath.trim() ||
      workspacePath.length > MAX_PATH_CHARS || workspacePath.includes("\0")) return null;
  try {
    return path.join(path.resolve(workspacePath), LEDGER_RELATIVE_PATH);
  } catch {
    return null;
  }
}

function toolLabel(value) {
  if (typeof value !== "string") return "unknown";
  const text = sanitizeDiagnostic(value, { maxChars: MAX_TOOL_CHARS });
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(text) ? text : "unknown";
}

function hex64(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) return null;
  return value.toLowerCase();
}

function ruleLabel(value) {
  if (typeof value !== "string") return null;
  const text = sanitizeDiagnostic(value, { maxChars: MAX_RULE_CHARS });
  return /^[A-Za-z0-9:_.-]{1,64}$/.test(text) ? text : null;
}

function sanitizeReason(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  // Static guard reasons have no slashes; redact any path-like token in case a
  // caller passes a custom message, then apply the shared sanitizer.
  const withoutPaths = value.replace(/\S*[\\/]\S*/g, "[caminho redigido]");
  const text = sanitizeDiagnostic(withoutPaths, { maxChars: MAX_REASON_CHARS });
  return text || null;
}

function safeTimestamp(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return value;
  return new Date().toISOString();
}

// Accepts either a guard decision ({ allow, rule, reason, audit }) or a flat
// entry ({ tool, allow, rule, reason, inputDigest, workspaceDigest }).
// Unknown fields (command, input, path, prompt, secrets...) are dropped.
function normalizeEntry(entry, at) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const audit = entry.audit && typeof entry.audit === "object" && !Array.isArray(entry.audit) ? entry.audit : entry;
  const allow = typeof entry.allow === "boolean" ? entry.allow : null;
  if (allow === null) return null;
  return {
    at: safeTimestamp(at ?? entry.at),
    tool: toolLabel(audit.tool),
    allow,
    rule: ruleLabel(entry.rule ?? audit.rule),
    reason: sanitizeReason(entry.reason ?? audit.reason),
    inputDigest: hex64(audit.inputDigest ?? entry.inputDigest),
    workspaceDigest: hex64(audit.workspaceDigest ?? entry.workspaceDigest)
  };
}

function ensurePrivateDirectory(directory) {
  try {
    const stat = fs.lstatSync(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") return false;
  }
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") return false;
  }
  try {
    const stat = fs.lstatSync(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    try { fs.chmodSync(directory, 0o700); } catch { /* best effort */ }
    return true;
  } catch {
    return false;
  }
}

function privateDirectoriesSafe(file) {
  const auditDir = path.dirname(file);
  const stateDir = path.dirname(auditDir);
  for (const directory of [stateDir, auditDir]) {
    let stat;
    try {
      stat = fs.lstatSync(directory);
    } catch {
      return false;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
  }
  return true;
}

function fail(reason) {
  return Object.freeze({ ok: false, written: false, reason });
}

function appendAuditEntry(workspacePath, entry, options = {}) {
  try {
    // Accept both (workspacePath, entry) and (entry, workspacePath).
    if (workspacePath && typeof workspacePath === "object" && typeof entry === "string") {
      [workspacePath, entry] = [entry, workspacePath];
    }
    const file = auditLedgerPath(workspacePath);
    if (!file) return fail("invalid-workspace");
    const normalized = normalizeEntry(entry, options && typeof options === "object" ? options.at : undefined);
    if (!normalized) return fail("invalid-entry");
    const line = JSON.stringify(normalized) + "\n";
    const lineBytes = Buffer.byteLength(line, "utf8");
    if (lineBytes > MAX_ENTRY_BYTES) return fail("entry-too-large");

    const root = path.dirname(path.dirname(path.dirname(file)));
    let rootStat;
    try { rootStat = fs.statSync(root); } catch { return fail("invalid-workspace"); }
    if (!rootStat.isDirectory()) return fail("invalid-workspace");

    const stateDir = path.dirname(path.dirname(file));
    const auditDir = path.dirname(file);
    if (!ensurePrivateDirectory(stateDir) || !ensurePrivateDirectory(auditDir)) return fail("unsafe-directory");

    try {
      const existing = fs.lstatSync(file);
      if (existing.isSymbolicLink() || !existing.isFile() || existing.nlink !== 1) return fail("unsafe-ledger");
      // Full: keep it as the single previous file and start a new one, so recording never stops.
      if (!rotateFull(file, lineBytes, MAX_LEDGER_BYTES)) return fail("ledger-full");
    } catch (error) {
      if (error.code !== "ENOENT") return fail("unsafe-ledger");
      // First record of this project: keep it out of the user's `git status`.
      require("../interaction/session-scope").excludeMaestroState(root);
    }

    const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT |
      (fs.constants.O_NOFOLLOW || 0);
    let fd;
    try {
      fd = fs.openSync(file, flags, 0o600);
      const opened = fs.fstatSync(fd);
      if (!opened.isFile() || opened.nlink !== 1) return fail("unsafe-ledger");
      // Others may have filled it since the check above: keep the record, the next one makes room.
      try { fs.fchmodSync(fd, 0o600); } catch { /* best effort (e.g. Windows) */ }
      const buffer = Buffer.from(line, "utf8");
      let offset = 0;
      while (offset < buffer.length) {
        const written = fs.writeSync(fd, buffer, offset, buffer.length - offset, null);
        if (written <= 0) return fail("write-failed");
        offset += written;
      }
      return Object.freeze({ ok: true, written: true, reason: null });
    } catch {
      return fail("write-failed");
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
    }
  } catch {
    return fail("write-failed");
  }
}

// Processes that write at the same moment can take the file slightly past the limit. Only its last MAX_LEDGER_BYTES are
// read then, without the line cut at the start.
function readLedgerFile(file) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  let fd;
  let raw;
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) return [];
    fd = fs.openSync(file, flags);
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1) return [];
    const start = Math.max(0, opened.size - MAX_LEDGER_BYTES);
    const buffer = Buffer.alloc(opened.size - start);
    let offset = 0;
    while (offset < buffer.length) {
      const read = fs.readSync(fd, buffer, offset, buffer.length - offset, start + offset);
      if (!read) break;
      offset += read;
    }
    raw = buffer.subarray(0, offset).toString("utf8");
    if (start > 0) raw = raw.slice(raw.indexOf("\n") + 1);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
  const entries = [];
  for (const line of raw.split("\n")) {
    const text = line.trim();
    if (!text) continue;
    let parsed;
    try { parsed = JSON.parse(text); } catch { continue; }
    const normalized = normalizeEntry(parsed, parsed && parsed.at);
    if (normalized) entries.push(Object.freeze(normalized));
  }
  return entries;
}

function readAuditEntries(workspacePath, options = {}) {
  try {
    const file = auditLedgerPath(workspacePath);
    if (!file) return [];
    if (!privateDirectoriesSafe(file)) return [];
    const requested = options && typeof options === "object" ? Number(options.limit) : NaN;
    const limit = Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), MAX_READ_ENTRIES)
      : 100;
    const current = readLedgerFile(file);
    return (current.length < limit ? [...readLedgerFile(file + ".1"), ...current] : current).slice(-limit);
  } catch {
    return [];
  }
}

module.exports = {
  appendAuditEntry,
  readAuditEntries,
  auditLedgerPath,
  MAX_LEDGER_BYTES,
  MAX_READ_ENTRIES,
  LEDGER_RELATIVE_PATH
};
