"use strict";

const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SCHEMA_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_UNTRACKED_FILES = 512;
const DEFAULT_MAX_UNTRACKED_BYTES = 512 * 1024;
const DEFAULT_MAX_FILE_BYTES = 128 * 1024;

// Fixed reason tokens only: never embed workspace paths or command output
// in the returned state, which is persisted into checkpoints and reports.
const REASONS = {
  GIT_UNAVAILABLE: "GIT_UNAVAILABLE",
  NOT_A_GIT_WORKTREE: "NOT_A_GIT_WORKTREE",
  GIT_NO_COMMITS: "GIT_NO_COMMITS",
  GIT_COMMAND_TIMEOUT: "GIT_COMMAND_TIMEOUT",
  GIT_OUTPUT_UNBOUNDED: "GIT_OUTPUT_UNBOUNDED",
  WORKTREE_STATE_INCOMPLETE: "WORKTREE_STATE_INCOMPLETE"
};

// Maestro writes its own records here, including the checkpoint itself. They are not a change of the project.
const PROJECT_FILES = ["--", ":(exclude).orquestrador"];

function unavailableState(reason) {
  return Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    available: false,
    complete: false,
    head: null,
    branch: null,
    worktreeHash: null,
    clean: null,
    reason
  });
}

function incompleteState(reason) {
  return Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    available: true,
    complete: false,
    head: null,
    branch: null,
    worktreeHash: null,
    clean: null,
    reason
  });
}

function runGit(cwd, args, { timeoutMs, maxBufferBytes }) {
  const result = spawnSync("git", args, {
    cwd,
    shell: false,
    timeout: timeoutMs,
    maxBuffer: maxBufferBytes,
    encoding: "buffer"
  });
  if (result.error) {
    if (result.error.code === "ENOENT") return { ok: false, reason: REASONS.GIT_UNAVAILABLE, stdout: null };
    if (result.error.code === "ENOBUFS") return { ok: false, reason: REASONS.GIT_OUTPUT_UNBOUNDED, stdout: null };
    if (result.error.code === "ETIMEDOUT" || result.signal) return { ok: false, reason: REASONS.GIT_COMMAND_TIMEOUT, stdout: null };
    return { ok: false, reason: REASONS.GIT_UNAVAILABLE, stdout: null };
  }
  if (result.status !== 0) return { ok: false, reason: null, stdout: null };
  return { ok: true, stdout: result.stdout || Buffer.alloc(0) };
}

// A branch name is reduced to a conservative, bounded token; anything that
// does not look like a plain ref name becomes null instead of being echoed.
function safeBranchName(value) {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (!name || name === "HEAD" || name.length > 200) return null;
  return /^[A-Za-z0-9._\-/]+$/.test(name) ? name : null;
}

function safeCommitHash(value) {
  return typeof value === "string" && /^[0-9a-f]{40,64}$/.test(value) ? value : null;
}

// Parses `git status --porcelain=v1 -z --untracked-files=all`. Rename/copy
// entries carry a second NUL-terminated path that must be skipped.
function parseStatusZ(buffer) {
  const entries = [];
  let start = 0;
  while (start < buffer.length) {
    const end = buffer.indexOf(0, start);
    if (end === -1) break;
    const field = buffer.subarray(start, end);
    start = end + 1;
    if (field.length < 4) continue;
    const status = field.subarray(0, 2).toString("latin1");
    const pathBytes = field.subarray(3);
    entries.push({ status, pathBytes });
    if (status.includes("R") || status.includes("C")) {
      const next = buffer.indexOf(0, start);
      if (next === -1) break;
      start = next + 1;
    }
  }
  return entries;
}

function digestWorktree(trackedDiff, untrackedFiles) {
  const hash = crypto.createHash("sha256");
  hash.update("maestro-worktree-v1\0");
  hash.update(`${trackedDiff.length}\0`);
  hash.update(trackedDiff);
  for (const { pathBytes, content } of untrackedFiles) {
    hash.update(`${pathBytes.length}\0`);
    hash.update(pathBytes);
    hash.update("\0");
    hash.update(`${content.length}\0`);
    hash.update(content);
  }
  return hash.digest("hex");
}

function readBoundedFile(workspacePath, relativePathBytes, maxFileBytes) {
  const relativePath = relativePathBytes.toString("utf8");
  const root = path.resolve(workspacePath);
  const absolutePath = path.resolve(root, relativePath); // git always reports "/"-separated paths
  if (absolutePath !== root && !absolutePath.startsWith(root + path.sep)) return { incomplete: true };
  const stats = fs.lstatSync(absolutePath, { throwIfNoEntry: false });
  if (!stats || stats.isDirectory()) return null;
  if (stats.isSymbolicLink() || !stats.isFile()) return { incomplete: true };
  if (Number.isFinite(stats.size) && stats.size > maxFileBytes) return { incomplete: true };
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(absolutePath, flags);
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1) return { incomplete: true };
    if (Number.isFinite(opened.size) && opened.size > maxFileBytes) return { incomplete: true };
    const size = Math.min(Number.isFinite(opened.size) && opened.size > 0 ? opened.size : maxFileBytes, maxFileBytes);
    const buffer = Buffer.alloc(size);
    const read = fs.readSync(fd, buffer, 0, size, 0);
    return { content: buffer.subarray(0, read) };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Captures a bounded, path-free digest of the git state of a workspace so a
 * checkpoint can later be compared against the workspace it is resumed in.
 * Never throws: unreadable, non-git, or oversized worktrees fail closed with
 * `complete:false` and a fixed reason token.
 */
function captureGitState(workspacePath, options = {}) {
  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxBufferBytes = Number.isInteger(options.maxBufferBytes) && options.maxBufferBytes > 0 ? options.maxBufferBytes : DEFAULT_MAX_BUFFER_BYTES;
  const maxUntrackedFiles = Number.isInteger(options.maxUntrackedFiles) && options.maxUntrackedFiles > 0 ? options.maxUntrackedFiles : DEFAULT_MAX_UNTRACKED_FILES;
  const maxUntrackedBytes = Number.isInteger(options.maxUntrackedBytes) && options.maxUntrackedBytes > 0 ? options.maxUntrackedBytes : DEFAULT_MAX_UNTRACKED_BYTES;
  const maxFileBytes = Number.isInteger(options.maxFileBytes) && options.maxFileBytes > 0 ? options.maxFileBytes : DEFAULT_MAX_FILE_BYTES;

  if (typeof workspacePath !== "string" || workspacePath.trim() === "") return unavailableState(REASONS.NOT_A_GIT_WORKTREE);
  const cwd = workspacePath;

  const version = runGit(cwd, ["--version"], { timeoutMs, maxBufferBytes });
  if (!version.ok && version.reason) return unavailableState(version.reason);

  const inside = runGit(cwd, ["rev-parse", "--is-inside-work-tree"], { timeoutMs, maxBufferBytes });
  if (!inside.ok) return unavailableState(REASONS.NOT_A_GIT_WORKTREE);
  if (inside.stdout.toString("utf8").trim() !== "true") return unavailableState(REASONS.NOT_A_GIT_WORKTREE);

  const head = runGit(cwd, ["rev-parse", "HEAD"], { timeoutMs, maxBufferBytes });
  if (!head.ok) return incompleteState(REASONS.GIT_NO_COMMITS);
  const headHash = safeCommitHash(head.stdout.toString("utf8").trim());
  if (!headHash) return incompleteState(REASONS.GIT_NO_COMMITS);

  const branch = runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], { timeoutMs, maxBufferBytes });
  if (!branch.ok) return incompleteState(REASONS.WORKTREE_STATE_INCOMPLETE);
  const branchName = safeBranchName(branch.stdout.toString("utf8").trim());

  const status = runGit(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all", ...PROJECT_FILES], { timeoutMs, maxBufferBytes });
  if (!status.ok) {
    return status.reason
      ? incompleteState(status.reason)
      : incompleteState(REASONS.WORKTREE_STATE_INCOMPLETE);
  }
  const entries = parseStatusZ(status.stdout);
  const untrackedPaths = entries.filter((entry) => entry.status === "??").map((entry) => entry.pathBytes);
  const clean = entries.length === 0;

  if (untrackedPaths.length > maxUntrackedFiles) return incompleteState(REASONS.WORKTREE_STATE_INCOMPLETE);

  const diff = runGit(cwd, ["diff", "--binary", "HEAD", ...PROJECT_FILES], { timeoutMs, maxBufferBytes });
  if (!diff.ok) {
    return diff.reason
      ? incompleteState(diff.reason)
      : incompleteState(REASONS.GIT_OUTPUT_UNBOUNDED);
  }

  const untrackedFiles = [];
  let untrackedBytes = 0;
  for (const pathBytes of [...untrackedPaths].sort((a, b) => a.compare(b))) {
    let content;
    try {
      content = readBoundedFile(cwd, pathBytes, maxFileBytes);
    } catch {
      return incompleteState(REASONS.WORKTREE_STATE_INCOMPLETE);
    }
    if (content === null) continue;
    if (content.incomplete) return incompleteState(REASONS.WORKTREE_STATE_INCOMPLETE);
    const bytes = content.content;
    untrackedBytes += pathBytes.length + bytes.length;
    if (untrackedBytes > maxUntrackedBytes) return incompleteState(REASONS.WORKTREE_STATE_INCOMPLETE);
    untrackedFiles.push({ pathBytes, content: bytes });
  }

  return Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    available: true,
    complete: true,
    head: headHash,
    branch: branchName,
    worktreeHash: digestWorktree(diff.stdout, untrackedFiles),
    clean,
    reason: null
  });
}

module.exports = { captureGitState, REASONS, SCHEMA_VERSION };
