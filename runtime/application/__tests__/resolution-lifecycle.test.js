"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { capabilities } = require("../../core");
const { MaestroApplication, ProviderRegistry } = require("../maestro-application");
const { JsonFileRunStore } = require("../../store");
const { checkpointResumePlan } = require("../../resolution/checkpoint/resume-state");
const { captureGitState } = require("../../resolution/checkpoint/git-state");

class Adapter {
  constructor(id, exitCode = 0, evidence = undefined) {
    this.id = id;
    this.exitCode = exitCode;
    this.evidence = evidence;
    this.requests = [];
  }
  async detect() { return { id: this.id, installed: true, executable: this.id }; }
  async capabilities() { return capabilities({ headless: true, streaming: true }); }
  async execute(request) {
    this.requests.push(request);
    return {
      pid: 1,
      cancel() {},
      result: Promise.resolve({
        providerId: this.id,
        pid: 1,
        exitCode: this.exitCode,
        stdout: this.exitCode === 0 ? "ok" : "",
        stderr: this.exitCode === 0 ? "" : "provider failed",
        durationMs: 1,
        cancelled: false,
        timedOut: false,
        evidence: this.evidence
      })
    };
  }
}

function createApp(root, adapters) {
  return new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry(adapters),
    skills: { get: () => null }
  });
}

const passCommand = { name: "test", command: `${process.execPath} -e "process.exit(0)"` };
const failCommand = { name: "test", command: `${process.execPath} -e "process.exit(1)"` };

test("provider handoff creates a checkpoint and continues the same semantic task", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-handoff-"));
  const primary = new Adapter("primary", 1);
  const fallback = new Adapter("fallback", 0);
  const app = createApp(root, [primary, fallback]);

  const outcome = await app.executeTaskWithHandoff({
    providerId: "primary",
    providerFallbacks: ["fallback"],
    model: "primary-only-model",
    description: "Complete task",
    semanticTaskId: "handoff-task",
    semanticTask: { id: "handoff-task", objective: "Complete task", acceptanceCriteria: ["tests pass"] },
    evidence: [{ type: "test", content: "deterministic verifier evidence", acceptanceCriterion: "tests pass", producer: "test-suite", confidence: 100 }],
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.status, "completed");
  assert.equal(outcome.run.metadata.resolution.outcome.state, "validated");
  assert.equal(outcome.handoff.switched, true);
  assert.equal(outcome.handoff.providerSwitches, 1);
  assert.equal(primary.requests.length, 1);
  assert.equal(fallback.requests.length, 1);
  assert.equal(primary.requests[0].model, "primary-only-model");
  assert.equal(fallback.requests[0].model, undefined);
  assert.match(fallback.requests[0].prompt, /Provider-neutral continuation checkpoint/u);

  const runs = await app.listRuns({ taskId: "handoff-task" });
  assert.equal(runs.length, 2);
  assert.equal(new Set(runs.map((run) => run.taskId)).size, 1);
  const firstRun = runs.find((run) => run.providerId === "primary");
  assert.ok(firstRun);
  assert.equal((await app.listArtifacts({ runId: firstRun.id })).some((artifact) => artifact.type === "CHECKPOINT"), true);
  assert.equal((await app.store.listEvents({ runId: firstRun.id })).some((event) => event.type === "provider.handoff"), true);
});

test("provider handoff checkpoint binds the workspace git state", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-handoff-git-"));
  const runGit = (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  };
  runGit(["init"]);
  runGit(["config", "user.email", "test@example.com"]);
  runGit(["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(root, "tracked.txt"), "baseline\n");
  runGit(["add", "."]);
  runGit(["commit", "-m", "baseline"]);

  const primary = new Adapter("primary", 1);
  const fallback = new Adapter("fallback", 0);
  const app = createApp(root, [primary, fallback]);
  const outcome = await app.executeTaskWithHandoff({
    providerId: "primary",
    providerFallbacks: ["fallback"],
    description: "Complete task in git workspace",
    semanticTaskId: "handoff-git-task",
    semanticTask: { id: "handoff-git-task", objective: "Complete task", acceptanceCriteria: ["tests pass"] },
    evidence: [{ type: "test", content: "deterministic verifier evidence", acceptanceCriterion: "tests pass", producer: "test-suite", confidence: 100 }],
    verificationCommands: [passCommand]
  });
  assert.equal(outcome.handoff.providerSwitches, 1);

  const runs = await app.listRuns({ taskId: "handoff-git-task" });
  const firstRun = runs.find((run) => run.providerId === "primary");
  assert.ok(firstRun);
  const artifact = (await app.listArtifacts({ runId: firstRun.id })).find((item) => item.type === "CHECKPOINT");
  assert.ok(artifact);
  const binding = artifact.metadata?.git;
  assert.ok(binding);
  assert.equal(binding.complete, true);
  assert.match(binding.head, /^[0-9a-f]{40}$/);
  assert.match(binding.worktreeHash, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(artifact.metadata).includes(root), false);

  // HEAD cannot move during a handoff (no commits), but the local run store
  // may rewrite files inside the workspace, so the worktree may legitimately
  // read as stale. Both outcomes must stay fail-closed and reconcilable.
  const fresh = captureGitState(root);
  assert.equal(fresh.head, binding.head);
  const plan = checkpointResumePlan(artifact.metadata, { allowedProviders: ["primary", "fallback"], currentGit: fresh });
  assert.ok(plan.gitBinding === "verified" || plan.gitBinding === "stale");
  if (plan.gitBinding === "stale") {
    assert.equal(plan.reason, "CHECKPOINT_STALE_WORKTREE");
    assert.equal(plan.resumable, false);
    const reconciled = checkpointResumePlan(artifact.metadata, {
      allowedProviders: ["primary", "fallback"],
      currentGit: { ...fresh, worktreeHash: binding.worktreeHash }
    });
    assert.equal(reconciled.resumable, true);
    assert.equal(reconciled.gitBinding, "verified");
  }
});

test("deterministic validation failure does not switch provider", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-no-handoff-validation-"));
  const primary = new Adapter("primary", 0);
  const fallback = new Adapter("fallback", 0);
  const app = createApp(root, [primary, fallback]);

  const outcome = await app.executeTaskWithHandoff({
    providerId: "primary",
    providerFallbacks: ["fallback"],
    description: "Task with deterministic verifier",
    semanticTaskId: "validation-task",
    semanticTask: { id: "validation-task", objective: "Task with deterministic verifier", acceptanceCriteria: ["tests pass"] },
    evidence: [{ type: "test", content: "deterministic verifier evidence", acceptanceCriterion: "tests pass", producer: "test-suite", confidence: 100 }],
    verificationCommands: [failCommand]
  });

  assert.equal(outcome.run.metadata.resolution.outcome.state, "needs_attention");
  assert.equal(outcome.handoff.providerSwitches, 0);
  assert.equal(outcome.handoff.attempts[0].failureClass, "validation-failure");
  assert.equal(primary.requests.length, 1);
  assert.equal(fallback.requests.length, 0);
});

test("validated outcome history records revoke and revalidate transitions", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-outcome-history-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const base = {
    providerId: "fake",
    description: "Stable task",
    semanticTaskId: "stable-task",
    semanticTask: { id: "stable-task", objective: "Stable task", acceptanceCriteria: ["tests pass"] },
    evidence: [{ type: "test", content: "deterministic verifier evidence", acceptanceCriterion: "tests pass", producer: "test-suite", confidence: 100 }]
  };

  const first = await app.executeRun({ ...base, verificationCommands: [passCommand] });
  assert.equal(first.run.metadata.resolution.outcome.state, "validated");

  const second = await app.executeRun({ ...base, verificationCommands: [failCommand] });
  assert.equal(second.run.metadata.resolution.outcome.state, "needs_attention");

  const third = await app.executeRun({ ...base, verificationCommands: [passCommand] });
  assert.equal(third.run.metadata.resolution.outcome.state, "validated");

  const events = (await app.store.listEvents({}))
    .filter((event) => event.data?.taskId === "stable-task")
    .map((event) => event.type);
  assert.deepEqual(events.filter((type) => type.startsWith("outcome.")), [
    "outcome.validated",
    "outcome.revoked",
    "outcome.revalidated"
  ]);
});

test("persisted evidence is joined into task and mission proof bundles", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-proof-bundle-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const mission = await app.createMission({ workspacePath: root, objective: "Ship verified change", status: "running" });

  const outcome = await app.executeRun({
    providerId: "fake",
    missionId: mission.id,
    description: "Ship verified change",
    semanticTaskId: "proof-task",
    semanticTask: {
      id: "proof-task",
      objective: "Ship verified change",
      acceptanceCriteria: ["tests pass"],
      evidenceRequirements: ["tests pass"]
    },
    evidence: [{
      type: "test",
      content: "deterministic verifier passed",
      acceptanceCriterion: "tests pass",
      producer: "test-suite",
      confidence: 100
    }],
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.metadata.resolution.outcome.state, "validated");
  const persistedTaskId = outcome.run.taskId;
  assert.notEqual(persistedTaskId, "proof-task");
  const persistedTask = await app.getTask(persistedTaskId);
  assert.equal(persistedTask.metadata.semanticTaskId, "proof-task");
  const evidence = await app.listEvidence({ taskId: persistedTaskId });
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].runId, outcome.run.id);
  assert.equal(evidence[0].verificationId, outcome.verification.id);

  const taskProof = await app.getTaskProofBundle(persistedTaskId);
  assert.equal(taskProof.latestOutcome.state, "validated");
  assert.equal(taskProof.evidence.length, 1);
  assert.equal(taskProof.runs[0].verifications[0].status, "passed");

  const missionProof = await app.getMissionProofBundle(mission.id);
  assert.equal(missionProof.summary.tasks, 1);
  assert.equal(missionProof.summary.validatedTasks, 1);
  assert.equal(missionProof.summary.validated, true);
  assert.equal(missionProof.mission.resolution.state, "validated");
});


test("completion merges request and provider evidence and binds a semantic task without its own id", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-evidence-merge-"));
  const provider = new Adapter("fake", 0, [{
    type: "provider-evidence",
    content: "provider requirement evidence",
    acceptanceCriterion: "provider requirement",
    producer: "provider"
  }]);
  const app = createApp(root, [provider]);

  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Combine evidence",
    semanticTaskId: "combined-evidence-task",
    semanticTask: {
      objective: "Combine evidence",
      acceptanceCriteria: ["request criterion"],
      evidenceRequirements: ["provider requirement"]
    },
    evidence: [{
      type: "request-evidence",
      content: "request criterion evidence",
      acceptanceCriterion: "request criterion",
      producer: "request"
    }],
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.metadata.resolution.outcome.state, "validated");
  const evidence = await app.listEvidence({ taskId: "combined-evidence-task" });
  assert.equal(evidence.length, 2);
  assert.deepEqual(new Set(evidence.map((entry) => entry.acceptanceCriterion)), new Set(["request criterion", "provider requirement"]));
});


test("same semantic task id remains isolated across missions", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-mission-task-identity-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const firstMission = await app.createMission({ workspacePath: root, objective: "First mission", status: "running" });
  const secondMission = await app.createMission({ workspacePath: root, objective: "Second mission", status: "running" });
  const request = {
    providerId: "fake",
    description: "Shared planner task",
    semanticTaskId: "task-1",
    semanticTask: { id: "task-1", objective: "Shared planner task", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  };

  const first = await app.executeRun({ ...request, missionId: firstMission.id });
  const second = await app.executeRun({ ...request, missionId: secondMission.id });

  assert.notEqual(first.run.taskId, second.run.taskId);
  assert.notEqual(first.run.taskId, "task-1");
  assert.notEqual(second.run.taskId, "task-1");
  assert.equal((await app.getTask(first.run.taskId)).metadata.semanticTaskId, "task-1");
  assert.equal((await app.getTask(second.run.taskId)).metadata.semanticTaskId, "task-1");

  const firstProof = await app.getMissionProofBundle(firstMission.id);
  const secondProof = await app.getMissionProofBundle(secondMission.id);
  assert.deepEqual(firstProof.tasks.map((bundle) => bundle.task.id), [first.run.taskId]);
  assert.deepEqual(secondProof.tasks.map((bundle) => bundle.task.id), [second.run.taskId]);
});

test("pre-execution policy errors never trigger provider fallback", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-no-policy-handoff-"));
  const primary = new Adapter("primary", 0);
  const fallback = new Adapter("fallback", 0);
  const app = createApp(root, [primary, fallback]);

  await assert.rejects(
    app.executeTaskWithHandoff({
      providerId: "primary",
      providerFallbacks: ["fallback"],
      description: "Unauthorized enforce task",
      semanticTaskId: "policy-task",
      semanticTask: { id: "policy-task", objective: "Unauthorized enforce task", acceptanceCriteria: [] },
      resolutionMode: "enforce"
    }),
    /RESOLUTION_ENFORCE_NOT_READY/u
  );

  assert.equal(primary.requests.length, 0);
  assert.equal(fallback.requests.length, 0);
});

test("provider evidence is sanitized before durable persistence", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-evidence-redaction-"));
  const token = "ghp_" + "A".repeat(40);
  const provider = new Adapter("fake", 0, [{
    type: `provider-${token}`,
    content: `provider diagnostic Bearer ${token} at /home/alice/private/repo`,
    producer: `provider-${token}`,
    artifactId: "artifact-does-not-exist",
    metadata: { authorization: `Bearer ${token}`, path: "/home/alice/private/repo" }
  }]);
  const app = createApp(root, [provider]);

  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Persist safe evidence",
    semanticTaskId: "safe-evidence",
    semanticTask: { id: "safe-evidence", objective: "Persist safe evidence", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  const persisted = await app.listEvidence({ taskId: outcome.run.taskId });
  const serialized = JSON.stringify(persisted);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].artifactId, undefined);
  assert.doesNotMatch(serialized, new RegExp(token, "u"));
  assert.doesNotMatch(serialized, /\/home\/alice\/private/u);
  assert.match(serialized, /redacted/u);
});


test("pre-run provider failure is anchored to the fallback run audit trail", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-pre-run-handoff-"));
  const fallback = new Adapter("fallback", 0);
  const app = createApp(root, [fallback]);

  const outcome = await app.executeTaskWithHandoff({
    providerId: "missing-provider",
    providerFallbacks: ["fallback"],
    description: "Recover from unavailable provider",
    semanticTaskId: "pre-run-handoff",
    semanticTask: { id: "pre-run-handoff", objective: "Recover from unavailable provider", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.providerId, "fallback");
  assert.equal(outcome.handoff.providerSwitches, 1);
  assert.equal(outcome.handoff.attempts[0].providerId, "missing-provider");
  assert.equal(outcome.handoff.attempts[0].runId, null);

  const artifacts = await app.listArtifacts({ runId: outcome.run.id });
  assert.equal(artifacts.some((artifact) => artifact.type === "CHECKPOINT" && artifact.name === "provider-handoff-pre-run"), true);
  const events = await app.store.listEvents({ runId: outcome.run.id });
  assert.equal(events.some((event) => event.type === "provider.handoff" && event.data?.preRunFailure === true), true);
});


test("mission proof collapses a legacy semantic placeholder into the canonical runtime task", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-proof-legacy-task-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const mission = await app.createMission({ workspacePath: root, objective: "Legacy-compatible proof", status: "running" });

  await app.store.saveTask({
    id: "task-1",
    projectId: mission.projectId,
    description: "Legacy graph placeholder",
    metadata: {
      missionId: mission.id,
      graphId: "graph-1",
      semantic: { id: "task-1", objective: "Legacy-compatible proof" }
    }
  });

  const outcome = await app.executeRun({
    providerId: "fake",
    missionId: mission.id,
    description: "Legacy-compatible proof",
    semanticTaskId: "task-1",
    semanticTask: { id: "task-1", objective: "Legacy-compatible proof", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  const proof = await app.getMissionProofBundle(mission.id);
  assert.equal(proof.tasks.length, 1);
  assert.equal(proof.tasks[0].task.id, outcome.run.taskId);
  assert.equal(proof.summary.validated, true);
});


test("resolved planner skill reaches the provider prompt after runtime compaction", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-skill-prompt-"));
  const provider = new Adapter("fake", 0);
  const skill = Object.freeze({
    identity: "maestro/skill-testing",
    id: "skill-testing",
    displayName: "Testing",
    path: path.join(root, "skills", "skill-testing"),
    source: "maestro",
    verification: "maestro_verified"
  });
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: (key) => key === "skill-testing" || key === skill.identity ? skill : null }
  });

  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Run the testing skill",
    skills: ["skill-testing"],
    semanticTaskId: "skill-task",
    semanticTask: {
      id: "skill-task",
      objective: "Run the testing skill",
      requiredSkills: ["skill-testing"],
      complexity: "simple",
      acceptanceCriteria: []
    },
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.status, "completed");
  assert.equal(provider.requests.length, 1);
  assert.match(provider.requests[0].prompt, /Resolved skills:/u);
  assert.match(provider.requests[0].prompt, /maestro\/skill-testing/u);
  assert.match(provider.requests[0].prompt, /skills[/\\]skill-testing/u);
});


test("request payload cannot self-authorize Resolution enforce mode", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-enforce-auth-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);

  await assert.rejects(
    app.executeRun({
      providerId: "fake",
      description: "Unauthorized enforce",
      semanticTaskId: "enforce-task",
      semanticTask: { id: "enforce-task", objective: "Unauthorized enforce", acceptanceCriteria: [] },
      resolutionMode: "enforce",
      resolutionEnforceAuthorized: true
    }),
    (error) => error?.code === "RESOLUTION_ENFORCE_NOT_READY"
  );
  assert.equal(provider.requests.length, 0);
});

test("Mission identity constrains execution project and workspace", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-mission-scope-root-"));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-mission-scope-other-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const mission = await app.createMission({ workspacePath: other, objective: "Other workspace", status: "running" });

  await assert.rejects(
    app.executeRun({
      providerId: "fake",
      missionId: mission.id,
      workspacePath: root,
      description: "Wrong workspace",
      semanticTaskId: "scope-task",
      semanticTask: { id: "scope-task", objective: "Wrong workspace", acceptanceCriteria: [] }
    }),
    (error) => error?.code === "MISSION_SCOPE_MISMATCH"
  );

  await assert.rejects(
    app.executeRun({
      providerId: "fake",
      missionId: "mission-does-not-exist",
      description: "Missing mission",
      semanticTaskId: "missing-mission-task",
      semanticTask: { id: "missing-mission-task", objective: "Missing mission", acceptanceCriteria: [] }
    }),
    (error) => error?.code === "MISSION_NOT_FOUND"
  );
});

test("durable DIFF artifact stores hashes and metadata, never raw source patches", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-diff-artifact-"));
  const secret = "sk-proj-" + "C".repeat(40);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: {} }), "utf8");
  require("node:child_process").execFileSync("git", ["init"], { cwd: root });
  require("node:child_process").execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  require("node:child_process").execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
  fs.writeFileSync(path.join(root, "app.js"), "module.exports = 1;\n", "utf8");
  require("node:child_process").execFileSync("git", ["add", "."], { cwd: root });
  require("node:child_process").execFileSync("git", ["commit", "-m", "base"], { cwd: root });

  class EditingAdapter extends Adapter {
    execute(request) {
      this.requests.push(request);
      fs.writeFileSync(path.join(root, "app.js"), `module.exports = "${secret}";\n`, "utf8");
      return { result: Promise.resolve({ exitCode: 0, stdout: "", stderr: "", cancelled: false, timedOut: false }) };
    }
  }

  const provider = new EditingAdapter("fake", 0);
  const app = createApp(root, [provider]);
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Change app",
    semanticTaskId: "diff-task",
    semanticTask: { id: "diff-task", objective: "Change app", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  const artifacts = await app.listArtifacts({ runId: outcome.run.id });
  const diffArtifact = artifacts.find((artifact) => artifact.type === "DIFF");
  assert.ok(diffArtifact);
  const serialized = JSON.stringify(diffArtifact.metadata);
  assert.doesNotMatch(serialized, new RegExp(secret, "u"));
  assert.equal(diffArtifact.metadata.changes.patchHashes.combined.length, 64);
  assert.ok(diffArtifact.metadata.changes.patchBytes.combined > 0);
  assert.equal(Object.hasOwn(diffArtifact.metadata.changes, "patch"), false);
  assert.equal(Object.hasOwn(diffArtifact.metadata.changes, "workingTreePatch"), false);
  assert.equal(Object.hasOwn(diffArtifact.metadata.changes, "untrackedContent"), false);
});


test("legacy semantic-task Runs remain visible in outcome history and Mission Proof after ID migration", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-proof-legacy-history-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const mission = await app.createMission({ workspacePath: root, objective: "Preserve old history", status: "running" });

  await app.store.saveTask({
    id: "task-1",
    projectId: mission.projectId,
    description: "Legacy task",
    createdAt: new Date(Date.now() - 2000).toISOString(),
    metadata: {
      missionId: mission.id,
      semanticTaskId: "task-1",
      semanticTask: { id: "task-1", objective: "Preserve old history", acceptanceCriteria: [] }
    }
  });
  await app.store.saveRun({
    id: "legacy-run",
    taskId: "task-1",
    providerId: "legacy",
    status: "completed",
    startedAt: new Date(Date.now() - 1900).toISOString(),
    completedAt: new Date(Date.now() - 1800).toISOString(),
    metadata: {
      resolution: {
        engine: "maestro-resolution-engine",
        outcome: {
          state: "validated",
          reason: "definition-of-done-satisfied",
          definitionOfDone: { intent: "Preserve old history" },
          validatedAt: new Date(Date.now() - 1800).toISOString(),
          revokedAt: null
        }
      }
    }
  });

  const outcome = await app.executeRun({
    providerId: "fake",
    missionId: mission.id,
    description: "Preserve old history",
    semanticTaskId: "task-1",
    semanticTask: { id: "task-1", objective: "Preserve old history", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  const history = await app.getTaskOutcomeHistory(outcome.run.taskId);
  assert.deepEqual(history.map((entry) => entry.runId), ["legacy-run", outcome.run.id]);

  const proof = await app.getMissionProofBundle(mission.id);
  assert.equal(proof.tasks.length, 1);
  assert.deepEqual(proof.tasks[0].runs.map((entry) => entry.runId), ["legacy-run", outcome.run.id]);
});


test("Run creation preserves an existing project workspace binding", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-project-scope-root-"));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-project-scope-other-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const registered = await app.registerProject({ projectPath: root });

  await assert.rejects(
    app.executeRun({
      providerId: "fake",
      projectId: registered.id,
      workspacePath: other,
      description: "Project scope check",
      semanticTaskId: "project-scope-task",
      semanticTask: { id: "project-scope-task", objective: "Project scope check", acceptanceCriteria: [] }
    }),
    (error) => error?.code === "PROJECT_SCOPE_MISMATCH"
  );

  const after = await app.getProject(registered.id);
  assert.equal(path.resolve(after.path), path.resolve(root));
});


test("routine git task stays solo even when multiagent policy is requested", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-solo-git-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);

  const outcome = await app.executeRun({
    providerId: "fake",
    policyId: "multiagent",
    description: "git commit -m fix",
    semanticTaskId: "git-commit-task",
    semanticTask: { id: "git-commit-task", objective: "Create the requested commit", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.metadata.delegation.allowSubagents, false);
  assert.equal(outcome.run.metadata.delegation.reason, "routine-git-operation");
  assert.match(provider.requests[0].prompt, /Delegation contract: SOLO/u);
});

test("identified child agent violates a solo contract and prevents validated outcome", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-solo-violation-"));
  class FanoutAdapter extends Adapter {
    async execute(request) {
      this.requests.push(request);
      return {
        pid: 1,
        cancel() {},
        result: Promise.resolve({
          providerId: this.id,
          pid: 1,
          exitCode: 0,
          stdout: JSON.stringify({ type: "agent.started", agent_id: "child-1", role: "worker" }),
          stderr: "",
          durationMs: 1,
          cancelled: false,
          timedOut: false
        })
      };
    }
  }

  const provider = new FanoutAdapter("fake", 0);
  const app = createApp(root, [provider]);
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Fix a local bug",
    semanticTaskId: "solo-task",
    semanticTask: { id: "solo-task", objective: "Fix a local bug", acceptanceCriteria: [] },
    verificationCommands: [passCommand]
  });

  assert.equal(outcome.run.status, "completed");
  assert.equal(outcome.run.metadata.resolution.outcome.state, "needs_attention");
  assert.equal(outcome.run.metadata.resolution.outcome.reason, "delegation-contract-violated");
  assert.equal(outcome.failureClass, "policy-block");
  const events = await app.store.listEvents({ runId: outcome.run.id });
  assert.equal(events.some((event) => event.type === "delegation.violation"), true);
});


test("run without verifier cannot validate unless not-applicable is explicit", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-verification-applicability-"));
  const provider = new Adapter("fake", 0);
  const app = createApp(root, [provider]);
  const base = {
    providerId: "fake",
    description: "Inspect repository",
    semanticTaskId: "inspect-task",
    semanticTask: { id: "inspect-task", objective: "Inspect repository", acceptanceCriteria: [] },
    verificationCommands: []
  };

  const implicit = await app.executeRun(base);
  assert.equal(implicit.verification.status, "skipped");
  assert.equal(implicit.verification.metadata.applicability, "unspecified");
  assert.equal(implicit.run.metadata.resolution.outcome.state, "needs_attention");

  const explicit = await app.executeRun({
    ...base,
    verificationNotApplicable: true,
    verificationNotApplicableReason: "read-only inspection has no executable project gate"
  });
  assert.equal(explicit.verification.metadata.applicability, "not_applicable");
  assert.equal(explicit.run.metadata.resolution.outcome.state, "validated");
});
