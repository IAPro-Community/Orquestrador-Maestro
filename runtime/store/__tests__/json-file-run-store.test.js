"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const { JsonFileRunStore } = require("..");
const { makeTempDir } = require("../../../tests/test-helpers");

test("JsonFileRunStore persists operational entities and provides run-centric queries", async () => {
  const filePath = path.join(makeTempDir("maestro-store-"), "runtime", "runs.json");
  const store = new JsonFileRunStore({ filePath });
  await store.initialize();
  await store.createProject({ id: "project-1", name: "Example" });
  await store.saveTask({ id: "task-1", projectId: "project-1", description: "Fix validation" });
  await store.saveRun({ id: "run-1", taskId: "task-1", providerId: "codex", status: "running" });
  await store.saveStep({ id: "step-1", runId: "run-1", status: "running" });
  await store.saveExecution({ id: "execution-1", runId: "run-1", stepId: "step-1", providerId: "codex", status: "running" });
  await store.appendEvent({ id: "event-1", runId: "run-1", type: "run.started" });
  await store.saveArtifact({ id: "artifact-1", runId: "run-1", type: "DIFF" });
  await store.saveVerification({ id: "verification-1", runId: "run-1", status: "passed" });

  assert.equal((await store.getRun("run-1")).providerId, "codex");
  assert.deepEqual((await store.listRuns({ projectId: "project-1", status: "running" })).map((run) => run.id), ["run-1"]);
  assert.equal((await store.listEvents({ runId: "run-1" }))[0].type, "run.started");
  assert.equal((await store.listArtifacts({ runId: "run-1" }))[0].type, "DIFF");
  assert.equal((await store.listVerifications({ runId: "run-1" }))[0].status, "passed");

  const restored = new JsonFileRunStore({ filePath });
  assert.equal((await restored.getExecution("execution-1")).stepId, "step-1");
  if (process.platform === "win32") return;
  const mode = (await fs.stat(filePath)).mode & 0o777;
  assert.equal(mode & 0o077, 0);
});

test("JsonFileRunStore readOnly mode reads without locks or writes and rejects mutations", async () => {
  const root = makeTempDir("maestro-store-readonly-");
  const filePath = path.join(root, "runtime", "runs.json");
  const writer = new JsonFileRunStore({ filePath });
  await writer.initialize();
  await writer.saveTask({ id: "task-1", projectId: "project-1", description: "Read only" });
  const before = await fs.readFile(filePath, "utf8");
  const reader = new JsonFileRunStore({ filePath, readOnly: true });
  assert.equal((await reader.getTask("task-1")).id, "task-1");
  await assert.rejects(() => reader.saveTask({ id: "task-2", projectId: "project-1" }), /read-only/u);
  assert.equal(await fs.readFile(filePath, "utf8"), before);
  assert.equal(await fs.access(`${filePath}.lock`).then(() => true, () => false), false);
});

test("JsonFileRunStore serializes concurrent writes, replaces saved records, and returns defensive copies", async () => {
  const store = new JsonFileRunStore({ filePath: path.join(makeTempDir("maestro-store-"), "runs.json") });
  await Promise.all(Array.from({ length: 20 }, (_, index) => store.appendEvent({ id: `event-${index}`, runId: "run-1", type: "provider.output" })));
  assert.equal((await store.listEvents({ runId: "run-1" })).length, 20);
  await store.saveRun({ id: "run-1", taskId: "task-1", status: "pending" });
  await store.saveRun({ id: "run-1", taskId: "task-1", status: "completed" });
  const run = await store.getRun("run-1");
  run.status = "tampered";
  assert.equal((await store.getRun("run-1")).status, "completed");
});

test("JsonFileRunStore rejects malformed records and invalid on-disk state", async () => {
  const root = makeTempDir("maestro-store-");
  const store = new JsonFileRunStore({ filePath: path.join(root, "runs.json") });
  await assert.rejects(store.saveTask({ id: "" }), /non-empty string/u);
  await fs.writeFile(path.join(root, "invalid.json"), "{ nope", "utf8");
  await assert.rejects(new JsonFileRunStore({ filePath: path.join(root, "invalid.json") }).initialize(), /invalid JSON/u);
});

test("a legacy store may omit additive collections but a malformed one survives a rejected write", async t => {
  const root = makeTempDir("maestro-store-incomplete-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "runs.json");
  await new JsonFileRunStore({ filePath }).initialize();
  const state = JSON.parse(await fs.readFile(filePath, "utf8"));
  const optional = ["evidence", "missions", "terminals", "projectSnapshots", "intentSessions", "missionBriefs", "taskGraphs", "attention"];
  for (const name of optional) {
    const damaged = JSON.stringify({ ...state, [name]: { id: "recoverable-record" } });
    await fs.writeFile(filePath, damaged);
    const reopened = new JsonFileRunStore({ filePath });
    await assert.rejects(reopened.saveTask({ id: "new-task" }), new RegExp(name));
    assert.equal(await fs.readFile(filePath, "utf8"), damaged);
  }
  for (const name of optional) delete state[name];
  await fs.writeFile(filePath, JSON.stringify(state));
  await new JsonFileRunStore({ filePath }).saveTask({ id: "new-task" });
  const migrated = JSON.parse(await fs.readFile(filePath, "utf8"));
  for (const name of optional) assert.deepEqual(migrated[name], []);
});

test("JsonFileRunStore lifecycle-event volume stays bounded (no per-chunk growth)", async () => {
  const filePath = path.join(makeTempDir("maestro-store-perf-"), "runs.json");
  const store = new JsonFileRunStore({ filePath });
  await store.initialize();
  const started = Date.now();
  // Lifecycle-only volume: one run with a handful of durable events, not
  // thousands of streaming chunks (chunks are ephemeral by contract).
  await store.saveRun({ id: "run-perf", taskId: "task-perf", status: "running" });
  for (let i = 0; i < 12; i += 1) {
    await store.appendEvent({ id: `event-perf-${i}`, runId: "run-perf", type: i % 3 === 0 ? "run.started" : "review.completed" });
  }
  const durationMs = Date.now() - started;
  const stat = await fs.stat(filePath);
  const events = await store.listEvents({ runId: "run-perf" });
  assert.equal(events.length, 12);
  // Quantitative gate: small file, fast enough, no SQLite needed at this
  // volume. If this grows 100x, revisit SQLiteRunStore with measurements.
  assert.ok(stat.size < 100_000, `runs.json small at lifecycle volume, got ${stat.size}B`);
  assert.ok(durationMs < 5000, `12 lifecycle writes fast, took ${durationMs}ms`);
});

test("JsonFileRunStore persists intent sessions and mission briefs", async () => {
  const filePath = path.join(makeTempDir("maestro-store-"), "runtime", "runs.json");
  const store = new JsonFileRunStore({ filePath });
  await store.initialize();
  await store.createProject({ id: "project-1", workspaceRoot: "/tmp", name: "Example" });

  await store.saveProjectSnapshot({
    projectId: "project-1",
    frameworks: ["react"],
    packageManagers: ["npm"]
  });

  await store.saveIntentSession({
    id: "session-1",
    projectId: "project-1",
    rawIntent: "Criar app",
    readinessScore: 50
  });

  await store.saveMissionBrief({
    id: "brief-1",
    intentSessionId: "session-1",
    objective: "App de locacao"
  });

  await store.saveTaskGraph({
    id: "graph-1",
    missionId: "mission-1",
    tasks: [],
    dependencies: {}
  });

  const snapshot = await store.getLatestProjectSnapshot("project-1");
  assert.equal(snapshot.frameworks[0], "react");

  const session = await store.getIntentSession("session-1");
  assert.equal(session.readinessScore, 50);

  const brief = await store.getMissionBrief("brief-1");
  assert.equal(brief.objective, "App de locacao");

  const graph = await store.getTaskGraph("graph-1");
  assert.equal(graph.missionId, "mission-1");
});

test("JsonFileRunStore maintains backward compatibility with legacy intent session strings vs relevantContext", async () => {
  const filePath = path.join(makeTempDir("maestro-store-legacy-"), "runtime", "runs.json");
  const store = new JsonFileRunStore({ filePath });
  await store.initialize();
  await store.createProject({ id: "project-1", workspaceRoot: "/tmp", name: "Example" });

  // Salva uma session usando arrays de string apenas (legado)
  await store.saveIntentSession({
    id: "session-legacy",
    projectId: "project-1",
    rawIntent: "intent antiga",
    facts: ["fato string"],
    assumptions: ["assumpcao string"]
  });

  const legacySession = await store.getIntentSession("session-legacy");
  assert.equal(legacySession.facts[0], "fato string");
  assert.equal(legacySession.assumptions[0], "assumpcao string");
  assert.strictEqual(legacySession.relevantContext, undefined);

  // Salva uma session usando o novo relevantContext (novo M1)
  await store.saveIntentSession({
    id: "session-m1",
    projectId: "project-1",
    rawIntent: "intent nova",
    facts: ["fato intocado"], // mantém legados tb
    relevantContext: {
      intent: "intent nova",
      items: [
        { key: "auth", value: "ok", kind: "FACT", confidence: 1, relevance: 1, sources: [] }
      ]
    }
  });

  const newSession = await store.getIntentSession("session-m1");
  assert.equal(newSession.facts[0], "fato intocado");
  assert.equal(newSession.relevantContext.items[0].kind, "FACT");
  assert.equal(newSession.relevantContext.items[0].key, "auth");
});


function runStoreWriter({ filePath, prefix, count }) {
  const modulePath = path.resolve(__dirname, "..");
  const source = `
    const { JsonFileRunStore } = require(process.env.MAESTRO_STORE_MODULE);
    (async () => {
      const store = new JsonFileRunStore({
        filePath: process.env.MAESTRO_STORE_FILE,
        lockTimeoutMs: 15000,
        lockStaleMs: 5000,
        lockRetryMs: 5
      });
      for (let index = 0; index < Number(process.env.MAESTRO_STORE_COUNT); index += 1) {
        await store.appendEvent({
          id: process.env.MAESTRO_STORE_PREFIX + "-" + index,
          runId: "run-shared",
          type: "run.started"
        });
      }
    })().catch((error) => {
      console.error(error && error.stack ? error.stack : error);
      process.exit(1);
    });
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", source], {
      env: {
        ...process.env,
        MAESTRO_STORE_MODULE: modulePath,
        MAESTRO_STORE_FILE: filePath,
        MAESTRO_STORE_PREFIX: prefix,
        MAESTRO_STORE_COUNT: String(count)
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`writer ${prefix} exited ${code}: ${stderr}`)));
  });
}

test("JsonFileRunStore preserves every mutation across independent writer processes", async () => {
  const filePath = path.join(makeTempDir("maestro-store-multiprocess-"), "runtime", "runs.json");
  const writers = 4;
  const eventsPerWriter = 15;

  await Promise.all(Array.from({ length: writers }, (_, index) =>
    runStoreWriter({ filePath, prefix: `writer-${index}`, count: eventsPerWriter })
  ));

  const store = new JsonFileRunStore({ filePath });
  const events = await store.listEvents({ runId: "run-shared" });
  assert.equal(events.length, writers * eventsPerWriter);
  assert.equal(new Set(events.map((event) => event.id)).size, writers * eventsPerWriter);
});

test("JsonFileRunStore readers observe commits made by another instance", async () => {
  const filePath = path.join(makeTempDir("maestro-store-refresh-"), "runs.json");
  const first = new JsonFileRunStore({ filePath });
  const second = new JsonFileRunStore({ filePath });
  await first.initialize();
  await second.initialize();

  await first.appendEvent({ id: "external-event", runId: "run-1", type: "run.started" });
  assert.equal((await second.listEvents({ runId: "run-1" })).length, 1);
});


test("stale owner recovery preserves concurrent writes", async () => {
  const filePath=path.join(makeTempDir("maestro-store-dead-lock-"),"runs.json");
  const store=new JsonFileRunStore({filePath});
  await store.initialize();
  const child=spawn(process.execPath,["-e","process.exit(0)"],{stdio:"ignore"});
  await new Promise((resolve,reject)=>{child.once("error",reject);child.once("exit",resolve)});
  await fs.writeFile(filePath+".lock",JSON.stringify({pid:child.pid,token:"dead-owner",createdAt:new Date(0).toISOString()}),{mode:0o600});
  await Promise.all(Array.from({length:4},(_,i)=>runStoreWriter({filePath,prefix:"recover-"+i,count:10})));
  assert.equal((await store.listEvents({runId:"run-shared"})).length,40);
});
test("run bundle is persisted together and mismatched identities fail",async()=>{
  const store=new JsonFileRunStore({filePath:path.join(makeTempDir("maestro-store-bundle-"),"runs.json")});
  await store.createProject({id:"p"});
  const bundle={task:{id:"t",projectId:"p"},run:{id:"r",taskId:"t",status:"pending"},step:{id:"s",runId:"r",status:"pending"}};
  await store.saveRunBundle(bundle);
  assert.equal((await store.getRun("r")).taskId,"t");
  assert.equal((await store.getStep("s")).runId,"r");
  await assert.rejects(store.saveRunBundle({...bundle,step:{...bundle.step,runId:"other"}}),/identity mismatch/);
  assert.equal((await store.getStep("s")).runId,"r");
});


test("corrupted persisted Goal decision fails reload instead of being trusted", async t => {
  const root = makeTempDir("maestro-store-goal-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "runs.json");
  const store = new JsonFileRunStore({ filePath });
  await store.initialize();
  const raw = JSON.parse(await fs.readFile(filePath, "utf8"));
  const digest = "a".repeat(64);
  raw.goalLoopDecisions.push({
    id: "goal-1", schemaVersion: 1, submissionId: "submission-1", projectId: "project-1",
    planDigest: digest, artifactDigest: digest, decision: "NOT_A_DECISION", iteration: 1,
    failedTaskIds: [], affectedTaskIds: [], preservedTaskIds: [],
    usage: { iterations: 1, totalCostUSD: 0, elapsedMs: 1 }, createdAt: new Date().toISOString()
  });
  await fs.writeFile(filePath, JSON.stringify(raw));
  await assert.rejects(new JsonFileRunStore({ filePath }).listRuns(), /goal loop|RUN_STORE_CORRUPTED/i);
});

test("JsonFileRunStore removes a newly created lock when metadata cannot be written", async (t) => {
  const filePath = path.join(makeTempDir("maestro-store-lock-write-fail-"), "runs.json");
  const store = new JsonFileRunStore({ filePath });
  const lockPath = `${filePath}.lock`;
  const realOpen = fs.open;
  let first = true;
  t.mock.method(fs, "open", async (file, flags, mode) => {
    const handle = await realOpen(file, flags, mode);
    if (file === lockPath && first) {
      first = false;
      return {
        writeFile: async () => {
          const error = new Error("disk full while writing lock");
          error.code = "ENOSPC";
          throw error;
        },
        close: async () => handle.close()
      };
    }
    return handle;
  });
  await assert.rejects(store._acquireFileLock(), /disk full while writing lock/u);
  await assert.rejects(fs.stat(lockPath), { code: "ENOENT" });
});
