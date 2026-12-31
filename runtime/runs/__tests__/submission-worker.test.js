"use strict";

const { buildRunReport } = require("../run-report");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const { capabilities } = require("../../core");
const { MaestroApplication, ProviderRegistry } = require("../../application/maestro-application");
const { JsonFileRunStore } = require("../../store");
const { submitExecutablePlan } = require("../executable-submission");
const { createSubmissionWorker } = require("../submission-worker");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

class FakeOpenCode {
  constructor() { this.id = "opencode"; this.calls = 0; }
  async detect() { return { id: this.id, installed: true, executable: "fake-opencode" }; }
  async capabilities() { return capabilities({ headless: true, streaming: true }); }
  async execute() {
    this.calls++;
    return {
      pid: 10, cancel() {},
      result: Promise.resolve({
        providerId: this.id, pid: 10, exitCode: 0,
        stdout: "verified", stderr: "", durationMs: 1,
        cancelled: false, timedOut: false
      })
    };
  }
}

async function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-worker-e2e-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const projectRoot = path.join(tmp, "project");
  fs.mkdirSync(projectRoot);
  git(projectRoot, "init", "-q");
  git(projectRoot, "config", "user.name", "Fixture");
  git(projectRoot, "config", "user.email", "fixture@example.invalid");
  fs.writeFileSync(path.join(projectRoot, "README.md"), "base\n");
  git(projectRoot, "add", "README.md");
  git(projectRoot, "commit", "-qm", "base");
  const store = new JsonFileRunStore({ filePath: path.join(tmp, "runs.json") });
  await store.initialize();
  await store.createProject({ id: "project-worker-001", path: projectRoot });
  const provider = new FakeOpenCode();
  const app = new MaestroApplication({
    projectRoot, store, providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  return { store, app, provider, projectRoot };
}

function submitParams(clientKey) {
  return {
    clientKey,
    artifact: {
      id: "artifact-worker-001", version: 1,
      content: "Worker fixture prompt with bounded length.",
      sha256: null
    },
    approvedModelUse: true,
    plan: {
      tasks: [{
        id: "task-worker-001", title: "Verify readme", objective: "Inspect the repository README",
        dependsOn: [], acceptanceCriteria: ["README inspected without changes"]
      }]
    },
    assignments: [{ taskId: "task-worker-001", providerId: "opencode", sandbox: "none" }],
    approval: { decision: "approved", approvedBy: "operator" }
  };
}

const sha = (value) => require("node:crypto").createHash("sha256").update(value).digest("hex");

test("worker executes one durable submission exactly once and reports its terminal state", async (t) => {
  const f = await fixture(t);
  const params = submitParams("submit-worker-key-001");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  assert.equal(ack.status, "PENDING_WORKER");

  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-e2e-fixed-001", pollIntervalMs: 50
  });
  const first = await worker.step();
  assert.equal(first.claimed, 1);
  assert.equal(first.outcomes.length, 1);
  assert.equal(first.outcomes[0].submissionStatus, "COMPLETED");
  assert.equal(first.outcomes[0].runId, ack.submissionId ? first.outcomes[0].runId : null);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "COMPLETED");
  assert.equal(f.provider.calls, 1);

  // An exhausted queue claims nothing; a second worker cannot replay.
  const second = await worker.step();
  assert.equal(second.claimed, 0);
  const workerTwo = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-e2e-fixed-002", pollIntervalMs: 50
  });
  const raced = await workerTwo.step();
  assert.equal(raced.claimed, 0);
  assert.equal(f.provider.calls, 1);
});

test("worker only claims and recovers submissions for its own project root", async (t) => {
  const f = await fixture(t);
  const otherRoot = path.join(path.dirname(f.projectRoot), "other-project");
  fs.mkdirSync(otherRoot);
  git(otherRoot, "init", "-q");
  git(otherRoot, "config", "user.name", "Fixture");
  git(otherRoot, "config", "user.email", "fixture@example.invalid");
  fs.writeFileSync(path.join(otherRoot, "README.md"), "other\n");
  git(otherRoot, "add", "README.md");
  git(otherRoot, "commit", "-qm", "other");
  await f.store.createProject({ id: "project-worker-other", path: otherRoot });
  const params = submitParams("submit-worker-other-001");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: otherRoot, workspacePath: otherRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-scope-001", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.claimed, 0);
  assert.equal(f.provider.calls, 0);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "PENDING_WORKER");
});

test("worker stays idle and healthy until its project is registered", async (t) => {
  const f = await fixture(t);
  const root = path.join(path.dirname(f.projectRoot), "new-project");
  fs.mkdirSync(root);
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: root, workerId: "worker-idle-001", pollIntervalMs: 50
  });
  const idle = await worker.step();
  assert.equal(idle.claimed, 0);
  assert.equal(idle.healthy, true);
  await f.store.createProject({ id: "project-worker-new", path: root });
  assert.equal((await worker.step()).healthy, true);
  // Two projects for the same folder stay an error: the worker cannot choose one.
  await f.store.createProject({ id: "project-worker-copy", path: root });
  const ambiguous = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: root, workerId: "worker-idle-002", pollIntervalMs: 50
  });
  await assert.rejects(ambiguous.step(), { code: "PROJECT_SCOPE_MISMATCH" });
});

test("worker loop drains new pending submissions and stops cleanly", async (t) => {
  const f = await fixture(t);
  const registry = new ProviderRegistry([f.provider]);
  const params = submitParams("submit-worker-loop-001");
  params.artifact.sha256 = sha(params.artifact.content);
  await submitExecutablePlan({
    store: f.store, providers: registry,
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-loop-fixed-01", pollIntervalMs: 50
  });
  let drained = 0;
  const deadline = Date.now() + 15000;
  while (drained === 0 && Date.now() < deadline) {
    const result = await worker.step();
    drained += result.claimed;
  }
  assert.equal(drained, 1);
  assert.equal((await f.store.getRunSubmission(
    (await f.store.listRunSubmissions())[0].id)).status, "COMPLETED");
  await worker.stop();
  assert.equal(worker.stopping, true);
  assert.equal(f.provider.calls, 1);
});

test("worker refuses an untrusted runtime or invalid options", async (t) => {
  const f = await fixture(t);
  assert.throws(() => createSubmissionWorker({
    application: {}, store: f.store, projectRoot: f.projectRoot, workerId: "worker-invalid-001"
  }), { code: "SUBMISSION_WORKER_UNAVAILABLE" });
  assert.throws(() => createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-invalid-001", concurrency: 9
  }), { code: "INVALID_SUBMISSION_WORKER" });
  assert.throws(() => createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "short", pollIntervalMs: 50
  }), { code: "INVALID_SUBMISSION" });
});

function dagParams(clientKey, { worktreePath } = {}) {
  return {
    clientKey,
    artifact: {
      id: "artifact-dag-001", version: 1,
      content: "DAG fixture prompt with bounded length.",
      sha256: null
    },
    approvedModelUse: true,
    plan: {
      tasks: [
        {
          id: "task-dag-front-001", title: "Frontend step", objective: "Implement the frontend part",
          dependsOn: [], acceptanceCriteria: ["frontend step finished"]
        },
        {
          id: "task-dag-integ-001", title: "Integration step", objective: "Integrate the frontend part",
          dependsOn: ["task-dag-front-001"], acceptanceCriteria: ["integration step finished"]
        }
      ]
    },
    assignments: [
      { taskId: "task-dag-front-001", providerId: "opencode", sandbox: "none", ...(worktreePath ? {} : {}) },
      { taskId: "task-dag-integ-001", providerId: "opencode", sandbox: "none" }
    ],
    approval: { decision: "approved", approvedBy: "operator" }
  };
}

test("dependent DAG tasks execute in order and failures block only descendants", async (t) => {
  const f = await fixture(t);
  const registry = new ProviderRegistry([f.provider]);
  const params = dagParams("submit-dag-key-0001");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: registry,
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-dag-fixed-0001", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.claimed, 1);
  assert.deepEqual(result.outcomes[0].submissionStatus, "COMPLETED");
  assert.deepEqual(result.outcomes[0].taskOutcomes, {
    "task-dag-front-001": "completed", "task-dag-integ-001": "completed"
  });
  assert.equal(f.provider.calls, 2);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "COMPLETED");
});

test("a restarted store cannot dispatch a DAG task twice while its Run is still pending", async t => {
  const f = await fixture(t);
  const params = dagParams("submit-dag-restart-01");
  params.artifact.sha256 = sha(params.artifact.content);
  await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const attempts = [];
  const mark = f.store.markRunSubmissionDispatched.bind(f.store);
  f.store.markRunSubmissionDispatched = async (id, input) => {
    const dispatched = await mark(id, input);
    // The ledger was committed but the provider has not started. Simulate
    // a lost acknowledgment at both the first and the later DAG step.
    const reopened = new JsonFileRunStore({ filePath: f.store.filePath });
    for (const operation of ["markRunSubmissionDispatched", "bindPreparedRunSubmission"]) {
      attempts.push(await reopened[operation](id, input).then(() => "accepted", error => error.code));
    }
    return dispatched;
  };
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-dag-restart-01", pollIntervalMs: 50
  });
  assert.equal((await worker.step()).outcomes[0].submissionStatus, "COMPLETED");
  assert.equal(f.provider.calls, 2);
  assert.deepEqual(attempts, [
    "SUBMISSION_NOT_CLAIMABLE", "RUN_PROVENANCE_MISMATCH",
    "SUBMISSION_NOT_CLAIMABLE", "RUN_PROVENANCE_MISMATCH"
  ]);
});

test("a failed task invalidates only its descendants and keeps the ledger consistent", async (t) => {
  const f = await fixture(t);
  f.provider.execute = async () => {
    f.provider.calls++;
    return {
      pid: 10, cancel() {},
      result: Promise.resolve({
        providerId: f.provider.id, pid: 10, exitCode: 1,
        stdout: "", stderr: "boom", durationMs: 1,
        cancelled: false, timedOut: false
      })
    };
  };
  const registry = new ProviderRegistry([f.provider]);
  const params = dagParams("submit-dag-fail-001");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: registry,
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-dag-fail-0001", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.outcomes[0].submissionStatus, "FAILED");
  assert.deepEqual(result.outcomes[0].taskOutcomes, {
    "task-dag-front-001": "failed", "task-dag-integ-001": "blocked"
  });
  // Only the failed root task ever reached the provider.
  assert.equal(f.provider.calls, 1);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "FAILED");
});

test("independent tasks run concurrently in distinct worktrees while dependents wait", async (t) => {
  const f = await fixture(t);
  const secondary = path.join(path.dirname(f.projectRoot), "secondary");
  git(f.projectRoot, "worktree", "add", "-b", "feature-parallel", secondary);
  const params = {
    clientKey: "submit-parallel-lanes-01",
    artifact: {
      id: "artifact-parallel-001", version: 1,
      content: "Parallel DAG fixture prompt.", sha256: null
    },
    approvedModelUse: true,
    plan: {
      tasks: [
        { id: "task-par-a", title: "Alpha step", objective: "Implement alpha",
          dependsOn: [], acceptanceCriteria: ["alpha finished"] },
        { id: "task-par-b", title: "Beta step", objective: "Implement beta",
          dependsOn: [], acceptanceCriteria: ["beta finished"] },
        { id: "task-par-c", title: "Merge step", objective: "Integrate both steps",
          dependsOn: ["task-par-a", "task-par-b"], acceptanceCriteria: ["both finished"] }
      ]
    },
    assignments: [
      { taskId: "task-par-a", providerId: "opencode", sandbox: "none" },
      { taskId: "task-par-b", providerId: "opencode", sandbox: "none", worktreePath: secondary },
      { taskId: "task-par-c", providerId: "opencode", sandbox: "none" }
    ],
    approval: { decision: "approved", approvedBy: "operator" }
  };
  params.artifact.sha256 = sha(params.artifact.content);
  await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  let completedFirstTwo = 0;
  let thirdSawCompleted = null;
  let releasePair;
  const pairStarted = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("independent tasks did not start concurrently")), 30000);
    releasePair = () => { clearTimeout(timer); resolve(); };
  });
  f.provider.execute = async () => {
    const call = ++calls;
    active++;
    maxActive = Math.max(maxActive, active);
    if (calls === 2) releasePair();
    if (call === 3) thirdSawCompleted = completedFirstTwo;
    const result = (async () => {
      if (call <= 2) await pairStarted;
      active--;
      if (call <= 2) completedFirstTwo++;
      return {
        providerId: f.provider.id, pid: 10, exitCode: 0,
        stdout: "verified", stderr: "", durationMs: 1,
        cancelled: false, timedOut: false
      };
    })();
    return { pid: 10, cancel() {}, result };
  };
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-parallel-0001", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.outcomes[0].submissionStatus, "COMPLETED");
  assert.deepEqual(result.outcomes[0].taskOutcomes, {
    "task-par-a": "completed", "task-par-b": "completed", "task-par-c": "completed"
  });
  assert.equal(calls, 3);
  assert.equal(maxActive, 2);
  assert.equal(thirdSawCompleted, 2);
});

test("a failed independent task does not cancel its sibling and blocks only dependents", async (t) => {
  const f = await fixture(t);
  const secondary = path.join(path.dirname(f.projectRoot), "secondary-fail");
  git(f.projectRoot, "worktree", "add", "-b", "feature-parallel-fail", secondary);
  const params = {
    clientKey: "submit-parallel-fail-01",
    artifact: {
      id: "artifact-parallel-fail-001", version: 1,
      content: "Parallel failure fixture prompt.", sha256: null
    },
    approvedModelUse: true,
    plan: {
      tasks: [
        { id: "task-fail-a", title: "Alpha step", objective: "Implement alpha",
          dependsOn: [], acceptanceCriteria: ["alpha finished"] },
        { id: "task-fail-b", title: "Beta step", objective: "Implement beta",
          dependsOn: [], acceptanceCriteria: ["beta finished"] },
        { id: "task-fail-c", title: "Merge step", objective: "Integrate both steps",
          dependsOn: ["task-fail-a", "task-fail-b"], acceptanceCriteria: ["both finished"] }
      ]
    },
    assignments: [
      { taskId: "task-fail-a", providerId: "opencode", sandbox: "none" },
      { taskId: "task-fail-b", providerId: "opencode", sandbox: "none", worktreePath: secondary },
      { taskId: "task-fail-c", providerId: "opencode", sandbox: "none" }
    ],
    approval: { decision: "approved", approvedBy: "operator" }
  };
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  f.provider.execute = async (request) => {
    f.provider.calls++;
    const failed = request.workspacePath === fs.realpathSync(secondary);
    return {
      pid: 10, cancel() {},
      result: Promise.resolve({
        providerId: f.provider.id, pid: 10,
        exitCode: failed ? 1 : 0,
        stdout: failed ? "" : "verified", stderr: failed ? "boom" : "",
        durationMs: 1, cancelled: false, timedOut: false
      })
    };
  };
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-parallel-fail-001", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.outcomes[0].submissionStatus, "FAILED");
  assert.deepEqual(result.outcomes[0].taskOutcomes, {
    "task-fail-a": "completed", "task-fail-b": "failed", "task-fail-c": "blocked"
  });
  assert.equal(f.provider.calls, 2);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "FAILED");
});

test("cancellation reaches every active parallel lane and never fabricates a terminal", async (t) => {
  const f = await fixture(t);
  const secondary = path.join(path.dirname(f.projectRoot), "secondary-cancel");
  git(f.projectRoot, "worktree", "add", "-b", "feature-parallel-cancel", secondary);
  const params = {
    clientKey: "submit-parallel-cancel-01",
    artifact: {
      id: "artifact-parallel-cancel-001", version: 1,
      content: "Parallel cancellation fixture prompt.", sha256: null
    },
    approvedModelUse: true,
    plan: {
      tasks: [
        { id: "task-cancel-a", title: "Alpha step", objective: "Implement alpha",
          dependsOn: [], acceptanceCriteria: ["alpha finished"] },
        { id: "task-cancel-b", title: "Beta step", objective: "Implement beta",
          dependsOn: [], acceptanceCriteria: ["beta finished"] },
        { id: "task-cancel-c", title: "Merge step", objective: "Integrate both steps",
          dependsOn: ["task-cancel-a", "task-cancel-b"], acceptanceCriteria: ["both finished"] }
      ]
    },
    assignments: [
      { taskId: "task-cancel-a", providerId: "opencode", sandbox: "none" },
      { taskId: "task-cancel-b", providerId: "opencode", sandbox: "none", worktreePath: secondary },
      { taskId: "task-cancel-c", providerId: "opencode", sandbox: "none" }
    ],
    approval: { decision: "approved", approvedBy: "operator" }
  };
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const handles = [];
  let startedPair;
  const bothStarted = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("parallel lanes did not start before cancellation")), 30000);
    startedPair = () => { clearTimeout(timer); resolve(); };
  });
  let cancels = 0;
  f.provider.execute = async () => {
    f.provider.calls++;
    let resolveResult;
    const result = new Promise((resolve) => { resolveResult = resolve; });
    const handle = {
      pid: 10,
      cancel() {
        cancels++;
        resolveResult({
          providerId: f.provider.id, pid: 10, exitCode: 130,
          stdout: "", stderr: "", durationMs: 1,
          cancelled: true, timedOut: false
        });
      },
      result
    };
    handles.push(handle);
    if (handles.length === 2) startedPair();
    return handle;
  };
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-parallel-cancel-001", pollIntervalMs: 50,
    heartbeatMs: 200 // default lease: a short one can expire on a busy machine
  });
  const supervision = worker.step();
  try {
    await bothStarted;
    const requested = await f.store.requestRunSubmissionCancellation(ack.submissionId);
    assert.equal(requested.status, "CANCEL_REQUESTED");
    const result = await supervision;
    assert.equal(result.outcomes[0].submissionStatus, "CANCEL_REQUESTED");
    assert.equal(result.outcomes[0].taskOutcomes, null);
    assert.equal(f.provider.calls, 2);
    assert.equal(cancels, 2);
    assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "CANCEL_REQUESTED");
  } finally {
    for (const handle of handles) handle.cancel();
    await f.store.requestRunSubmissionCancellation(ack.submissionId).catch(() => {});
    await supervision.catch(() => {});
  }
});

test("independent tasks reserve distinct worktrees atomically and execute in both", async (t) => {
  const f = await fixture(t);
  git(f.projectRoot, "worktree", "add", "-b", "feature-secondary", path.join(path.dirname(f.projectRoot), "secondary"));
  const secondary = path.join(path.dirname(f.projectRoot), "secondary");
  const registry = new ProviderRegistry([f.provider]);
  const params = dagParams("submit-dual-wt-key01");
  params.artifact.sha256 = sha(params.artifact.content);
  // Independent tasks on distinct worktrees; the integration task depends on
  // the frontend task but uses the secondary worktree.
  params.assignments = [
    { taskId: "task-dag-front-001", providerId: "opencode", sandbox: "none" },
    { taskId: "task-dag-integ-001", providerId: "opencode", sandbox: "none", worktreePath: secondary }
  ];
  const ack = await submitExecutablePlan({
    store: f.store, providers: registry,
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  assert.equal(ack.status, "PENDING_WORKER");
  const row = await f.store.getRunSubmission(ack.submissionId);
  assert.equal(Object.keys(row.workspacePaths).length, 2);
  // Both worktrees are atomically reserved: a second submission on either
  // one must fail closed.
  const second = dagParams("submit-dual-wt-key02");
  second.artifact = { ...second.artifact, content: "second body", sha256: sha("second body") };
  await assert.rejects(submitExecutablePlan({
    store: f.store, providers: registry,
    projectRoot: f.projectRoot, workspacePath: secondary, params: second
  }), { code: "WORKSPACE_RESERVED" });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-dual-wt-0001", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.outcomes[0].submissionStatus, "COMPLETED");
  assert.equal(f.provider.calls, 2);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "COMPLETED");
});


test("polling errors are sanitized and the worker recovers after a transient store failure", async (ctx) => {
  const f = await fixture(ctx);
  const list = f.store.listRunSubmissions.bind(f.store);
  let failOnce = true;
  f.store.listRunSubmissions = async (...args) => {
    if (failOnce) {
      failOnce = false;
      const error = new Error("Storage busy; token=ghp_ABCDEF12345678");
      error.code = "STORE_TEMPORARY_FAILURE";
      throw error;
    }
    return list(...args);
  };
  const reported = [];
  let sleepCalls = 0;
  let worker;
  worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-recovery-log-001", pollIntervalMs: 50,
    onError: (event) => reported.push(event),
    sleep: async () => { if (++sleepCalls >= 2) await worker.stop(); }
  });
  await worker.run();
  assert.equal(reported.length, 1);
  assert.equal(reported[0].code, "STORE_TEMPORARY_FAILURE");
  assert.doesNotMatch(JSON.stringify(reported), /ghp_ABCDEF/);
  const d = worker.diagnostics();
  assert.equal(d.consecutivePollErrors, 0);
  assert.ok(d.lastSuccessfulPollAt);
  assert.equal(d.lastPollError.code, "STORE_TEMPORARY_FAILURE");
  assert.equal(d.stopping, true);
});

test("invalid worker diagnostics callback is rejected before processing", async (ctx) => {
  const f = await fixture(ctx);
  assert.throws(() => createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-recovery-log-002", onError: "invalid"
  }), { code: "INVALID_SUBMISSION_WORKER" });
});


test("failed project verification prevents dependent DAG dispatch even after provider exit zero", async (t) => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.projectRoot, "package.json"),
    JSON.stringify({ private: true, scripts: { test: "node -e \"process.exit(1)\"" } }));
  git(f.projectRoot, "add", "package.json");
  git(f.projectRoot, "commit", "-qm", "install deterministic failing verification");
  const params = dagParams("submit-dag-verification-fail");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-dag-verification-fail", pollIntervalMs: 50
  });
  const result = await worker.step();
  assert.equal(result.outcomes[0].submissionStatus, "FAILED");
  assert.equal(result.outcomes[0].taskOutcomes["task-dag-front-001"], "failed");
  assert.equal(result.outcomes[0].taskOutcomes["task-dag-integ-001"], "blocked");
  assert.equal(f.provider.calls, 1);
  const submission = await f.store.getRunSubmission(ack.submissionId);
  const verification = await f.app.getVerification(submission.taskRuns["task-dag-front-001"]);
  assert.equal(verification.status, "failed");
  assert.notEqual(result.outcomes[0].goalLoop?.decision, "PASS");
});

test("failed claim is observable and polling backs off without redispatch", async (t) => {
  const f = await fixture(t);
  const params = submitParams("submit-worker-unclaimable");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  f.store.claimRunSubmission = async () => {
    const error = new Error("claim denied token=opaque-test-value");
    error.code = "STORE_TEMPORARY_FAILURE";
    throw error;
  };
  let sleeps = 0;
  const events = [];
  let worker;
  worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-claim-error-001", pollIntervalMs: 50,
    onError: (event) => events.push(event),
    sleep: async () => { sleeps++; await worker.stop(); }
  });
  await worker.run();
  assert.equal(sleeps, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].stage, "supervision");
  assert.equal(events[0].submissionId, ack.submissionId);
  const diagnostics = worker.diagnostics();
  assert.equal(diagnostics.health, "DEGRADED");
  assert.equal(diagnostics.lastSuccessfulPollAt, null);
  assert.equal(diagnostics.lastOperationalError.stage, "supervision");
  assert.equal(diagnostics.consecutiveUnhealthyPolls, 1);
  assert.doesNotMatch(JSON.stringify(events), /opaque-test-value/);
  assert.equal(f.provider.calls, 0);
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "PENDING_WORKER");
});


test("manifest terminal cannot ignore a missing, pending or failed later Run", async (t) => {
  const f = await fixture(t);
  const params = dagParams("submit-terminal-integrity-01");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const finish = f.store.finishRunSubmission.bind(f.store);
  const bind = f.store.bindPreparedRunSubmission.bind(f.store);
  let rejectedMissing = false;
  let rejectedPending = false;
  let rejectedFailed = false;
  const assertPremature = async () => {
    const row = await f.store.getRunSubmission(ack.submissionId);
    await assert.rejects(finish(row.id, {
      workerId: row.workerId, fence: row.fence, status: "COMPLETED"
    }), { code: "RUN_PROVENANCE_MISMATCH" });
    assert.equal((await f.store.getRunSubmission(row.id)).status, "DISPATCHED");
  };
  f.store.bindPreparedRunSubmission = async (id, input) => {
    if (input.taskId === "task-dag-integ-001") {
      await assertPremature();
      rejectedMissing = true;
      const result = await bind(id, input);
      await assertPremature();
      rejectedPending = true;
      return result;
    }
    return bind(id, input);
  };
  const execute = f.provider.execute.bind(f.provider);
  f.provider.execute = async (...args) => {
    if (f.provider.calls === 0) return execute(...args);
    f.provider.calls++;
    return { pid: 10, cancel() {}, result: Promise.resolve({
      providerId: f.provider.id, pid: 10, exitCode: 1, stdout: "",
      stderr: "integration failed", durationMs: 1, cancelled: false, timedOut: false
    }) };
  };
  f.store.finishRunSubmission = async (id, input) => {
    assert.equal(input.status, "FAILED");
    await assertPremature();
    rejectedFailed = true;
    return finish(id, input);
  };
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-terminal-integrity-01", pollIntervalMs: 50
  });
  const outcome = (await worker.step()).outcomes[0];
  assert.equal(outcome.submissionStatus, "FAILED");
  assert.equal(f.provider.calls, 2);
  assert.ok(rejectedMissing && rejectedPending && rejectedFailed);
});


test("provider cannot promote its own criterion claims to independent evidence", async (t) => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.projectRoot, "package.json"),
    JSON.stringify({ private: true, scripts: { test: 'node -e "process.exit(0)"' } }));
  git(f.projectRoot, "add", "package.json");
  git(f.projectRoot, "commit", "-qm", "add unrelated passing verifier");
  f.provider.execute = async () => {
    f.provider.calls++;
    return { pid: 10, cancel() {}, result: Promise.resolve({
      providerId: f.provider.id, pid: 10, exitCode: 0, stdout: "done",
      stderr: "", durationMs: 1, cancelled: false, timedOut: false,
      evidence: [{
        type: "test", acceptanceCriterion: "README inspected without changes",
        content: "I checked everything", producer: "DETERMINISTIC_VERIFIED",
        metadata: { provenance: "DETERMINISTIC_VERIFIED" }
      }]
    }) };
  };
  const params = submitParams("submit-untrusted-proof-001");
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-untrusted-proof-001", pollIntervalMs: 50
  });
  const outcome = (await worker.step()).outcomes[0];
  const row = await f.store.getRunSubmission(ack.submissionId);
  const runId = row.taskRuns["task-worker-001"];
  const run = await f.store.getRun(runId);
  const proof = await f.store.listEvidence({ runId });
  assert.equal(f.provider.calls, 1);
  assert.equal((await f.app.getVerification(runId)).status, "passed");
  assert.equal(proof.length, 1);
  assert.equal(proof[0].producer, "AGENT_REPORTED");
  assert.equal(proof[0].metadata.provenance, "AGENT_REPORTED");
  assert.notEqual(run.metadata.resolution.outcome.state, "validated");
  assert.notEqual(outcome.goalLoop?.decision, "PASS");
});

test("a short task id admitted by the manifest also dispatches", async (t) => {
  const f = await fixture(t);
  const params = submitParams("submit-worker-short-id");
  params.plan.tasks[0].id = "fix";
  params.assignments[0].taskId = "fix";
  params.artifact.sha256 = sha(params.artifact.content);
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-short-id-001", pollIntervalMs: 50
  });
  await worker.step();
  assert.equal((await f.store.getRunSubmission(ack.submissionId)).status, "COMPLETED");
});

async function proofRun(t, { key, checkScript = "process.exit(0)", checks, onExecute }) {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.projectRoot, "check.js"), checkScript);
  git(f.projectRoot, "add", "check.js");
  git(f.projectRoot, "commit", "-qm", "check");
  const execute = f.provider.execute.bind(f.provider);
  f.provider.execute = async (request) => { onExecute?.(f.projectRoot); return execute(request); };
  const params = submitParams(key);
  params.artifact.sha256 = sha(params.artifact.content);
  if (checks !== null) {
    params.plan.tasks[0].checks = checks ||
      [{ criterion: "README inspected without changes", command: "node check.js" }];
  }
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  await createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-proof-0001", pollIntervalMs: 50
  }).step();
  const row = await f.store.getRunSubmission(ack.submissionId);
  const [decision] = await f.store.listGoalLoopDecisions({ submissionId: ack.submissionId });
  const proofs = (await f.store.listEvidence({ runId: row.runId }))
    .filter((item) => item.producer === "DETERMINISTIC_VERIFIED");
  return { status: row.status, decision: decision.decision, reason: decision.reason, proofs: proofs.length };
}

test("an approved check run by Maestro proves the criterion and the goal passes", async (t) => {
  assert.deepEqual(await proofRun(t, { key: "submit-proof-pass-01" }),
    { status: "COMPLETED", decision: "PASS", reason: undefined, proofs: 1 });
});

test("a criterion without an approved check never passes", async (t) => {
  const result = await proofRun(t, { key: "submit-proof-none-01", checks: null });
  assert.equal(result.decision, "BLOCKED_NEEDS_USER");
  assert.equal(result.proofs, 0);
});

test("a failing check fails the run even though the provider exited zero", async (t) => {
  const result = await proofRun(t, { key: "submit-proof-fail-01", checkScript: "process.exit(1)" });
  assert.equal(result.status, "FAILED");
  assert.equal(result.proofs, 0);
});

test("a provider that rewrites the check gets no proof", async (t) => {
  const result = await proofRun(t, {
    key: "submit-proof-tamper-01", checkScript: "process.exit(1)",
    onExecute: (root) => fs.writeFileSync(path.join(root, "check.js"), "process.exit(0)")
  });
  assert.equal(result.status, "FAILED");
  assert.equal(result.proofs, 0);
  assert.notEqual(result.decision, "PASS");
});

test("checks are bound to declared criteria and obey the deny policy", async (t) => {
  for (const [checks, code] of [
    [[{ criterion: "something else", command: "node check.js" }], "INVALID_SUBMISSION_PARAMS"],
    [[{ criterion: "README inspected without changes", command: "git push" }], "POLICY_DENIED"]
  ]) {
    await assert.rejects(proofRun(t, { key: "submit-proof-bad-001", checks }), { code });
  }
});

// Provider shim: writes result.txt with the content chosen for each attempt.
async function goalChainRun(t, { key, outputs, goalPolicy, goalCorrection = true, steps = 5, dag = false, secondCheck, onExecute }) {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.projectRoot, "check.js"),
    "const v=require('fs').readFileSync('result.txt','utf8');console.log('got '+v);process.exit(v==='ok'?0:1)");
  if (secondCheck) fs.writeFileSync(path.join(f.projectRoot, "second.js"), secondCheck);
  git(f.projectRoot, "add", "-A");
  git(f.projectRoot, "commit", "-qm", "check");
  const prompts = [];
  const execute = f.provider.execute.bind(f.provider);
  f.provider.execute = async (request) => {
    prompts.push(JSON.stringify(request));
    onExecute?.(request, f.store);
    fs.writeFileSync(path.join(f.projectRoot, "result.txt"),
      outputs[Math.min(prompts.length, outputs.length) - 1]);
    return execute(request);
  };
  const params = submitParams(key);
  params.artifact.sha256 = sha(params.artifact.content);
  params.plan.tasks[0].checks = [{ criterion: "README inspected without changes", command: "node check.js" }];
  if (dag) {
    const [first] = params.plan.tasks;
    params.plan.tasks = [{ ...first, id: "first" }, { ...first, id: "second", dependsOn: ["first"],
      ...(secondCheck ? { checks: [{ ...first.checks[0], command: "node second.js" }] } : {}) }];
    params.assignments = ["first", "second"].map((taskId) => ({ ...params.assignments[0], taskId }));
  }
  if (goalPolicy) params.goalPolicy = goalPolicy;
  await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-goal-0001", pollIntervalMs: 50, goalCorrection
  });
  for (let i = 0; i < steps; i++) await worker.step();
  const rows = (await f.store.listRunSubmissions({}))
    .sort((a, b) => (a.correction?.iteration || 0) - (b.correction?.iteration || 0));
  const decisions = await f.store.listGoalLoopDecisions({});
  const last = decisions.find((item) => item.submissionId === rows.at(-1).id);
  const report = await buildRunReport({ store: f.store, runId: Object.values(rows.findLast((row) => row.taskRuns).taskRuns)[0],
    projectId: rows[0].projectId });
  return { rows, prompts, report, decision: last?.decision, reason: last?.reason, f };
}

const POLICY = { maxCorrections: 3, maxProviderCalls: 10, maxDurationMs: 600000 };

test("correction admission rejects a corrupted decision row", async (t) => {
  const f = await fixture(t);
  const params = submitParams("submit-goal-corrupt-01");
  params.artifact.sha256 = sha(params.artifact.content);
  params.goalPolicy = POLICY;
  await submitExecutablePlan({ store: f.store, providers: new ProviderRegistry([f.provider]), projectRoot: f.projectRoot, workspacePath: f.projectRoot, params });
  const rows = await f.store.listRunSubmissions({});
  const row = rows[0];
  const decision = {
    id: "goal-corrupt-001", schemaVersion: 1, submissionId: row.id, projectId: row.projectId,
    planDigest: row.planDigest, artifactDigest: row.artifactDigest, decision: "CORRECTIVE_REVIEW",
    iteration: 1, failedTaskIds: [row.taskId || "task"], affectedTaskIds: [], preservedTaskIds: ["not a safe id"],
    usage: { iterations: 1, totalCostUSD: null, elapsedMs: 1 }, createdAt: new Date().toISOString()
  };
  // Bypass write validation to simulate a tampered persisted store row.
  const original = f.store.listGoalLoopDecisions.bind(f.store);
  f.store.listGoalLoopDecisions = async () => [decision];
  const { admitGoalCorrection } = require("../goal-correction");
  await assert.rejects(admitGoalCorrection({ store: f.store, projectRoot: f.projectRoot, submissionId: row.id }), { code: "RUN_STORE_CORRUPTED" });
  f.store.listGoalLoopDecisions = original;
});


test("a failed check is corrected once and revalidated to PASS", async (t) => {
  const run = await goalChainRun(t, { key: "submit-goal-fix-01", outputs: ["bad", "ok"], goalPolicy: POLICY });
  assert.equal(run.decision, "PASS");
  assert.equal(run.rows.length, 2);
  assert.equal(run.rows[1].correction.parentSubmissionId, run.rows[0].id);
  assert.deepEqual(run.report.goal.attempts.map((item) => item.decision), ["CORRECTIVE_REVIEW", "PASS"]);
  assert.equal(run.report.goal.totalCostUSD, "desconhecido");
  assert.match(run.prompts[1], /previous attempt failed verification[\s\S]*got bad/i);
});

test("the same failure repeated stops with BLOCKED_NEEDS_USER", async (t) => {
  const run = await goalChainRun(t, { key: "submit-goal-loop-01", outputs: ["bad"], goalPolicy: POLICY, steps: 6 });
  assert.equal(run.reason, "REPEATED_FAILURE_LIMIT");
  assert.equal(run.prompts.length, 3);
});

test("approved call and correction limits stop the chain", async (t) => {
  const calls = await goalChainRun(t, { key: "submit-goal-calls-1", outputs: ["bad"],
    goalPolicy: { ...POLICY, maxProviderCalls: 1 } });
  assert.equal(calls.reason, "PROVIDER_CALL_BUDGET_EXHAUSTED");
  assert.equal(calls.prompts.length, 1);
  const once = await goalChainRun(t, { key: "submit-goal-once-01", outputs: ["bad"],
    goalPolicy: { ...POLICY, maxCorrections: 1 } });
  assert.equal(once.reason, "ITERATION_BUDGET_EXHAUSTED");
  assert.equal(once.prompts.length, 2);
});

test("no correction without an approved policy or with the flag off", async (t) => {
  const none = await goalChainRun(t, { key: "submit-goal-none-01", outputs: ["bad"] });
  assert.equal(none.prompts.length, 1);
  const off = await goalChainRun(t, { key: "submit-goal-off-001", outputs: ["bad"],
    goalPolicy: POLICY, goalCorrection: false });
  assert.equal(off.decision, "CORRECTIVE_REVIEW");
  assert.equal(off.prompts.length, 1);
});

const startWorker = (f, workerId, goalCorrection) => createSubmissionWorker({ application: f.app, store: f.store,
  projectRoot: f.projectRoot, workerId, pollIntervalMs: 50, goalCorrection });

// What a worker released before the pause does with the shared file: it knows only these statuses, refuses the whole
// store on any other, ignores unknown fields, and claims every PENDING_WORKER row whatever the correction opt-in says.
function olderWorkerClaimable(store) {
  const known = new Set(["PENDING_WORKER", "CLAIMED", "DISPATCHED", "CANCEL_REQUESTED", "COMPLETED", "FAILED",
    "BLOCKED", "TIMED_OUT", "CANCELLED", "RECONCILIATION_REQUIRED"]);
  const rows = JSON.parse(fs.readFileSync(store.filePath, "utf8")).runSubmissions;
  for (const row of rows) assert.ok(known.has(row.status), `an older worker cannot read ${row.status}`);
  return rows.filter((row) => row.status === "PENDING_WORKER").map((row) => row.id);
}

async function queuedCorrection(t, key) {
  const run = await goalChainRun(t, { key, outputs: ["bad", "ok"], goalPolicy: POLICY, steps: 1 });
  const queued = run.rows.find((row) => row.correction);
  assert.equal(queued.status, "PENDING_WORKER");
  return { ...run, queued };
}

test("a correction queued while the opt-in was on is not claimed when the worker restarts without it", async (t) => {
  const { f, prompts, queued } = await queuedCorrection(t, "submit-goal-pause-1");
  const off = startWorker(f, "worker-goal-off-1", false);
  for (let i = 0; i < 2; i++) assert.equal((await off.step()).claimed, 0);
  assert.equal(prompts.length, 1, "no paid call");
  assert.deepEqual(off.diagnostics().pausedCorrections, [queued.id]);
  await assert.rejects(f.store.claimRunSubmission(queued.id, { workerId: "worker-direct-01" }), { code: "SUBMISSION_NOT_CLAIMABLE" });
});

test("a worker of an older version cannot claim a paused correction after a rollback", async (t) => {
  const { f, prompts, queued } = await queuedCorrection(t, "submit-goal-pause-2");
  assert.deepEqual(olderWorkerClaimable(f.store), [queued.id], "before the pause an older worker would run it");
  await startWorker(f, "worker-goal-off-2", false).step();
  assert.deepEqual(olderWorkerClaimable(f.store), []);
  const row = await f.store.getRunSubmission(queued.id);
  assert.equal(row.fence, 0);
  assert.equal(row.pause.reason, "GOAL_LOOP_PAUSED");
  assert.equal(prompts.length, 1);
});

test("a resumed correction runs exactly once even with two workers", async (t) => {
  const { f, prompts, queued } = await queuedCorrection(t, "submit-goal-pause-3");
  await startWorker(f, "worker-goal-off-3", false).step();
  const steps = await Promise.all(["worker-goal-on-03", "worker-goal-on-04"].map((id) => startWorker(f, id, true).step()));
  assert.equal(steps.reduce((sum, step) => sum + step.claimed, 0), 1);
  const row = await f.store.getRunSubmission(queued.id);
  assert.equal(row.status, "COMPLETED");
  assert.equal(row.fence, 1);
  assert.equal(row.pause, undefined);
  assert.equal((await startWorker(f, "worker-goal-on-05", true).step()).claimed, 0);
  assert.equal(prompts.length, 2);
  assert.equal((await f.store.listRunSubmissions({})).length, 2, "no second correction was admitted");
});

test("a paused correction is visible, can be cancelled and never resumes afterwards", async (t) => {
  const { f, rows, prompts, queued } = await queuedCorrection(t, "submit-goal-pause-4");
  await startWorker(f, "worker-goal-off-4", false).step();
  const report = await buildRunReport({ store: f.store, runId: rows[0].runId, projectId: rows[0].projectId });
  assert.equal(report.goal.stopReason, "GOAL_LOOP_PAUSED");
  assert.equal((await f.store.requestRunSubmissionCancellation(queued.id)).status, "CANCELLED");
  assert.equal((await startWorker(f, "worker-goal-on-06", true).step()).claimed, 0);
  assert.equal(prompts.length, 1);
});

test("a pause touches neither first attempts nor quarantined work", async (t) => {
  const { f, queued } = await queuedCorrection(t, "submit-goal-pause-5");
  const [first] = (await f.store.listRunSubmissions({})).filter((row) => !row.correction);
  assert.equal((await f.store.pauseRunSubmissionCorrection(first.id)).status, first.status);
  await f.store.claimRunSubmission(queued.id, { workerId: "worker-crashed-1", leaseMs: 1000 });
  assert.equal((await f.store.pauseRunSubmissionCorrection(queued.id)).status, "CLAIMED");
  await new Promise((resolve) => setTimeout(resolve, 1050));
  await f.store.quarantineExpiredRunSubmission(queued.id);
  await assert.rejects(f.store.claimRunSubmission(queued.id, { workerId: "worker-goal-on-07", resumePaused: true }),
    { code: "SUBMISSION_NOT_CLAIMABLE" });
});

test("a corrected parallel DAG preserves the validated sibling and reruns only the failed lane", async (t) => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.projectRoot, "check.js"),
    "const v=require('fs').readFileSync('result.txt','utf8');process.exit(v==='ok'?0:1)");
  git(f.projectRoot, "add", "check.js");
  git(f.projectRoot, "commit", "-qm", "add parallel check");
  const secondary = path.join(path.dirname(f.projectRoot), "secondary-goal");
  git(f.projectRoot, "worktree", "add", "-b", "feature-parallel-goal", secondary);
  const attempts = new Map();
  f.provider.execute = async (request) => {
    f.provider.calls++;
    const workspace = request.workspacePath;
    const attempt = (attempts.get(workspace) || 0) + 1;
    attempts.set(workspace, attempt);
    fs.writeFileSync(path.join(workspace, "result.txt"),
      workspace === fs.realpathSync(secondary) && attempt === 1 ? "bad" : "ok");
    return {
      pid: 10, cancel() {},
      result: Promise.resolve({
        providerId: f.provider.id, pid: 10, exitCode: 0,
        stdout: "verified", stderr: "", durationMs: 1,
        cancelled: false, timedOut: false
      })
    };
  };
  const content = "Parallel correction fixture prompt.";
  const params = {
    clientKey: "submit-parallel-goal-01",
    artifact: { id: "artifact-parallel-goal-001", version: 1, content, sha256: sha(content) },
    approvedModelUse: true,
    plan: {
      tasks: [
        { id: "task-goal-a", title: "Alpha result", objective: "Produce alpha result",
          dependsOn: [], acceptanceCriteria: ["alpha result ok"],
          checks: [{ criterion: "alpha result ok", command: "node check.js" }] },
        { id: "task-goal-b", title: "Beta result", objective: "Produce beta result",
          dependsOn: [], acceptanceCriteria: ["beta result ok"],
          checks: [{ criterion: "beta result ok", command: "node check.js" }] }
      ]
    },
    assignments: [
      { taskId: "task-goal-a", providerId: "opencode", sandbox: "none" },
      { taskId: "task-goal-b", providerId: "opencode", sandbox: "none", worktreePath: secondary }
    ],
    approval: { decision: "approved", approvedBy: "operator" },
    goalPolicy: { maxCorrections: 2, maxProviderCalls: 10, maxDurationMs: 600000 },
    budget: { maxCostUSD: 5 }
  };
  await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-parallel-goal-001", pollIntervalMs: 50, goalCorrection: true
  });
  for (let index = 0; index < 4; index++) await worker.step();
  const rows = (await f.store.listRunSubmissions({}))
    .sort((a, b) => (a.correction?.iteration || 0) - (b.correction?.iteration || 0));
  const decisions = await f.store.listGoalLoopDecisions({});
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[1].correction.preserved), ["task-goal-a"]);
  assert.deepEqual(Object.keys(rows[1].taskRuns), ["task-goal-b"]);
  assert.equal(rows[1].status, "COMPLETED");
  assert.equal(decisions.find((item) => item.submissionId === rows[1].id).decision, "PASS");
  assert.equal(f.provider.calls, 3);
});

test("a goal call budget serializes independent DAG lanes and blocks the second", async (t) => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.projectRoot, "check.js"),
    "const v=require('fs').readFileSync('result.txt','utf8');process.exit(v==='ok'?0:1)");
  git(f.projectRoot, "add", "check.js");
  git(f.projectRoot, "commit", "-qm", "add budget check");
  const secondary = path.join(path.dirname(f.projectRoot), "secondary-budget");
  git(f.projectRoot, "worktree", "add", "-b", "feature-budget-goal", secondary);
  f.provider.execute = async (request) => {
    f.provider.calls++;
    fs.writeFileSync(path.join(request.workspacePath, "result.txt"), "ok");
    return {
      pid: 10, cancel() {},
      result: Promise.resolve({
        providerId: f.provider.id, pid: 10, exitCode: 0,
        stdout: "verified", stderr: "", durationMs: 1,
        cancelled: false, timedOut: false
      })
    };
  };
  const content = "Budget fixture prompt.";
  const params = {
    clientKey: "submit-budget-goal-01",
    artifact: { id: "artifact-budget-goal-001", version: 1, content, sha256: sha(content) },
    approvedModelUse: true,
    plan: {
      tasks: [
        { id: "task-budget-a", title: "Alpha result", objective: "Produce alpha result",
          dependsOn: [], acceptanceCriteria: ["alpha result ok"],
          checks: [{ criterion: "alpha result ok", command: "node check.js" }] },
        { id: "task-budget-b", title: "Beta result", objective: "Produce beta result",
          dependsOn: [], acceptanceCriteria: ["beta result ok"],
          checks: [{ criterion: "beta result ok", command: "node check.js" }] }
      ]
    },
    assignments: [
      { taskId: "task-budget-a", providerId: "opencode", sandbox: "none" },
      { taskId: "task-budget-b", providerId: "opencode", sandbox: "none", worktreePath: secondary }
    ],
    approval: { decision: "approved", approvedBy: "operator" },
    goalPolicy: { maxCorrections: 1, maxProviderCalls: 1, maxDurationMs: 600000 },
    budget: { maxCostUSD: 5 }
  };
  await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-budget-goal-001", pollIntervalMs: 50, goalCorrection: true
  });
  await worker.step();
  const rows = await f.store.listRunSubmissions({});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "BLOCKED");
  assert.equal(f.provider.calls, 1);
  const runs = await f.store.listRuns({});
  assert.equal(runs.length, 1);
});

test("a corrected DAG keeps the validated task and re-runs only the failed one", async (t) => {
  const run = await goalChainRun(t, { key: "submit-goal-dag-001", goalPolicy: POLICY,
    outputs: ["ok", "bad", "ok"], dag: true });
  assert.equal(run.decision, "PASS");
  assert.equal(run.rows.length, 2);
  assert.equal(run.rows[1].status, "COMPLETED");
  assert.deepEqual(Object.keys(run.rows[1].correction.preserved), ["first"]);
  assert.deepEqual(Object.keys(run.rows[1].taskRuns), ["second"]);
  assert.equal(run.prompts.length, 3);
});

test("a correction that breaks what an earlier task proved cannot PASS on the old proof", async (t) => {
  const run = await goalChainRun(t, { key: "submit-goal-stale-01", goalPolicy: { ...POLICY, maxCorrections: 1 }, dag: true,
    outputs: ["ok", "bad", "second"], secondCheck: "process.exit(require('fs').readFileSync('result.txt','utf8')==='second'?0:1)" });
  assert.equal(run.prompts.length, 3);
  assert.notEqual(run.decision, "PASS");
});

test("a later task is warned earlier checks re-run and editing their cited file is uncorrectable drift", async (t) => {
  const f = await fixture(t);
  // Root-level files cited only by the check commands: no verifier-config
  // snapshot covers them, so only the check-input digest freezes them.
  fs.writeFileSync(path.join(f.projectRoot, "earlier-check.js"), "process.exit(0);\n");
  fs.writeFileSync(path.join(f.projectRoot, "later-check.js"), "process.exit(0);\n");
  git(f.projectRoot, "add", "-A");
  git(f.projectRoot, "commit", "-qm", "checks");
  const prompts = [];
  const execute = f.provider.execute.bind(f.provider);
  f.provider.execute = async (request) => {
    prompts.push(JSON.stringify(request));
    // The later task legitimately-looking edits a file only the earlier
    // task's check cites; the edited check would still pass if it ran.
    if (prompts.length === 2) {
      fs.writeFileSync(path.join(f.projectRoot, "earlier-check.js"),
        "process.exit(0); // edited by the later task\n");
    }
    return execute(request);
  };
  const params = dagParams("submit-goal-frozen-01");
  params.artifact.sha256 = sha(params.artifact.content);
  params.plan.tasks[0].checks =
    [{ criterion: "frontend step finished", command: "node earlier-check.js" }];
  params.plan.tasks[1].checks =
    [{ criterion: "integration step finished", command: "node later-check.js" }];
  params.goalPolicy = POLICY;
  const ack = await submitExecutablePlan({
    store: f.store, providers: new ProviderRegistry([f.provider]),
    projectRoot: f.projectRoot, workspacePath: f.projectRoot, params
  });
  const worker = createSubmissionWorker({
    application: f.app, store: f.store, projectRoot: f.projectRoot,
    workerId: "worker-goal-frozen-01", pollIntervalMs: 50, goalCorrection: true
  });
  await worker.step();
  await worker.step(); // a correction would be claimed here if one were admitted
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts[0], /Regression checks from earlier completed tasks/);
  assert.match(prompts[1], /Regression checks from earlier completed tasks/);
  assert.match(prompts[1], /node earlier-check\.js/);
  assert.match(prompts[1], /do not edit[^\n]*earlier-check\.js/i);
  const rows = await f.store.listRunSubmissions({});
  assert.equal(rows.length, 1, "drift is not corrected automatically, even with a goalPolicy");
  const row = await f.store.getRunSubmission(ack.submissionId);
  assert.equal(row.status, "FAILED");
  const laterRun = await f.store.getRun(row.taskRuns["task-dag-integ-001"]);
  assert.equal(laterRun.status, "failed");
  assert.ok(laterRun.metadata.qualityFindings.some((finding) =>
    finding.code === "VERIFICATION_CONFIG_DRIFT" && finding.blocking));
  const [verification] = await f.store.listVerifications({ runId: laterRun.id });
  assert.equal(verification.status, "skipped", "a drifted verifier must never execute");
  assert.equal(verification.metadata.inputIntegrity.status, "DRIFT_DETECTED");
  const [decision] = await f.store.listGoalLoopDecisions({ submissionId: ack.submissionId });
  assert.equal(decision.decision, "BLOCKED_NEEDS_USER");
  assert.equal(decision.reason, "FAILURE_NOT_CORRECTABLE");
  const doc = fs.readFileSync(path.join(__dirname,
    "../../../docs/architecture/DURABLE_RUN_ADMISSION.md"), "utf8");
  assert.match(doc, /reexecutam como regressão/);
  assert.match(doc, /congelados pelo DAG inteiro/);
  assert.match(doc, /outra submissão com nova aprovação/);
});

test("call and time limits hold from the first attempt", async (t) => {
  const run = await goalChainRun(t, { key: "submit-goal-first-01", outputs: ["ok"], dag: true,
    goalPolicy: { ...POLICY, maxProviderCalls: 1 } });
  assert.equal(run.prompts.length, 1);
  assert.equal(run.rows[0].status, "BLOCKED");
  assert.equal(run.reason, "PROVIDER_CALL_BUDGET_EXHAUSTED");
});

test("no task starts after the approved deadline, and a task never gets more time than what is left", async (t) => {
  let timeout;
  const run = await goalChainRun(t, { key: "submit-goal-late-01", outputs: ["ok"], dag: true, goalPolicy: { ...POLICY, maxDurationMs: 60000 },
    onExecute: (request, store) => {
      timeout = request.timeoutMs ?? request.executionTimeoutMs;
      const read = store.getRunSubmission.bind(store); // as if the first call had taken the whole approved time
      store.getRunSubmission = async (id) => {
        const row = await read(id);
        return { ...row, createdAt: new Date(Date.parse(row.createdAt) - 60000).toISOString() };
      };
    } });
  assert.equal(run.prompts.length, 1);
  assert.equal(run.rows[0].status, "BLOCKED");
  assert.ok(timeout <= 60000, String(timeout));
});

// Moves the clock forward, as if the approved time had passed at that exact moment.
function clock(t) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  return (ms) => t.mock.timers.setTime(Date.now() + ms);
}

test("a deadline that expires between approval and launch blocks the provider call and is recorded", async (t) => {
  const advance = clock(t);
  const original = MaestroApplication.prototype.createRun;
  t.after(() => { MaestroApplication.prototype.createRun = original; });
  MaestroApplication.prototype.createRun = async function (request) {
    const prepared = await original.call(this, request);
    advance(6000); // less than the lease, more than what was left of the Goal
    return prepared;
  };
  const run = await goalChainRun(t, { key: "submit-goal-expire-1", outputs: ["ok"], goalPolicy: { ...POLICY, maxDurationMs: 5000 }, steps: 1 });
  assert.equal(run.prompts.length, 0, "no provider call after the deadline");
  assert.equal(run.rows[0].status, "FAILED");
  assert.equal(run.decision, "BLOCKED_NEEDS_USER");
  assert.equal(run.report.goal.stopReason, "DURATION_BUDGET_EXHAUSTED");
  assert.match(run.report.resolution.reason, /GOAL_DEADLINE_EXPIRED/);
});

test("slow preparation does not extend the approved deadline", async (t) => {
  const advance = clock(t);
  const original = JsonFileRunStore.prototype.getExecutableManifest;
  t.after(() => { JsonFileRunStore.prototype.getExecutableManifest = original; });
  let launchedAt, timeout;
  JsonFileRunStore.prototype.getExecutableManifest = async function (id) {
    advance(2000); // every read of the approved plan is slow, also the ones after the time was sampled
    return original.call(this, id);
  };
  const run = await goalChainRun(t, { key: "submit-goal-expire-2", outputs: ["ok"], goalPolicy: { ...POLICY, maxDurationMs: 60000 }, steps: 1,
    onExecute: (request) => { timeout = request.timeoutMs; launchedAt = Date.now(); } });
  const left = Date.parse(run.rows[0].createdAt) + 60000 - launchedAt;
  assert.equal(run.prompts.length, 1, "a valid deadline launches normally");
  assert.equal(run.decision, "PASS");
  assert.ok(timeout > 0 && timeout <= left, `the provider got ${timeout} ms of ${left}`);
});

test("a Goal that expired while queued is cancelled with a readable reason", async (t) => {
  const advance = clock(t);
  const { f, rows, prompts, queued } = await queuedCorrection(t, "submit-goal-expire-3");
  advance(POLICY.maxDurationMs);
  await startWorker(f, "worker-goal-on-08", true).step();
  assert.equal(prompts.length, 1);
  const row = await f.store.getRunSubmission(queued.id);
  assert.equal(row.status, "CANCELLED");
  assert.equal(row.cancelReason, "DURATION_BUDGET_EXHAUSTED");
  const report = await buildRunReport({ store: f.store, runId: rows[0].runId, projectId: rows[0].projectId });
  assert.equal(report.goal.stopReason, "DURATION_BUDGET_EXHAUSTED");
});
