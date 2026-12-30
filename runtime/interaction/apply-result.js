"use strict";
// Moves a finished session's change from its isolated worktree into the user's checkout, only on request, and can
// take the last one back. Never commits, never stages, never overwrites an edit the user made meanwhile.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { sessionFile, stageRecord } = require("./session-files");
const { execFileSync } = require("node:child_process");
const { blocked } = require("./task-session");
const { projectRef } = require("./session-base");

const git = (cwd, args, input, encoding = "utf8") => execFileSync("git", args, { cwd, input, encoding, stdio: ["pipe", "pipe", "pipe"], timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
const range = origin => origin ? [origin, "HEAD"] : ["HEAD"];

// Per-file +/- for the decision screen; binary files report null counts. With an origin the result is the committed
// session (new files included); without one it is the worktree's uncommitted edits.
function summarizeChange(workspacePath, { origin } = {}) {
  const files = git(workspacePath, ["diff", "--no-renames", "--numstat", "-z", ...range(origin)]).split("\0").filter(Boolean).map(line => {
    const [added, removed, ...name] = line.split("\t");
    return Object.freeze({ path: name.join("\t"), added: added === "-" ? null : Number(added), removed: removed === "-" ? null : Number(removed) });
  });
  return Object.freeze(files);
}
// Bytes, not text: files that are not UTF-8 must arrive unchanged. Explicit prefixes override diff.noprefix and friends.
const readPatch = (workspacePath, { origin } = {}) => git(workspacePath, ["diff", "--no-renames", "--binary", "--full-index", "--no-color", "--no-ext-diff", "--no-textconv",
  "--src-prefix=a/", "--dst-prefix=b/", ...range(origin)], undefined, "buffer");

// "Is the file exactly what the task started from?" — not "is it committed?": an earlier result that was applied and
// never committed is part of the starting point, so the next task on the same file still applies.
function changedSinceStart(workspacePath, projectPath, origin, file) {
  let before = null;
  try { before = git(workspacePath, ["rev-parse", "--verify", "-q", (origin || "HEAD") + ":" + file]).trim(); } catch { /* new file */ }
  const root = fs.realpathSync(projectPath);
  const full = path.resolve(root, file);
  if (!full.startsWith(root + path.sep)) return true;
  let current = full;
  while (current !== root) {
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) return true;
    current = path.dirname(current);
  }
  const exists = fs.existsSync(full);
  if (before === null) return exists;
  return !exists || git(projectPath, ["hash-object", "--", file]).trim() !== before;
}

const undoFile = projectPath => sessionFile(projectPath, "last-apply.json");

function applyChange({ workspacePath, projectPath, origin, conversationKey, expectedPatch, expectedRef }) {
  if (expectedRef && projectRef(projectPath) !== expectedRef) throw blocked("APPLY_STALE");
  const files = summarizeChange(workspacePath, { origin });
  if (!files.length) throw blocked("APPLY_NOTHING", "A sessão não alterou nenhum arquivo.");
  if (files.some(file => changedSinceStart(workspacePath, projectPath, origin, file.path))) {
    throw blocked("APPLY_LOCAL_CHANGES", "Você alterou os mesmos arquivos depois que a tarefa começou.");
  }
  const patch = readPatch(workspacePath, { origin });
  if (expectedPatch && !patch.equals(expectedPatch)) throw blocked("APPLY_STALE");
  try { git(projectPath, ["apply", "--check", "--whitespace=nowarn", "-"], patch); }
  catch { throw blocked("APPLY_CONFLICT", "O projeto mudou desde o início da tarefa e a alteração não se encaixa mais."); }
  // The record is written before the change and takes its place only after it. If it cannot be written, the older
  // record is removed: better no undo than one that reverts a different change.
  const record = undoFile(projectPath);
  let next;
  try {
    next = stageRecord(record, { conversationKey: conversationKey || "legacy", ref: projectRef(projectPath), appliedAt: new Date().toISOString(), files: files.map(file => file.path), encoding: "base64", patch: patch.toString("base64") });
  } catch { /* only undo becomes unavailable */ }
  try { git(projectPath, ["apply", "--whitespace=nowarn", "-"], patch); }
  catch (error) { if (next) fs.rmSync(next, { force: true }); throw error; }
  let undoAvailable = false;
  try {
    if (next) {
      fs.renameSync(next, record);
      undoAvailable = true;
    } else {
      fs.rmSync(record, { force: true });
    }
  } catch {
    fs.rmSync(record, { force: true });
  }
  return Object.freeze({ files, undoAvailable });
}

const MAX_UNDO_RECORD_BYTES = 32 * 1024 * 1024;

// The record on disk and an id for exactly that application. The descriptor
// is validated with fstat after a no-follow open so symlinks, hardlinks and
// special files are rejected before parsing or undoing.
function readLast(projectPath) {
  const file = undoFile(projectPath);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(file, flags);
  let bytes;
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_UNDO_RECORD_BYTES) {
      throw new Error("unsafe undo record");
    }
    bytes = fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const last = JSON.parse(bytes.toString("utf8"));
  const valid = last && typeof last === "object" && !Array.isArray(last)
    && typeof last.patch === "string"
    && Array.isArray(last.files) && last.files.every((item) => typeof item === "string")
    && (last.conversationKey === undefined || typeof last.conversationKey === "string")
    && (last.encoding === undefined || typeof last.encoding === "string")
    && (last.ref === undefined || typeof last.ref === "string");
  if (!valid) throw new Error("malformed undo record");
  return { ...last, id: createHash("sha256").update(bytes).digest("hex") };
}

// Reverts the last applied result. Later edits elsewhere in the same files survive; overlapping ones block the undo.
// id: the application the user was shown. Another session may have applied something else in the meantime.
function undoLastApply(projectPath, conversationKey, id) {
  let last;
  try { last = readLast(projectPath); } catch { throw blocked("UNDO_NOTHING", "Não há alteração do Maestro para desfazer."); }
  if (conversationKey && conversationKey !== last.conversationKey && last.conversationKey !== "legacy") throw blocked("UNDO_CONFLICT", "A última aplicação é de outra conversa.");
  if (id !== undefined && id !== last.id) throw blocked("UNDO_CONFLICT", "Outra alteração foi aplicada depois. Nada foi desfeito. Abra o desfazer de novo para ver a atual.");
  if (last.ref && last.ref !== projectRef(projectPath)) throw blocked("UNDO_CONFLICT", "A branch ou o commit mudou desde a aplicação.");
  const patch = Buffer.from(last.patch, last.encoding === "base64" ? "base64" : "utf8");
  try { git(projectPath, ["apply", "-R", "--check", "--whitespace=nowarn", "-"], patch); }
  catch { throw blocked("UNDO_CONFLICT", "Os arquivos mudaram depois da aplicação."); }
  git(projectPath, ["apply", "-R", "--whitespace=nowarn", "-"], patch);
  fs.rmSync(undoFile(projectPath), { force: true });
  return Object.freeze({ files: Object.freeze([...last.files]), conversationKey: last.conversationKey });
}

// The change that "undo" would take back: its id and files.
function lastApplied(projectPath, conversationKey) {
  try {
    const last = readLast(projectPath);
    if (conversationKey && conversationKey !== last.conversationKey && last.conversationKey !== "legacy") throw Error();
    return { id: last.id, files: last.files };
  }
  catch { throw blocked("UNDO_NOTHING", "Não há alteração do Maestro para desfazer."); }
}

module.exports = { summarizeChange, readPatch, applyChange, undoLastApply, lastApplied };
