"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { captureGitState } = require("../checkpoint/git-state");

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

function makeGitRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-git-state-"));
  git(root, ["init"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(root, "tracked.txt"), "one\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "init"]);
  return root;
}

test("captureGitState reports head, branch, and a stable worktree hash for a clean repo", () => {
  const root = makeGitRepo();
  const first = captureGitState(root);
  assert.equal(first.schemaVersion, 1);
  assert.equal(first.available, true);
  assert.equal(first.complete, true);
  assert.equal(first.clean, true);
  assert.match(first.head, /^[0-9a-f]{40}$/);
  assert.ok(typeof first.branch === "string" && first.branch.length > 0);
  assert.match(first.worktreeHash, /^[0-9a-f]{64}$/);
  const second = captureGitState(root);
  assert.equal(second.worktreeHash, first.worktreeHash);
  assert.equal(JSON.stringify(first).includes("tracked"), false);
});

test("captureGitState changes the worktree hash for tracked, untracked, and untracked-content edits", () => {
  const root = makeGitRepo();
  const clean = captureGitState(root).worktreeHash;

  fs.writeFileSync(path.join(root, "tracked.txt"), "two\n");
  const trackedModified = captureGitState(root);
  assert.equal(trackedModified.clean, false);
  assert.notEqual(trackedModified.worktreeHash, clean);

  fs.writeFileSync(path.join(root, "tracked.txt"), "one\n");
  fs.writeFileSync(path.join(root, "extra.txt"), "untracked\n");
  const untrackedAdded = captureGitState(root);
  assert.notEqual(untrackedAdded.worktreeHash, clean);

  fs.writeFileSync(path.join(root, "extra.txt"), "untracked changed\n");
  const untrackedModified = captureGitState(root);
  assert.notEqual(untrackedModified.worktreeHash, untrackedAdded.worktreeHash);

  fs.rmSync(path.join(root, "extra.txt"));
  assert.equal(captureGitState(root).worktreeHash, clean);
});

test("captureGitState ignores Maestro's own records, tracked or not, and nothing else", () => {
  const root = makeGitRepo();
  fs.mkdirSync(path.join(root, ".orquestrador"));
  fs.mkdirSync(path.join(root, "sub"));
  fs.writeFileSync(path.join(root, ".orquestrador", "tracked.json"), "1");
  fs.writeFileSync(path.join(root, "sub", "a.txt"), "1");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "records"]);
  const clean = captureGitState(root);
  fs.writeFileSync(path.join(root, ".orquestrador", "tracked.json"), "2");
  fs.writeFileSync(path.join(root, ".orquestrador", "run.json"), "x".repeat(200 * 1024));
  assert.deepEqual(captureGitState(root), clean);
  assert.equal(clean.clean, true);
  // A name that only looks like it, and a change seen from a subfolder, still count.
  fs.writeFileSync(path.join(root, ".orquestrador-notes"), "1");
  assert.notEqual(captureGitState(root).worktreeHash, clean.worktreeHash);
  fs.rmSync(path.join(root, ".orquestrador-notes"));
  const sub = captureGitState(path.join(root, "sub")).worktreeHash;
  fs.writeFileSync(path.join(root, "tracked.txt"), "two\n");
  assert.notEqual(captureGitState(path.join(root, "sub")).worktreeHash, sub);
});

test("captureGitState fails closed for non-git directories", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-not-git-"));
  const state = captureGitState(root);
  assert.equal(state.available, false);
  assert.equal(state.complete, false);
  assert.equal(state.head, null);
  assert.equal(state.branch, null);
  assert.equal(state.worktreeHash, null);
  assert.equal(state.clean, null);
  assert.equal(typeof state.reason, "string");
  assert.match(state.reason, /GIT|WORKTREE/);
});

test("captureGitState marks oversized or overcounted untracked state incomplete without a hash", () => {
  const root = makeGitRepo();
  fs.writeFileSync(path.join(root, "a.txt"), "x".repeat(64));
  fs.writeFileSync(path.join(root, "b.txt"), "y".repeat(64));

  const tooMany = captureGitState(root, { maxUntrackedFiles: 1 });
  assert.equal(tooMany.available, true);
  assert.equal(tooMany.complete, false);
  assert.equal(tooMany.worktreeHash, null);
  assert.equal(tooMany.clean, null);
  assert.equal(typeof tooMany.reason, "string");

  const tooBig = captureGitState(root, { maxUntrackedBytes: 32 });
  assert.equal(tooBig.complete, false);
  assert.equal(tooBig.worktreeHash, null);

  const perFile = captureGitState(root, { maxFileBytes: 8 });
  assert.equal(perFile.complete, false);
  assert.equal(perFile.worktreeHash, null);
});

test("captureGitState never emits raw paths or file content in the returned state", () => {
  const root = makeGitRepo();
  fs.writeFileSync(path.join(root, "secret-marker-file.txt"), "secret-marker-content\n");
  const state = captureGitState(root);
  const serialized = JSON.stringify(state);
  assert.equal(serialized.includes("secret-marker"), false);
  assert.equal(serialized.includes(root), false);
});

test("captureGitState fails closed on symlinked or non-regular untracked entries", { skip: process.platform === "win32" }, () => {
  const root = makeGitRepo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-git-outside-"));
  try {
    fs.writeFileSync(path.join(outside, "secret.txt"), "outside-secret\n");
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt"), "file");
    const state = captureGitState(root);
    assert.equal(state.available, true);
    assert.equal(state.complete, false);
    assert.equal(state.worktreeHash, null);
    assert.equal(state.reason, "WORKTREE_STATE_INCOMPLETE");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
