"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { LaneExecutor } = require("../lane-executor");

function task(id, dependsOn = []) {
  return {
    id,
    description: id,
    provider: "codex",
    model: "default",
    skills: [],
    dependsOn,
    semanticMetadata: { id, scopeClassification: "IN_SCOPE" }
  };
}

test("LaneExecutor does not mark a task completed when executeRun resolves with a failed run", async () => {
  const events = [];
  const app = {
    async getMission() { return { projectId: "project-1" }; },
    async executeRun() {
      return { run: { status: "failed", metadata: {} }, review: { status: "disabled" }, governanceBlocking: [] };
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 1 });
  executor.on("task.completed", (value) => events.push(["completed", value.id]));
  executor.on("task.failed", (value) => events.push(["failed", value.id, value.error]));

  const result = await executor.execute([task("task-1")], "mission-1");

  assert.equal(result["task-1"].status, "failed");
  assert.match(result["task-1"].error, /run finished with status: failed/u);
  assert.deepEqual(events.map((entry) => entry[0]), ["failed"]);
});

test("LaneExecutor blocks dependents when a resolved run is blocked or failed", async () => {
  const calls = [];
  const app = {
    async getMission() { return { projectId: "project-1" }; },
    async executeRun(request) {
      calls.push(request.semanticTaskId);
      return {
        run: {
          status: request.semanticTaskId === "task-1" ? "blocked" : "completed",
          metadata: request.semanticTaskId === "task-1" ? { preflightBlock: "human-approval-required" } : {}
        },
        governanceBlocking: []
      };
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 2 });
  const result = await executor.execute([task("task-1"), task("task-2", ["task-1"])], "mission-1");

  assert.deepEqual(calls, ["task-1"]);
  assert.equal(result["task-1"].status, "failed");
  assert.equal(result["task-1"].error, "human-approval-required");
  assert.equal(result["task-2"].status, "failed");
  assert.match(result["task-2"].error, /blocked by failed dependency: task-1/u);
});

test("LaneExecutor marks a task completed only for a completed run", async () => {
  const app = {
    async getMission() { return { projectId: "project-1" }; },
    async executeRun() { return { run: { status: "completed", metadata: {} } }; }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 1 });
  const result = await executor.execute([task("task-1")], "mission-1");
  assert.equal(result["task-1"].status, "completed");
});


test("LaneExecutor rejects completed runs whose canonical outcome is not validated", async () => {
  const app = {
    async getMission() { return { projectId: "project-1" }; },
    async executeRun() {
      return {
        run: {
          status: "completed",
          metadata: { resolution: { outcome: { state: "needs_attention" } } }
        }
      };
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 1 });
  const result = await executor.execute([task("task-1")], "mission-1");
  assert.equal(result["task-1"].status, "failed");
  assert.equal(result["task-1"].error, "resolution outcome: needs_attention");
});


test("LaneExecutor preserves policy failures instead of relabeling them as provider failures", async () => {
  const app = {
    async getMission() { return { projectId: "project-1" }; },
    async executeRun() {
      const error = new Error("MISSION_SCOPE_MISMATCH: wrong project");
      error.code = "MISSION_SCOPE_MISMATCH";
      throw error;
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 1 });
  const result = await executor.execute([task("task-1")], "mission-1");
  assert.equal(result["task-1"].status, "failed");
  assert.equal(result["task-1"].failureClass, "policy-block");
});

test("LaneExecutor forwards the mission context contract to each task Run", async () => {
  const requests = [];
  const contextContract = { schemaVersion: 1, estimatedTokens: 123, selected: [{ key: "project.framework", value: "node" }] };
  const app = {
    async getMission() { return { projectId: "project-1", metadata: { contextContract } }; },
    async executeRun(request) {
      requests.push(request);
      return { run: { status: "completed", metadata: {} } };
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 1 });
  const result = await executor.execute([task("task-1")], "mission-1");
  assert.equal(result["task-1"].status, "completed");
  assert.deepEqual(requests[0].contextContract, contextContract);
});


test("LaneExecutor fails closed on invalid maxParallel and marks pending work cancelled on abort", async () => {
  assert.throws(() => new LaneExecutor({ application: {}, maxParallel: 0 }), /maxParallel/u);
  assert.throws(() => new LaneExecutor({ application: {}, maxParallel: -1 }), /maxParallel/u);
  assert.throws(() => new LaneExecutor({ application: {}, maxParallel: 17 }), /maxParallel/u);
  const app = { async getMission() { return { projectId: "project-1" }; }, async executeRun() { return { run: { status: "completed", metadata: {} } }; } };
  const executor = new LaneExecutor({ application: app, maxParallel: 1 });
  const controller = new AbortController();
  controller.abort();
  const result = await executor.execute([task("task-abort")], "mission-1", { signal: controller.signal });
  assert.equal(result["task-abort"].status, "failed");
  assert.equal(result["task-abort"].resolutionState, "cancelled");
});

test("LaneExecutor serializes independent tasks that share the default workspace", async () => {
  let active = 0;
  let maxActive = 0;
  const order = [];
  const app = {
    async getMission() { return { projectId: "project-1" }; },
    async executeRun(request) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push(`start:${request.semanticTaskId}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      order.push(`end:${request.semanticTaskId}`);
      return { run: { status: "completed", metadata: {} } };
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 2 });
  const result = await executor.execute([task("task-a"), task("task-b")], "mission-1");
  assert.equal(result["task-a"].status, "completed");
  assert.equal(result["task-b"].status, "completed");
  assert.equal(maxActive, 1);
  assert.deepEqual(order, ["start:task-a", "end:task-a", "start:task-b", "end:task-b"]);
});

test("LaneExecutor allows parallelism only for distinct explicit workspaces", async () => {
  let active = 0;
  let maxActive = 0;
  const seen = [];
  const app = {
    projectRoot: "/tmp/maestro-workspace-a",
    async getMission() { return { projectId: "project-1" }; },
    async executeRun(request) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      seen.push(request.workspacePath);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
      return { run: { status: "completed", metadata: {} } };
    }
  };
  const executor = new LaneExecutor({ application: app, maxParallel: 2 });
  const withWorkspace = (id, workspacePath) => ({ ...task(id), workspacePath });
  const result = await executor.execute([
    withWorkspace("task-a", "/tmp/maestro-workspace-a"),
    withWorkspace("task-b", "/tmp/maestro-workspace-b")
  ], "mission-1");
  assert.equal(result["task-a"].status, "completed");
  assert.equal(result["task-b"].status, "completed");
  assert.equal(maxActive, 2);
  assert.deepEqual(seen.sort(), ["/tmp/maestro-workspace-a", "/tmp/maestro-workspace-b"].map((folder) => path.resolve(folder)));

  active = 0;
  maxActive = 0;
  const serial = new LaneExecutor({ application: app, maxParallel: 2 });
  const shared = await serial.execute([
    withWorkspace("task-c", "/tmp/maestro-workspace-a"),
    withWorkspace("task-d", "/tmp/maestro-workspace-a")
  ], "mission-1");
  assert.equal(shared["task-c"].status, "completed");
  assert.equal(shared["task-d"].status, "completed");
  assert.equal(maxActive, 1);

  active = 0;
  maxActive = 0;
  const mixed = await serial.execute([
    task("task-e"),
    withWorkspace("task-f", "/tmp/maestro-workspace-a")
  ], "mission-1");
  assert.equal(mixed["task-e"].status, "completed");
  assert.equal(mixed["task-f"].status, "completed");
  assert.equal(maxActive, 1);
});

test("LaneExecutor reports an unresolved dependency as blocked, not as cancelled", async () => {
  const app = { async getMission() { return null; }, async executeRun() { throw new Error("must not run"); } };
  const result = await new LaneExecutor({ application: app }).execute([task("task-1", ["missing"])], "mission-1");
  assert.equal(result["task-1"].resolutionState, "blocked");
  assert.match(result["task-1"].error, /blocked by unresolved dependency: missing/u);
});

for (const outcome of ["reject", "resolve"]) {
  test(`LaneExecutor marks running and pending tasks as cancelled after an abort (${outcome})`, async () => {
    const controller = new AbortController();
    const app = {
      async getMission() { return null; },
      executeRun({ signal }) {
        return new Promise((resolve, reject) => signal.addEventListener("abort", () => outcome === "reject"
          ? reject(new Error("provider stopped")) : resolve({ run: { status: "cancelled", metadata: {} } })));
      }
    };
    const running = new LaneExecutor({ application: app })
      .execute([task("task-1"), task("task-2", ["task-1"])], "mission-1", { signal: controller.signal });
    setImmediate(() => controller.abort());
    const result = await running;
    for (const id of ["task-1", "task-2"]) {
      assert.equal(result[id].resolutionState, "cancelled");
      assert.equal(result[id].error, "SESSION_CANCELLED");
    }
  });
}
