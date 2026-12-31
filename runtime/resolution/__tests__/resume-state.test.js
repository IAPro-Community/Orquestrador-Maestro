"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { checkpointResumePlan } = require("../checkpoint/resume-state");

test("checkpoint resume plan is advisory and provider-aware", () => {
  const plan = checkpointResumePlan({
    kind: "provider-checkpoint",
    checkpointId: "cp-1",
    providerId: "claude",
    failure: { reason: "timeout" },
    filesChanged: ["src/a.js"],
    evidence: [{ id: "ev-1" }],
    verification: { status: "failed" }
  }, { allowedProviders: ["claude"], remainingBudget: { calls: 1 } });
  assert.equal(plan.resumable, true);
  assert.equal(plan.reason, "CHECKPOINT_AVAILABLE");
  assert.equal(plan.failureReason, "timeout");
  assert.ok(plan.nextActions.some((line) => /budget/i.test(line)));
  const unavailable = checkpointResumePlan({ kind: "provider-checkpoint", providerId: "codex" }, { allowedProviders: ["claude"] });
  assert.equal(unavailable.resumable, false);
  assert.equal(unavailable.reason, "CHECKPOINT_PROVIDER_UNAVAILABLE");


test("checkpoint resume plan keeps zero remaining budget visible and sanitizes changed files", () => {
  const plan = checkpointResumePlan({
    kind: "provider-checkpoint",
    checkpointId: "cp-2",
    providerId: "claude",
    failure: { reason: "timeout" },
    filesChanged: ["src/a.js", "x".repeat(2000)]
  }, { allowedProviders: ["claude"], remainingBudget: 0 });
  assert.ok(plan.nextActions.some((line) => /budget/i.test(line)));
  assert.ok(plan.filesChanged.length === 2);
  assert.ok(plan.filesChanged[1].length <= 512);
});
});

const HEX_HEAD = "a".repeat(40);
const HEX_HASH = "b".repeat(64);

function gitCheckpoint(extra = {}) {
  return {
    kind: "provider-checkpoint",
    checkpointId: "cp-git",
    providerId: "claude",
    failure: { reason: "timeout" },
    git: { schemaVersion: 1, head: HEX_HEAD, branch: "main", worktreeHash: HEX_HASH, clean: true, complete: true },
    ...extra
  };
}

function currentGit(extra = {}) {
  return { schemaVersion: 1, available: true, complete: true, head: HEX_HEAD, branch: "main", worktreeHash: HEX_HASH, clean: true, reason: null, ...extra };
}

test("matching git binding allows resuming and reports a verified binding", () => {
  const plan = checkpointResumePlan(gitCheckpoint(), { allowedProviders: ["claude"], currentGit: currentGit() });
  assert.equal(plan.resumable, true);
  assert.equal(plan.reason, "CHECKPOINT_AVAILABLE");
  assert.equal(plan.gitBinding, "verified");
  assert.equal(plan.git.head, HEX_HEAD);
  assert.equal(plan.git.worktreeHash, HEX_HASH);
});

test("mismatched HEAD fails closed with CHECKPOINT_STALE_GIT_HEAD", () => {
  const plan = checkpointResumePlan(gitCheckpoint(), { allowedProviders: ["claude"], currentGit: currentGit({ head: "c".repeat(40) }) });
  assert.equal(plan.resumable, false);
  assert.equal(plan.reason, "CHECKPOINT_STALE_GIT_HEAD");
  assert.equal(plan.gitBinding, "stale");
});

test("mismatched worktree hash fails closed with CHECKPOINT_STALE_WORKTREE", () => {
  const plan = checkpointResumePlan(gitCheckpoint(), { allowedProviders: ["claude"], currentGit: currentGit({ worktreeHash: "d".repeat(64), clean: false }) });
  assert.equal(plan.resumable, false);
  assert.equal(plan.reason, "CHECKPOINT_STALE_WORKTREE");
  assert.equal(plan.gitBinding, "stale");
});

test("incomplete or unavailable current git state fails closed with CHECKPOINT_GIT_STATE_UNVERIFIED", () => {
  const incomplete = checkpointResumePlan(gitCheckpoint(), { allowedProviders: ["claude"], currentGit: currentGit({ complete: false, worktreeHash: null }) });
  assert.equal(incomplete.resumable, false);
  assert.equal(incomplete.reason, "CHECKPOINT_GIT_STATE_UNVERIFIED");
  const unavailable = checkpointResumePlan(gitCheckpoint(), { allowedProviders: ["claude"], currentGit: currentGit({ available: false, head: null, worktreeHash: null }) });
  assert.equal(unavailable.resumable, false);
  assert.equal(unavailable.reason, "CHECKPOINT_GIT_STATE_UNVERIFIED");
});

test("incomplete checkpoint binding fails closed even against a complete current capture", () => {
  const plan = checkpointResumePlan(
    gitCheckpoint({ git: { schemaVersion: 1, head: HEX_HEAD, branch: "main", worktreeHash: HEX_HASH, clean: false, complete: false } }),
    { allowedProviders: ["claude"], currentGit: currentGit() }
  );
  assert.equal(plan.resumable, false);
  assert.equal(plan.reason, "CHECKPOINT_GIT_STATE_UNVERIFIED");
});

test("complete checkpoint binding without valid hashes fails closed", () => {
  const missingWorktree = checkpointResumePlan(
    gitCheckpoint({ git: { schemaVersion: 1, head: HEX_HEAD, branch: "main", worktreeHash: null, clean: true, complete: true } }),
    { allowedProviders: ["claude"], currentGit: currentGit() }
  );
  assert.equal(missingWorktree.resumable, false);
  assert.equal(missingWorktree.reason, "CHECKPOINT_GIT_STATE_UNVERIFIED");
  assert.equal(missingWorktree.gitBinding, "unverified");
  const missingCurrent = checkpointResumePlan(
    gitCheckpoint(),
    { allowedProviders: ["claude"], currentGit: currentGit({ worktreeHash: null }) }
  );
  assert.equal(missingCurrent.resumable, false);
  assert.equal(missingCurrent.reason, "CHECKPOINT_GIT_STATE_UNVERIFIED");
});

test("missing currentGit keeps provider-aware resumability with an unverified binding", () => {
  const plan = checkpointResumePlan(gitCheckpoint(), { allowedProviders: ["claude"] });
  assert.equal(plan.resumable, true);
  assert.equal(plan.reason, "CHECKPOINT_AVAILABLE");
  assert.equal(plan.gitBinding, "unverified");
  assert.equal(plan.git.head, HEX_HEAD);
  assert.ok(plan.nextActions.some((line) => /git state/i.test(line)));
});

test("checkpoints without a git binding stay legacy provider-aware and unbound", () => {
  const plan = checkpointResumePlan({
    kind: "provider-checkpoint",
    checkpointId: "cp-legacy",
    providerId: "claude",
    failure: { reason: "timeout" }
  }, { allowedProviders: ["codex"], currentGit: currentGit() });
  assert.equal(plan.resumable, false);
  assert.equal(plan.reason, "CHECKPOINT_PROVIDER_UNAVAILABLE");
  assert.equal(plan.gitBinding, "unbound");
  assert.equal(plan.git, null);
  const available = checkpointResumePlan({ kind: "provider-checkpoint", providerId: "claude" }, { allowedProviders: ["claude"], currentGit: currentGit() });
  assert.equal(available.resumable, true);
  assert.equal(available.reason, "CHECKPOINT_AVAILABLE");
  assert.equal(available.gitBinding, "unbound");
});

test("git binding summaries never include paths or non-hex content", () => {
  const plan = checkpointResumePlan(gitCheckpoint({
    git: { schemaVersion: 1, head: HEX_HEAD, branch: "/tmp/evil main", worktreeHash: HEX_HASH, clean: true, complete: true }
  }), { allowedProviders: ["claude"] });
  assert.equal(plan.git.branch, null);
  assert.equal(JSON.stringify(plan).includes("evil"), false);
});
