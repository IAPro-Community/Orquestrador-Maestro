"use strict";
// Moves a finished session's change from its isolated worktree into the user's checkout, only on request, and can
// take the last one back. Never commits, never stages, never overwrites an edit the user made meanwhile.
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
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
  "-U3", "--src-prefix=a/", "--dst-prefix=b/", ...range(origin)], undefined, "buffer");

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

// What is at this path, without following links: a link is its target text, never the file it points to.
// Reached through a linked folder, it is not the project's file at all.
function readState(root, file) {
  const full = path.join(root, file);
  if (!full.startsWith(root + path.sep)) return { type: "other" };
  for (let dir = path.dirname(full); dir !== root; dir = path.dirname(dir)) {
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) return { type: "other" };
  }
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isSymbolicLink()) return { type: "link", mode: 0, bytes: Buffer.from(fs.readlinkSync(full)) };
  return stat.isFile() ? { type: "file", mode: stat.mode & 0o777, bytes: fs.readFileSync(full) } : { type: "other" };
}
const sameState = (a, b) => a === b || Boolean(a && b && a.type === b.type && a.type !== "other" && a.mode === b.mode && a.bytes.equals(b.bytes));

// Only creates: if anything is already there, it fails and leaves that alone.
function createState(full, state) {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  if (state.type === "link") return fs.symlinkSync(state.bytes.toString(), full);
  fs.writeFileSync(full, state.bytes, { mode: state.mode, flag: "wx" });
  fs.chmodSync(full, state.mode);
}

// Takes away the file Git wrote and puts the original back. Nothing is overwritten or deleted on trust: the file is
// first moved aside, its content is checked there, and content of any other origin goes back to its place.
function putBack(root, file, state, written) {
  const full = path.join(root, file);
  const aside = path.join(path.dirname(full), ".maestro-" + randomUUID());
  let moved = true;
  try { fs.renameSync(full, aside); } catch (error) { if (error.code !== "ENOENT") throw error; moved = false; }
  if (moved && !sameState(readState(root, path.relative(root, aside)), written)) {
    // linkSync never replaces an existing file. If the place was taken again, the content stays under the other name.
    try { fs.linkSync(aside, full); fs.unlinkSync(aside); } catch { /* kept aside */ }
    return false;
  }
  if (state) createState(full, state);
  if (moved) fs.unlinkSync(aside);
  return true;
}

// The files as the patch leaves them, worked out in a scratch folder. It is how a restore tells what Git wrote from
// what the user wrote meanwhile. If it cannot be worked out, nothing counts as written by Git.
function patchedStates(projectPath, before, args, patch) {
  let scratch;
  // Settings of the project that change what Git writes.
  const settings = ["core.symlinks", "core.autocrlf", "core.eol"].flatMap((key) => {
    try { return ["-c", key + "=" + git(projectPath, ["config", "--get", key]).trim()]; } catch { return []; }
  });
  try {
    scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-restore-")));
    // Git reads .gitattributes only inside a repository.
    git(scratch, ["init", "-q"]);
    for (const { file, state } of before) if (state && state.type !== "other") createState(path.join(scratch, file), state);
    // .gitattributes decide line endings. They are read from the folder of each file up to the root of the project.
    const root = fs.realpathSync(projectPath), known = new Set(before.map(({ file }) => file));
    for (const { file } of before) {
      for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
        const name = path.posix.join(dir, ".gitattributes"), state = known.has(name) ? null : readState(root, name);
        if (state?.type === "file" && !fs.existsSync(path.join(scratch, name))) createState(path.join(scratch, name), state);
        if (dir === path.posix.dirname(dir)) break;
      }
    }
    execFileSync("git", [...settings, "apply", ...args, "--whitespace=nowarn", "-"], { cwd: scratch, input: patch, stdio: ["pipe", "ignore", "ignore"], timeout: 15000,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(scratch) } });
    return new Map(before.map(({ file }) => [file, readState(scratch, file)]));
  } catch { return null; }
  finally { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); }
}

// Git deletes and rewrites files one by one: a folder without write permission or a file held open stops it halfway,
// after `--check` has passed. What Git wrote is put back as it was. Content of any other origin is never touched: the
// original of that file goes to a recovery folder instead. The project never ends with a silent half-applied change.
function patchProject(projectPath, files, args, patch, failure) {
  const root = fs.realpathSync(projectPath);
  const before = files.map(file => ({ file, full: path.join(root, file), state: readState(root, file) }));
  const created = new Set();
  for (const { full } of before) {
    for (let dir = path.dirname(full); dir !== root && !fs.existsSync(dir); dir = path.dirname(dir)) created.add(dir);
  }
  try { git(projectPath, ["apply", ...args, "--whitespace=nowarn", "-"], patch); return; } catch { /* restored below */ }
  const after = patchedStates(projectPath, before, args, patch);
  const lost = [], kept = [];
  // New files go first: a new link may be standing where a folder has to come back.
  for (const entry of [...before].sort((a, b) => Number(Boolean(a.state)) - Number(Boolean(b.state)))) {
    const { file, state } = entry;
    try {
      const current = readState(root, file);
      if (sameState(current, state)) continue;
      if (current && !(after && sameState(current, after.get(file)))) { (state ? lost : kept).push(entry); continue; }
      if (!putBack(root, file, state, current)) { (state ? lost : kept).push(entry); continue; }
      if (!sameState(readState(root, file), state)) lost.push(entry);
    } catch { lost.push(entry); }
  }
  for (const dir of [...created].sort((a, b) => b.length - a.length)) { try { fs.rmdirSync(dir); } catch { /* in use or never created */ } }
  const names = entries => entries.map(({ file }) => file).join(", ");
  const note = kept.length ? " Mantido como está, porque não foi possível confirmar que é do Maestro: " + names(kept) + "." : "";
  if (!lost.length) throw blocked(failure, "Não foi possível gravar todos os arquivos. O projeto voltou ao estado anterior." + note);
  const recovery = path.join(path.dirname(undoFile(projectPath)), "recovery-" + randomUUID());
  for (const { file, state } of lost) {
    if (!state?.bytes) continue;
    fs.mkdirSync(path.dirname(path.join(recovery, file)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(recovery, file), state.bytes, { mode: 0o600 });
  }
  throw blocked("RESTORE_FAILED", "Parte da alteração ficou no projeto. Os arquivos originais estão em " + recovery + ": " + names(lost) + "." + note);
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
  try { patchProject(projectPath, files.map(file => file.path), [], patch, "APPLY_FAILED"); }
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
  patchProject(projectPath, last.files, ["-R"], patch, "UNDO_FAILED");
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
