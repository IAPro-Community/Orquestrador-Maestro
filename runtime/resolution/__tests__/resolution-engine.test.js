"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createResolution,
  finalizeResolution,
  resolutionProjection,
  deriveResolutionPolicy,
  buildProviderCheckpoint,
  checkpointPrompt,
  isValidatedRunSuccess
} = require("..");

test("canonical resolution derives strategy from the existing cognitive budget", () => {
  const contract = createResolution({
    task: { id: "task-1", objective: "fix", acceptanceCriteria: [] },
    cognitiveBudget: { id: "LEAN", tier: "lean", contextTokens: 4000, maxIntelligentRetries: 0 },
    mode: "shadow"
  });
  assert.equal(contract.engine, "maestro-resolution-engine");
  assert.equal(contract.strategy, "targeted");
  assert.equal(contract.budget.contextTokens, 4000);
  assert.equal(contract.outcome.state, "pending");
});

test("completed tasks with explicit acceptance criteria need passed verification", () => {
  const contract = createResolution({
    task: { id: "task-1", objective: "fix", acceptanceCriteria: ["tests pass"] },
    cognitiveBudget: { id: "STANDARD", tier: "standard", contextTokens: 8000 }
  });
  const incomplete = finalizeResolution({
    contract,
    runStatus: "completed",
    verification: { status: "skipped" },
    completion: { eligible: true },
    review: { status: "disabled" }
  });
  assert.equal(incomplete.outcome.state, "needs_attention");

  const validated = finalizeResolution({
    contract,
    runStatus: "completed",
    verification: { status: "passed" },
    completion: { eligible: true },
    review: { status: "disabled" }
  });
  assert.equal(validated.outcome.state, "validated");
});

test("skipped verification is not enough to validate unless not-applicable is explicit", () => {
  const contract = createResolution({
    task: { id: "task-1", objective: "inspect repository", acceptanceCriteria: [] },
    cognitiveBudget: { id: "LEAN", tier: "lean", contextTokens: 4000 }
  });
  const implicitSkip = finalizeResolution({
    contract,
    runStatus: "completed",
    verification: { status: "skipped", metadata: { applicability: "unspecified" } },
    completion: { eligible: true },
    review: { status: "disabled" }
  });
  assert.equal(implicitSkip.outcome.state, "needs_attention");

  const explicitlyNotApplicable = finalizeResolution({
    contract,
    runStatus: "completed",
    verification: { status: "skipped", metadata: { applicability: "not_applicable" } },
    completion: { eligible: true },
    review: { status: "disabled" }
  });
  assert.equal(explicitlyNotApplicable.outcome.state, "validated");
});

test("enforce mode is fail-closed without an explicit promotion authorization", () => {
  assert.throws(() => deriveResolutionPolicy({
    cognitiveBudget: { id: "STANDARD", tier: "standard", contextTokens: 8000 },
    mode: "enforce"
  }), /RESOLUTION_ENFORCE_NOT_READY/u);
});

test("resolution projection never upgrades completed to validated without evidence", () => {
  assert.equal(resolutionProjection({
    status: "pending",
    metadata: { resolution: { outcome: { state: "pending" }, strategy: "balanced", mode: "shadow" } }
  }).state, "running");
  assert.equal(resolutionProjection({ status: "completed", metadata: {} }).state, "needs_attention");
  assert.equal(resolutionProjection({
    status: "completed",
    metadata: { resolution: { outcome: { state: "validated" }, strategy: "balanced", mode: "shadow" } }
  }).state, "validated");
});


test("run success requires validated Resolution outcome while preserving legacy completed runs", () => {
  assert.equal(isValidatedRunSuccess({ status: "completed", metadata: {} }), true);
  assert.equal(isValidatedRunSuccess({
    status: "completed",
    metadata: { resolution: { outcome: { state: "validated" } } }
  }), true);
  assert.equal(isValidatedRunSuccess({
    status: "completed",
    metadata: { resolution: { outcome: { state: "needs_attention" } } }
  }), false);
  assert.equal(isValidatedRunSuccess({
    status: "completed",
    metadata: { resolution: { outcome: { state: "blocked" } } }
  }), false);
  assert.equal(isValidatedRunSuccess({
    status: "failed",
    metadata: { resolution: { outcome: { state: "failed" } } }
  }), false);
});

test("provider checkpoint sanitizes all durable continuation context", () => {
  const token = "ghp_" + "B".repeat(40);
  const checkpoint = buildProviderCheckpoint({
    task: { id: "task-1" },
    request: {
      description: `Fix auth using ${token} from /home/alice/private`,
      semanticTask: {
        id: "task-1",
        objective: `Objective ${token}`,
        requirements: [`Read /home/alice/private with ${token}`]
      },
      decisions: [`Keep ${token}`]
    },
    providerId: "fake",
    reason: `Authorization: Bearer ${token} /home/alice/private`,
    changes: { changedFiles: ["/home/alice/private/app.js"] }
  });
  const serialized = JSON.stringify(checkpoint);
  assert.doesNotMatch(serialized, new RegExp(token, "u"));
  assert.doesNotMatch(serialized, /\/home\/alice\/private/u);
  assert.match(checkpoint.failure.reason, /redacted/u);
  assert.match(checkpoint.objective, /redacted/u);
  assert.match(checkpoint.requirements[0], /redacted/u);
  assert.match(checkpoint.decisions[0], /redacted/u);
});

test("provider checkpoint bounds list fields, budget shape and prompt serialization", () => {
  const many = Array.from({ length: 100 }, (_, i) => `item-${i}`);
  const checkpoint = buildProviderCheckpoint({
    task: { id: "task-2" },
    request: { semanticTask: { objective: "obj", requirements: many }, decisions: many },
    providerId: "fake",
    reason: "failure",
    changes: { changedFiles: many },
    evidence: many.map((id) => ({ id })),
    remainingBudget: { calls: 1, nested: { secret: "x" }, fn: () => {} }
  });
  assert.ok(checkpoint.requirements.length <= 32);
  assert.ok(checkpoint.decisions.length <= 32);
  assert.ok(checkpoint.filesChanged.length <= 32);
  assert.ok(checkpoint.evidence.length <= 32);
  assert.deepEqual(checkpoint.remainingBudget, { calls: 1, nested: null, fn: null });
  const prompt = checkpointPrompt({ ...checkpoint, requirements: "not-array", filesChanged: null, evidence: {}, failure: null });
  assert.match(prompt, /Previous attempt ended because: unknown/u);
});

test("provider checkpoint stores a sanitized git binding without paths", () => {
  const checkpoint = buildProviderCheckpoint({
    task: { id: "task-git" },
    request: {},
    providerId: "fake",
    reason: "provider-failure",
    gitState: {
      schemaVersion: 1,
      available: true,
      complete: true,
      head: "a".repeat(40),
      branch: "feature/some-work",
      worktreeHash: "b".repeat(64),
      clean: false
    }
  });
  assert.deepEqual(checkpoint.git, {
    schemaVersion: 1,
    head: "a".repeat(40),
    branch: "feature/some-work",
    worktreeHash: "b".repeat(64),
    clean: false,
    complete: true
  });
  const prompt = checkpointPrompt(checkpoint);
  assert.equal(prompt.includes(checkpoint.git.head), false);
  assert.equal(prompt.includes(checkpoint.git.worktreeHash), false);

  const hostile = buildProviderCheckpoint({
    task: { id: "task-git-2" },
    request: {},
    providerId: "fake",
    reason: "provider-failure",
    gitState: {
      schemaVersion: 1,
      available: true,
      complete: true,
      head: "/tmp/evil; rm -rf",
      branch: "main with /home/secrets",
      worktreeHash: "not-a-hash",
      clean: null
    }
  });
  assert.deepEqual(hostile.git, { schemaVersion: 1, head: null, branch: null, worktreeHash: null, clean: null, complete: true });
  assert.equal(JSON.stringify(hostile).includes("evil"), false);
  assert.equal(JSON.stringify(hostile).includes("secrets"), false);
});

test("provider checkpoint without git state keeps a null binding and legacy shape", () => {
  const checkpoint = buildProviderCheckpoint({
    task: { id: "task-legacy" },
    request: {},
    providerId: "fake",
    reason: "provider-failure"
  });
  assert.equal(checkpoint.git, null);
  assert.equal(checkpoint.kind, "provider-checkpoint");
  const unavailable = buildProviderCheckpoint({
    task: { id: "task-legacy-2" },
    request: {},
    providerId: "fake",
    reason: "provider-failure",
    gitState: { schemaVersion: 1, available: false, complete: false, head: null, branch: null, worktreeHash: null, clean: null, reason: "NOT_A_GIT_WORKTREE" }
  });
  assert.equal(unavailable.git, null);
});
