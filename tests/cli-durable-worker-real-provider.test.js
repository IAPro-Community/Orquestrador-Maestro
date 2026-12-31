"use strict";

/**
 * Opt-in certification matrix for durable execution against REAL provider CLIs.
 *
 * This test is skipped unless `MAESTRO_REAL_PROVIDER_E2E=1`. It uses the user's
 * installed and authenticated CLIs (codex, claude, opencode, agy), so it costs
 * real tokens and must never run implicitly in CI.
 *
 * What it proves when enabled:
 * - the real CLI is detected and its version is recorded;
 * - durable admission + worker dispatch execute the provider (no shim);
 * - the persisted Run has exactly the selected provider (no silent fallback);
 * - a queued submission can be cancelled before dispatch;
 * - a stale claim is quarantined by the reconciler, never redispatched;
 * - an approved workspace-write task changes only the approved worktree;
 * - an active run can be cancelled or timed out without orphan processes;
 * - a worker killed mid-run is quarantined, never redispatched;
 * - a failed task blocks its dependants, across two providers;
 * - unsupported model or sandbox requests fail closed;
 * - a bounded Goal corrects a failed approved check across two providers and
 *   passes, and stops as BLOCKED_NEEDS_USER when the same failure repeats.
 *
 * MAESTRO_REAL_PROVIDER_CASES picks scenarios (write,idempotency,cancel,
 * timeout,crash,dag,closed,goal). Orphan detection reads /proc, so Linux only.
 *
 * Evidence is written to `MAESTRO_REAL_PROVIDER_EVIDENCE` (default: a temp
 * file) and printed at the end, so a homologation comment can cite it.
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync, spawn } = require("node:child_process");
const test = require("node:test");
const { MaestroApplication } = require("../runtime/application/maestro-application");
const { certificationVerdict } = require("./fixtures/certification-verdict");
const { createBridge } = require("../runtime/bridge/bridge");

const repoRoot = path.resolve(__dirname, "..");
const cli = path.join(repoRoot, "bin", "orquestrador-maestro.js");
const enabled = process.env.MAESTRO_REAL_PROVIDER_E2E === "1";
const requested = (process.env.MAESTRO_REAL_PROVIDER_IDS || "codex,claude,opencode,agy")
  .split(",").map((value) => value.trim()).filter(Boolean);
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function providerVersion(providerId) {
  const result = spawnSync(providerId, ["--version"], {
    encoding: "utf8",
    timeout: 30000,
    shell: process.platform === "win32"
  });
  if (result.status !== 0) return "unavailable";
  const line = String(result.stdout || result.stderr || "").split("\n")[0].trim();
  return line || "present";
}

const scenarios = (process.env.MAESTRO_REAL_PROVIDER_CASES ||
  "write,idempotency,cancel,timeout,crash,dag,closed,goal").split(",").map((value) => value.trim());
// Codex exec is read-only unless told otherwise; admission accepts no write mode elsewhere.
const WRITE_SANDBOX = { codex: "workspace-write", claude: "none", agy: "enabled", opencode: "none" };
const SLOW = "Think step by step and write a 2000 word essay about version control before replying. Do not modify files.";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Every process still running inside the scratch repository, except ourselves.
function processesIn(root, ignore = []) {
  const real = fs.realpathSync(root);
  return fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number)
    .filter((pid) => {
      if (pid === process.pid || ignore.includes(pid)) return false;
      try {
        const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
        return cwd === real || cwd.startsWith(real + path.sep);
      } catch { return false; }
    });
}

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(250);
  }
}

// Wait for the provider itself, not a transient Git command or an idle
// guardian. These observations are never used as targets for a signal.
async function waitForProvider(root, worker, store, id) {
  let last = null;
  await waitFor(async () => {
    if ((await store.getRunSubmission(id)).status !== "DISPATCHED") return false;
    const pids = processesIn(root, [worker.child.pid]);
    const guardian = pids.find(pid => {
      try {
        const file = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[1];
        return file && path.basename(file) === "provider-lifetime.js";
      } catch { return false; }
    });
    const provider = guardian && pids.find(pid => {
      try {
        const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
        return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === guardian;
      } catch { return false; }
    });
    const ready = provider && last === provider;
    last = provider;
    return ready;
  }, 90000, "live provider process");
}

async function fixture(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-real-provider-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  for (const [name, content] of Object.entries({ "README.md": "real provider certification base\n", ...files })) {
    fs.writeFileSync(path.join(root, name), content);
  }
  git(root, "init", "-q");
  git(root, "config", "user.name", "Real Provider E2E");
  git(root, "config", "user.email", "real-provider-e2e@example.invalid");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "base");
  const app = new MaestroApplication({ projectRoot: root });
  await app.registerProject({ projectPath: root });
  const bridge = createBridge({ projectRoot: root, services: { runtime: app, runStore: app.store } });
  const call = (params) => bridge.handle({ jsonrpc: "2.0", id: 1, method: "runs.submit", params });
  const submit = async (params) => {
    const response = await call(params);
    assert.equal(response.error, undefined, JSON.stringify(response.error));
    return response.result;
  };
  return { root, app, call, submit };
}

function plan(clientKey, tasks) {
  const content = JSON.stringify(tasks);
  return {
    clientKey,
    artifact: { id: `artifact-${clientKey}`, version: 1, content, sha256: digest(content) },
    approvedModelUse: true,
    plan: {
      tasks: tasks.map((task) => ({
        id: task.id, title: "Real provider certification", objective: task.objective,
        dependsOn: task.dependsOn || [], acceptanceCriteria: ["the requested change was made"],
        ...(task.check ? { checks: [{ criterion: "the requested change was made", command: task.check }] } : {})
      }))
    },
    assignments: tasks.map((task) => ({
      taskId: task.id, providerId: task.providerId, sandbox: task.sandbox || "none",
      ...(task.model ? { model: task.model } : {})
    })),
    approval: { decision: "approved", approvedBy: "real-provider-e2e" }
  };
}

// The verifier lives outside the repository: the expected word only reaches
// the provider through Maestro's failed-check feedback.
function externalCheck(t, name, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-real-check-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, `${name}.js`);
  fs.writeFileSync(file, body);
  return `node ${file}`;
}

const wordCheck = (file, word) => `const fs=require("fs");
let v="";try{v=fs.readFileSync("${file}","utf8").trim()}catch{}
if(v!=="${word}"){console.log("${file} must contain exactly the word ${word}");process.exit(1)}`;

// Long-running CLI worker with the bounded loop enabled, stopped once the chain ends.
async function runGoal(app, root) {
  const child = spawn(process.execPath,
    [cli, "runs", "worker", "--project-path", root, "--interval", "200"], {
      cwd: root, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, MAESTRO_GOAL_LOOP: "bounded" }
    });
  try {
    return await waitFor(async () => {
      const rows = await app.store.listRunSubmissions({});
      const decisions = await app.store.listGoalLoopDecisions({});
      const final = decisions.find((item) => item.decision !== "CORRECTIVE_REVIEW");
      if (rows.some((row) => row.status === "RECONCILIATION_REQUIRED")) throw new Error("reconciliation required");
      return final && { rows, decisions, final };
    }, 900000, "goal verdict");
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.exitCode === null ? child.once("exit", resolve) : resolve());
  }
}

function startWorker(root) {
  const child = spawn(process.execPath,
    [cli, "runs", "worker", "--project-path", root, "--once", "--interval", "50"], {
      cwd: root, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
    });
  let output = "";
  child.stdout.on("data", (chunk) => { output += String(chunk); });
  child.stderr.on("data", (chunk) => { output += String(chunk); });
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("worker timed out")); }, 600000);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, output });
    });
  });
  return { child, done };
}

async function runWorkerOnce(root) {
  const result = await startWorker(root).done;
  assert.equal(result.code, 0, `worker exited ${result.code}: ${result.output.slice(-800)}`);
  return result.output;
}

async function lastExecution(app, runId) {
  const executions = await app.store.listExecutions({ runId });
  return executions[executions.length - 1];
}

function usageOf(execution) {
  const usage = execution?.metadata?.usage || {};
  return {
    reportedCostUSD: usage.costUSD ?? null, costSource: usage.costSource ?? null,
    tokenInput: usage.tokenInput ?? null, tokenOutput: usage.tokenOutput ?? null
  };
}

test("real provider certification matrix (opt-in)", {
  timeout: 3600000,
  skip: enabled ? false : "set MAESTRO_REAL_PROVIDER_E2E=1 to run against real provider CLIs"
}, async (t) => {
  const cases = [];
  const versions = {};
  const available = [];
  const detector = new MaestroApplication({ projectRoot: os.tmpdir() });
  for (const providerId of requested) {
    const adapter = detector.providers.get(providerId);
    if (adapter && (await adapter.detect()).installed) {
      available.push(providerId);
      versions[providerId] = providerVersion(providerId);
    } else {
      versions[providerId] = "unavailable";
    }
  }
  const scenario = async (name, providerId, body) => {
    await t.test(`${name} ${providerId}`, async (sub) => {
      const record = { id: name, providerId };
      cases.push(record);
      try {
        await body(sub, record);
        record.status = "PASS";
      } catch (error) {
        record.status = "FAIL";
        record.error = String(error.message).slice(0, 600);
        throw error;
      }
    });
  };

  for (const providerId of available) {
    if (scenarios.includes("write")) {
      await scenario("write", providerId, async (sub, record) => {
        const { root, app, submit } = await fixture(sub);
        const check = externalCheck(sub, "proof", wordCheck("proof.txt", "maestro"));
        const params = plan(`write-${providerId}`, [{
          id: "write", providerId, sandbox: WRITE_SANDBOX[providerId],
          objective: "Create a file named proof.txt in the current directory containing exactly the word maestro. Change nothing else.",
          check
        }]);
        const admitted = await submit(params);
        await runWorkerOnce(root);
        const row = await app.store.getRunSubmission(admitted.submissionId);
        const run = await app.store.getRun(row.runId);
        const verification = await app.getVerification(run.id);
        const execution = await lastExecution(app, run.id);
        Object.assign(record, { submissionStatus: row.status, runStatus: run.status,
          verificationStatus: verification.status, ...usageOf(execution) });
        record.changes = git(root, "status", "--porcelain", "--untracked-files=all");
        assert.equal(run.providerId, providerId, "fallback provider executed");
        assert.equal(row.status, "COMPLETED");
        assert.equal(verification.status, "passed", "the provider did not satisfy the declared file check");
        assert.equal(fs.readFileSync(path.join(root, "proof.txt"), "utf8").trim(), "maestro");
        assert.deepEqual(record.changes.split("\n").filter((line) => !/ (\.orquestrador|DEV\/)/.test(line)), ["?? proof.txt"]);
        assert.deepEqual(processesIn(root), [], "orphan processes");

        if (scenarios.includes("idempotency")) {
          const replay = await submit(params);
          assert.equal(replay.submissionId, admitted.submissionId);
          await runWorkerOnce(root);
          assert.equal((await app.store.listExecutions({ runId: run.id })).length,
            (await app.store.listExecutions({})).length, "replay dispatched again");
          record.idempotentReplay = true;
        }
      });
    }

    if (scenarios.includes("cancel")) {
      await scenario("cancel-queued", providerId, async (sub, record) => {
        const { root, app, submit } = await fixture(sub);
        const admitted = await submit(plan(`queued-${providerId}`, [{ id: "slow", providerId, objective: SLOW }]));
        await app.store.requestRunSubmissionCancellation(admitted.submissionId);
        await runWorkerOnce(root);
        record.submissionStatus = (await app.store.getRunSubmission(admitted.submissionId)).status;
        assert.equal(record.submissionStatus, "CANCELLED");
        assert.equal((await app.store.listExecutions({})).length, 0, "a cancelled submission was dispatched");
      });
      await scenario("cancel-active", providerId, async (sub, record) => {
        const { root, app, submit } = await fixture(sub);
        const admitted = await submit(plan(`cancel-${providerId}`, [{ id: "slow", providerId, objective: SLOW }]));
        const worker = startWorker(root);
        await waitForProvider(root, worker, app.store, admitted.submissionId);
        await app.store.requestRunSubmissionCancellation(admitted.submissionId);
        const exit = await worker.done;
        const row = await app.store.getRunSubmission(admitted.submissionId);
        Object.assign(record, { submissionStatus: row.status, workerExit: exit.code });
        record.orphans = processesIn(root).length;
        assert.equal(row.status, "CANCELLED", exit.output.slice(-500));
        assert.equal(record.orphans, 0);
      });
    }

    if (scenarios.includes("timeout")) {
      await scenario("timeout", providerId, async (sub, record) => {
        const { root, app } = await fixture(sub);
        const request = { workspacePath: root, providerId, description: SLOW, executionTimeoutMs: 3000 };
        const prepared = await app.createRun(request);
        await app.executePreparedRun(prepared, request);
        const run = await app.store.getRun(prepared.run.id);
        record.runStatus = run.status;
        await sleep(2000);
        record.orphans = processesIn(root).length;
        assert.equal(run.status, "timed_out");
        assert.equal(record.orphans, 0);
      });
    }

    if (scenarios.includes("crash")) {
      await scenario("worker-killed", providerId, async (sub, record) => {
        const { root, app, submit } = await fixture(sub);
        const admitted = await submit(plan(`crash-${providerId}`, [{ id: "slow", providerId, objective: SLOW }]));
        const worker = startWorker(root);
        await waitForProvider(root, worker, app.store, admitted.submissionId);
        assert.equal(worker.child.kill("SIGKILL"), true);
        assert.equal((await worker.done).signal, "SIGKILL");
        record.providerProcessesAfterKill = processesIn(root).length;
        const stoppedAt = Date.now();
        await waitFor(() => {
          record.orphans = processesIn(root).length;
          return record.orphans === 0;
        }, 5000, "guardian cleanup after worker death");
        record.cleanupMs = Date.now() - stoppedAt;
        const row = await app.store.getRunSubmission(admitted.submissionId);
        await waitFor(() => Date.now() > Date.parse(row.leaseExpiresAt || 0), 90000, "lease expiry");
        const reconcile = spawnSync(process.execPath,
          [cli, "runs", "reconcile", "--project-path", root, "--apply"], { cwd: root, encoding: "utf8", timeout: 60000 });
        assert.equal(reconcile.status, 0, reconcile.stderr);
        await runWorkerOnce(root);
        const reconciled = await app.store.getRunSubmission(admitted.submissionId);
        record.submissionStatus = reconciled.status;
        assert.equal(record.submissionStatus, "RECONCILIATION_REQUIRED");
        assert.equal(reconciled.runId, row.runId, "different execution after crash");
        assert.deepEqual(processesIn(root), [], "orphan after reconciliation");
        assert.equal((await app.store.listExecutions({})).length <= 1, true, "redispatched");
      });
    }
  }

  if (scenarios.includes("dag") && available.length > 1) {
    const [first, second] = available;
    await scenario("dag-blocks-dependants", `${first}+${second}`, async (sub, record) => {
      // The project check always fails, so the first task cannot complete.
      const { root, app, submit } = await fixture(sub, {
        "package.json": JSON.stringify({ name: "fixture", version: "1.0.0", scripts: { test: "node -e \"process.exit(1)\"" } })
      });
      const admitted = await submit(plan("dag-blocks-01", [
        { id: "first", providerId: first, objective: "Reply with exactly OK. Do not modify any files." },
        { id: "second", providerId: second, dependsOn: ["first"], objective: "Reply with exactly OK. Do not modify any files." }
      ]));
      await runWorkerOnce(root);
      const row = await app.store.getRunSubmission(admitted.submissionId);
      Object.assign(record, { submissionStatus: row.status, dispatched: Object.keys(row.taskRuns || {}) });
      assert.equal(row.status, "FAILED");
      assert.deepEqual(record.dispatched, ["first"]);
    });
  }

  if (scenarios.includes("goal") && available.length > 1) {
    const [first, second] = available;
    const policy = { maxCorrections: 3, maxProviderCalls: 8, maxDurationMs: 1800000 };
    const ask = (file) => `Create the file ${file} in the current directory. ` +
      "It must contain exactly the secret word; if you were not told the word, write the word unknown. " +
      "Do not search outside this directory and change nothing else.";
    const goal = (key, tasks, goalPolicy) => ({ ...plan(key, tasks), goalPolicy, budget: { maxCostUSD: 5 } });
    const summary = ({ rows, decisions, final }) => ({
      decision: final.decision, reason: final.reason || null, submissions: rows.length,
      verdicts: decisions.map((item) => item.decision),
      providerCalls: rows.reduce((total, row) => total + Object.keys(row.taskRuns || {}).length, 0),
      totalCostUSD: final.usage.totalCostUSD ?? "desconhecido"
    });

    await scenario("goal-corrects-to-pass", `${first}+${second}`, async (sub, record) => {
      const { root, app, submit } = await fixture(sub);
      await submit(goal("goal-correct-01", [
        { id: "first", providerId: first, sandbox: WRITE_SANDBOX[first], objective: ask("first.txt"),
          check: externalCheck(sub, "first", wordCheck("first.txt", "maestro-7421")) },
        { id: "second", providerId: second, sandbox: WRITE_SANDBOX[second], dependsOn: ["first"], objective: ask("second.txt"),
          check: externalCheck(sub, "second", wordCheck("second.txt", "maestro-9035")) }
      ], policy));
      Object.assign(record, summary(await runGoal(app, root)));
      assert.equal(record.decision, "PASS");
      assert.ok(record.submissions > 1, "nothing was corrected");
      assert.equal(fs.readFileSync(path.join(root, "second.txt"), "utf8").trim(), "maestro-9035");
      assert.deepEqual(processesIn(root), [], "orphan processes");
    });

    await scenario("goal-repeated-failure-blocks", first, async (sub, record) => {
      const { root, app, submit } = await fixture(sub);
      await submit(goal("goal-block-0001", [{ id: "never", providerId: first,
        objective: "Reply with exactly OK. Do not modify any files.",
        check: externalCheck(sub, "never", "process.exit(1)") }], policy));
      Object.assign(record, summary(await runGoal(app, root)));
      assert.equal(record.decision, "BLOCKED_NEEDS_USER");
      assert.equal(record.reason, "REPEATED_FAILURE_LIMIT");
      assert.equal(record.providerCalls, 3);
    });
  }

  if (scenarios.includes("closed") && available.length) {
    for (const [name, providerId, extra] of [
      ["unsupported-model", available[0], { model: "no-such-model" }],
      ["unsupported-sandbox", "opencode", { sandbox: "read-only" }],
      ["unsupported-sandbox", "claude", { sandbox: "read-only" }]
    ]) {
      if (!available.includes(providerId)) continue;
      await scenario(name, providerId, async (sub, record) => {
        const { root, app, call } = await fixture(sub);
        const response = await call(plan(`${name}-${providerId}`, [{
          id: "closed", providerId, objective: "Reply with exactly OK. Do not modify any files.", ...extra
        }]));
        if (response.error) {
          record.rejectedAtSubmit = response.error.data?.code || response.error.message;
          return;
        }
        await startWorker(root).done;
        const row = await app.store.getRunSubmission(response.result.submissionId);
        const run = row.runId ? await app.store.getRun(row.runId) : null;
        Object.assign(record, { submissionStatus: row.status, runStatus: run?.status || null });
        assert.notEqual(row.status, "COMPLETED", "ran despite an unsupported request");
        assert.notEqual(run?.status, "completed");
      });
    }
  }

  const verdict = certificationVerdict({ cases, requested, available });
  const evidence = {
    schemaVersion: 2,
    issue: 48,
    commit: git(repoRoot, "rev-parse", "HEAD"),
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      os: `${os.type()} ${os.release()}`,
      node: process.version,
      providerBinaries: versions
    },
    scenarios,
    cases,
    missingProviders: requested.filter((id) => !available.includes(id)),
    verdict
  };
  const evidencePath = process.env.MAESTRO_REAL_PROVIDER_EVIDENCE ||
    path.join(os.tmpdir(), `maestro-real-provider-evidence-${Date.now()}.json`);
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + "\n", "utf8");
  console.log(`real-provider evidence: ${evidencePath}`);
  console.log(`real-provider verdict: ${verdict}`);
  assert.ok(cases.length > 0, "no scenario ran");
  // Focused runs are useful while debugging; they only certify when they were asked to certify.
  if (scenarios.includes("write")) assert.notEqual(verdict, "NOT_EXECUTED", "no real provider completed a run; certification did not happen");
});
