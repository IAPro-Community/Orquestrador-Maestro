"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {buildRunReport}=require("../run-report");
test("report separates completed provider from acceptance and isolates project",async()=>{
  const store={
    getRun:async()=>({id:"run-1",taskId:"task-1",status:"completed",metadata:{resolution:{outcome:{state:"needs-review"}},evidencePolicyVersion:1,semanticTask:{acceptanceCriteria:["works"]},modelLock:{requested:"claude-haiku-5-5",observed:["claude-haiku-5-5"],verified:true,code:null},routeOutcome:{selectedProvider:"claude",selectedModel:"claude-haiku-5-5",observedProvider:"claude",observedModel:"claude-haiku-5-5",matched:true,outcome:"completed",policyId:"evidence-based-model-routing-v1",policyFingerprint:"f".repeat(64)},cognitiveTelemetry:{contextPerformance:{contextEstimatedTokens:300,selectedItems:2,discoveredItems:4,deduplicatedItems:1,contextDigest:"digest",providerTokens:{complete:true},tokenEfficiency:0.6,contextLedgerEntries:2,contextLedgerBytes:128,contextLedgerDeduplicated:1,briefUsedChars:40,budgetOverrun:false}}}}),
    getTask:async()=>({id:"task-1",projectId:"project-1"}),
    listVerifications:async()=>[{id:"v1",runId:"run-1",status:"passed",checks:[{name:"test",exitCode:0,stdout:"secret-output",command:"private-command"}]}],
    listEvidence:async()=>[{taskId:"task-1",runId:"run-1",verificationId:"v1",producer:"AGENT_REPORTED",content:"secret-evidence"}],
    listRunSubmissions:async()=>[{id:"s1",runId:"run-1",status:"RECONCILIATION_REQUIRED"}]
  };
  const report=await buildRunReport({store,runId:"run-1",projectId:"project-1"});
  assert.equal(report.assessment,"REVIEW_REQUIRED");
  assert.equal(report.evidence.reported,1);
  assert.ok(report.blockers.some(row=>row.code==="CRITERION_PROOF_MISSING"));
  assert.ok(report.blockers.some(row=>row.code==="LEASE_RECONCILIATION_REQUIRED"));
  assert.doesNotMatch(JSON.stringify(report),/secret-output|private-command|secret-evidence/);
  assert.equal(report.model.verified, true);
  assert.equal(report.routing.matched, true);
  assert.equal(report.context.tokenEfficiency, 0.6);
  assert.equal(report.context.providerTokensComplete, true);
  assert.equal(report.context.contextLedgerEntries, 2);
  assert.equal(report.context.contextLedgerBytes, 128);
  assert.equal(report.context.contextLedgerDeduplicated, 1);
  assert.equal(report.context.budgetOverrun, false);
  assert.equal(await buildRunReport({store,runId:"run-1",projectId:"project-2"}),null);
});

test("report uses the latest decided attempt and exposes ledger bytes", async () => {
  const store = {
    getRun: async () => ({ id: "run-2", taskId: "task-2", status: "completed", metadata: {} }),
    getTask: async () => ({ id: "task-2", projectId: "project-1" }),
    listVerifications: async () => [],
    listEvidence: async () => [],
    listRunSubmissions: async () => [
      { id: "s1", runId: "run-2", status: "COMPLETED", correction: { iteration: 1 } },
      { id: "s2", status: "COMPLETED", correction: { iteration: 2, rootSubmissionId: "s1" } }
    ],
    listGoalLoopDecisions: async () => [{ submissionId: "s2", decision: "accepted", reason: "done", usage: { totalCostUSD: 0.42 } }]
  };
  const report = await buildRunReport({ store, runId: "run-2", projectId: "project-1" });
  assert.equal(report.goal.verdict, "accepted");
  assert.equal(report.goal.stopReason, "done");
  assert.equal(report.goal.totalCostUSD, 0.42);
});


test("report does not let duplicated Goal decisions masquerade as one attempt", async () => {
  const store = {
    getRun: async () => ({ id: "run-3", taskId: "task-3", status: "completed", metadata: {} }),
    getTask: async () => ({ id: "task-3", projectId: "project-1" }),
    listVerifications: async () => [],
    listEvidence: async () => [],
    listRunSubmissions: async () => [
      { id: "s1", runId: "run-3", status: "COMPLETED", correction: { iteration: 1 } },
      { id: "s2", status: "COMPLETED", correction: { iteration: 2, rootSubmissionId: "s1" } }
    ],
    listGoalLoopDecisions: async () => [
      { submissionId: "s2", decision: "accepted", usage: { totalCostUSD: 0.42 } },
      { submissionId: "s2", decision: "BLOCKED_NEEDS_USER", usage: { totalCostUSD: 9 } }
    ]
  };
  const report = await buildRunReport({ store, runId: "run-3", projectId: "project-1" });
  assert.equal(report.goal.verdict, "AMBIGUOUS_GOAL_DECISION");
  assert.equal(report.goal.totalCostUSD, "desconhecido");
});


test("run report exposes an advisory resume plan without leaking checkpoint secrets", async () => {
  const store = {
    getRun: async () => ({
      id: "run-4", taskId: "task-4", status: "failed",
      metadata: {
        providerCheckpoint: {
          kind: "provider-checkpoint", checkpointId: "cp-4", providerId: "claude",
          failure: { reason: "timeout Bearer secret-token-123" },
          filesChanged: ["src/a.js", "x".repeat(2000)]
        }
      }
    }),
    getTask: async () => ({ id: "task-4", projectId: "project-1" }),
    listVerifications: async () => [],
    listEvidence: async () => [],
    listRunSubmissions: async () => []
  };
  const report = await buildRunReport({ store, runId: "run-4", projectId: "project-1" });
  assert.equal(report.resume.resumable, true);
  assert.equal(report.resume.checkpointId, "cp-4");
  assert.ok(report.resume.filesChanged.length === 2);
  assert.ok(report.resume.filesChanged[1].length <= 512);
  assert.doesNotMatch(JSON.stringify(report), /secret-token-123/u);
});


test("run report reads a persisted provider checkpoint artifact", async () => {
  const store = {
    getRun: async () => ({ id: "run-5", taskId: "task-5", status: "failed", metadata: {} }),
    getTask: async () => ({ id: "task-5", projectId: "project-1" }),
    listVerifications: async () => [],
    listEvidence: async () => [],
    listRunSubmissions: async () => [],
    listArtifacts: async ({ runId }) => runId === "run-5" ? [{
      id: "artifact-cp", runId: "run-5", type: "CHECKPOINT",
      metadata: { kind: "provider-checkpoint", checkpointId: "cp-5", providerId: "claude", failure: { reason: "timeout" }, filesChanged: ["src/a.js"] }
    }] : []
  };
  const report = await buildRunReport({ store, runId: "run-5", projectId: "project-1" });
  assert.equal(report.resume.checkpointId, "cp-5");
  assert.equal(report.resume.resumable, true);
});

test("run report projects every task of a manifest-bound DAG without leaking raw output", async () => {
  const { normalizeExecutableManifest } = require("../executable-manifest");
  const crypto = require("node:crypto");
  const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
  const manifest = normalizeExecutableManifest({
    schemaVersion: 1,
    projectId: "project-dag", planDigest: digest("plan"), artifactDigest: digest("artifact"),
    maxCostUSD: 1,
    tasks: [
      { taskId: "task-a", dependsOn: [], providerId: "opencode", modelId: "default",
        workspaceFingerprint: digest("ws-a"), headCommit: "a".repeat(40), branch: "v1",
        promptDigest: digest("p-a"), acceptanceDigest: digest("a-a"), sandbox: "none",
        maxAttempts: 1, maxDurationMs: 60000, maxCostUSD: 0 },
      { taskId: "task-b", dependsOn: ["task-a"], providerId: "opencode", modelId: "default",
        workspaceFingerprint: digest("ws-a"), headCommit: "a".repeat(40), branch: "v1",
        promptDigest: digest("p-b"), acceptanceDigest: digest("a-b"), sandbox: "none",
        maxAttempts: 1, maxDurationMs: 60000, maxCostUSD: 0 },
      { taskId: "task-c", dependsOn: [], providerId: "opencode", modelId: "default",
        workspaceFingerprint: digest("ws-c"), headCommit: "a".repeat(40), branch: "v1",
        promptDigest: digest("p-c"), acceptanceDigest: digest("a-c"), sandbox: "none",
        maxAttempts: 1, maxDurationMs: 60000, maxCostUSD: 0 },
      { taskId: "task-d", dependsOn: [], providerId: "opencode", modelId: "default",
        workspaceFingerprint: digest("ws-d"), headCommit: "a".repeat(40), branch: "v1",
        promptDigest: digest("p-d"), acceptanceDigest: digest("a-d"), sandbox: "none",
        maxAttempts: 1, maxDurationMs: 60000, maxCostUSD: 0 }
    ]
  });
  const runs = {
    "run-a": { id: "run-a", taskId: "task-stored-a", status: "completed",
      metadata: { evidencePolicyVersion: 1, resolution: { outcome: { state: "validated" } },
        semanticTask: { acceptanceCriteria: ["works"] } } },
    "run-b": { id: "run-b", taskId: "task-stored-b", status: "failed",
      metadata: { evidencePolicyVersion: 1, resolution: { outcome: { state: "failed" } },
        semanticTask: { acceptanceCriteria: ["works too"] } } },
    "run-c": { id: "run-c", taskId: "task-stored-c", status: "completed",
      metadata: { evidencePolicyVersion: 1, resolution: { outcome: { state: "validated" } },
        semanticTask: { acceptanceCriteria: ["also works"] } } },
    "run-d": { id: "run-d", taskId: "task-stored-d", status: "completed",
      metadata: { evidencePolicyVersion: 1, resolution: { outcome: { state: "needs-review" } },
        semanticTask: { acceptanceCriteria: ["still works"] } } }
  };
  const verifications = {
    "run-a": [{ id: "ver-a", runId: "run-a", status: "passed",
      metadata: { inputIntegrity: { status: "BOUNDED_INPUTS_MATCH" } },
      checks: [{ name: "check-a", exitCode: 0, command: "secret-command-a", stdout: "secret-output-a" }] }],
    "run-b": [{ id: "ver-b", runId: "run-b", status: "failed",
      metadata: { inputIntegrity: { status: "BOUNDED_INPUTS_MATCH" } },
      checks: [{ name: "check-b", exitCode: 1, command: "secret-command-b", stdout: "secret-output-b" }] }],
    "run-c": [{ id: "ver-c", runId: "run-c", status: "passed",
      metadata: { inputIntegrity: { status: "BOUNDED_INPUTS_MATCH" } },
      checks: [{ name: "check-c", exitCode: 0 }] }],
    "run-d": [{ id: "ver-d", runId: "run-d", status: "failed",
      metadata: { inputIntegrity: { status: "BOUNDED_INPUTS_MATCH" } },
      checks: [{ name: "check-d", exitCode: 1 }] }]
  };
  const evidence = {
    "run-a": [{ id: "ev-a", runId: "run-a", taskId: "task-stored-a", verificationId: "ver-a",
      producer: "DETERMINISTIC_VERIFIED", metadata: { provenance: "DETERMINISTIC_VERIFIED" },
      content: "secret-evidence-a" }],
    "run-b": [],
    "run-c": [{ id: "ev-c", runId: "run-c", taskId: "task-stored-c", verificationId: "ver-c",
      producer: "DETERMINISTIC_VERIFIED", metadata: { provenance: "DETERMINISTIC_VERIFIED" } }],
    "run-d": []
  };
  const submissions = [{
    id: "submission-dag-001", projectId: "project-dag", manifestId: manifest.id,
    runId: "run-a", taskRuns: { "task-a": "run-a", "task-b": "run-b", "task-c": "run-c", "task-d": "run-d" },
    status: "FAILED", taskCount: 4, providers: ["opencode", "opencode", "opencode", "opencode"],
    correction: { iteration: 2, rootSubmissionId: "submission-dag-root",
      preserved: { "task-a": { runId: "run-preserved-a", submissionId: "submission-dag-001" } } }
  }];
  const store = {
    getRun: async (id) => runs[id] || null,
    getTask: async () => ({ id: "task-stored-a", projectId: "project-dag" }),
    getExecutableManifest: async (id) => id === manifest.id ? manifest : null,
    listVerifications: async ({ runId }) => verifications[runId] || [],
    listEvidence: async ({ runId }) => evidence[runId] || [],
    listRunSubmissions: async () => submissions,
    listGoalLoopDecisions: async () => []
  };
  const report = await buildRunReport({ store, runId: "run-a", projectId: "project-dag" });
  assert.equal(report.dag.taskCount, 4);
  assert.deepEqual(report.dag.counts, {
    completed: 2, failed: 1, blocked: 0, timed_out: 0, cancelled: 0,
    pending: 0, missing: 1, not_dispatched: 0
  });
  const taskA = report.dag.tasks.find((item) => item.taskId === "task-a");
  const taskB = report.dag.tasks.find((item) => item.taskId === "task-b");
  const taskC = report.dag.tasks.find((item) => item.taskId === "task-c");
  const taskD = report.dag.tasks.find((item) => item.taskId === "task-d");
  assert.equal(taskA.preserved, true);
  assert.equal(taskA.runId, "run-preserved-a");
  assert.equal(taskA.status, "missing", "a preserved Run absent from the store is reported, never guessed");
  assert.equal(taskB.status, "failed");
  assert.equal(taskB.verification.status, "failed");
  assert.equal(taskB.verification.checks, 1);
  assert.equal(taskB.deterministicProofs, 0);
  assert.equal(taskC.status, "completed");
  assert.equal(taskC.verification.status, "passed");
  assert.equal(taskC.deterministicProofs, 1);
  assert.equal(taskD.status, "completed");
  assert.equal(taskD.requiresCriterionProofs, true);
  assert.equal(taskD.deterministicProofs, 0);
  assert.equal(taskD.resolutionState, "needs-review");
  assert.equal(taskD.verification.status, "failed");
  assert.ok(report.blockers.some((entry) => entry.code === "DAG_TASK_NOT_COMPLETED"));
  assert.ok(report.blockers.some((entry) => entry.code === "DAG_VERIFICATION_INCOMPLETE"));
  assert.ok(report.blockers.some((entry) => entry.code === "DAG_ACCEPTANCE_NOT_VALIDATED"));
  assert.ok(report.blockers.some((entry) => entry.code === "DAG_CRITERION_PROOF_MISSING"));
  assert.doesNotMatch(JSON.stringify(report), /secret-command|secret-output|secret-evidence/u);
  // A single-task or legacy submission keeps the previous report shape.
  const singleManifest = normalizeExecutableManifest({
    schemaVersion: 1,
    projectId: "project-dag", planDigest: digest("plan-single"), artifactDigest: digest("artifact"),
    maxCostUSD: 1,
    tasks: [
      { taskId: "task-only", dependsOn: [], providerId: "opencode", modelId: "default",
        workspaceFingerprint: digest("ws-a"), headCommit: "a".repeat(40), branch: "v1",
        promptDigest: digest("p-only"), acceptanceDigest: digest("a-only"), sandbox: "none",
        maxAttempts: 1, maxDurationMs: 60000, maxCostUSD: 0 }
    ]
  });
  const single = {
    id: "submission-single-001", projectId: "project-dag", manifestId: singleManifest.id,
    runId: "run-a", status: "COMPLETED", taskCount: 1, providers: ["opencode"]
  };
  const singleReport = await buildRunReport({
    store: {
      ...store,
      getExecutableManifest: async (id) => id === singleManifest.id ? singleManifest : null,
      listRunSubmissions: async () => [single],
      getRun: async () => ({ id: "run-a", taskId: "task-stored-a", status: "completed",
        metadata: { resolution: { outcome: { state: "validated" } } } })
    },
    runId: "run-a", projectId: "project-dag"
  });
  assert.equal("dag" in singleReport, false, "legacy single-task report shape stays unchanged");

  const ambiguous = await buildRunReport({
    store: {
      ...store,
      listRunSubmissions: async () => [
        { id: "submission-dup-001", projectId: "project-dag", manifestId: manifest.id,
          runId: "run-a", taskRuns: { "task-a": "run-a" }, status: "COMPLETED", taskCount: 1, providers: ["opencode"] },
        { id: "submission-dup-002", projectId: "project-dag", manifestId: manifest.id,
          runId: null, taskRuns: { "task-b": "run-a" }, status: "COMPLETED", taskCount: 1, providers: ["opencode"] }
      ]
    },
    runId: "run-a", projectId: "project-dag"
  });
  assert.equal("dag" in ambiguous, false, "ambiguous ownership must not pick a DAG projection");
  assert.ok(ambiguous.blockers.some((entry) => entry.code === "AMBIGUOUS_SUBMISSION"));
});

test("run report tolerates malformed store collections and verification checks", async () => {
  const store = {
    getRun: async () => ({ id: "run-malformed", taskId: "task-1", status: "completed", metadata: {} }),
    getTask: async () => ({ id: "task-1", projectId: "project-1" }),
    listVerifications: async () => [{ id: "v1", runId: "run-malformed", status: "passed", checks: { bad: true } }],
    listEvidence: async () => ({ bad: true }),
    listRunSubmissions: async () => [
      null,
      { id: "s1", runId: "run-malformed", status: "COMPLETED", taskRuns: ["run-malformed"] }
    ],
    listGoalLoopDecisions: async () => ({ bad: true }),
    listArtifacts: async () => ({ bad: true })
  };
  const report = await buildRunReport({ store, runId: "run-malformed", projectId: "project-1" });
  assert.equal(report.verification.id, "v1");
  assert.deepEqual(report.verification.checks, []);
  assert.equal(report.evidence.reported, 0);
  assert.equal(report.submissions.length, 1);
});
