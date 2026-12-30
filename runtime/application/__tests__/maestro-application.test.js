"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const { capabilities } = require("../../core");
const { MaestroApplication, ProviderRegistry } = require("../maestro-application");
const { JsonFileRunStore } = require("../../store");

class FakeAdapter {
  constructor() { this.id = "fake"; this.prompts = []; }
  async detect() { return { id: this.id, installed: true, executable: "fake" }; }
  async capabilities() { return capabilities({ headless: true, streaming: true }); }
  async execute(request) {
    this.prompts.push(request.prompt);
    request.onEvent({ type: "provider.started", providerId: this.id, pid: 1 });
    request.onEvent({ type: "provider.output", providerId: this.id, stream: "stdout", chunk: "ok" });
    return { pid: 1, cancel() {}, result: Promise.resolve({ providerId: this.id, pid: 1, exitCode: 0, stdout: "ok", stderr: "", durationMs: 1, cancelled: false, timedOut: false }) };
  }
}

class ReviewAdapter extends FakeAdapter {
  supportsReadOnlyReview() { return true; }
  async execute(request) {
    this.prompts.push(request.prompt);
    const review = this.prompts.length > 1 ? JSON.stringify({ verdict: "approved", findings: [], summary: "criteria verified" }) : "ok";
    return { pid: 1, cancel() {}, result: Promise.resolve({ providerId: this.id, pid: 1, exitCode: 0, stdout: review, stderr: "", durationMs: 1, cancelled: false, timedOut: false }) };
  }
}

test("application turns a task into a persisted provider run with real verification", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-application-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { test: `${process.execPath} -e \"process.exit(0)\"` } }), "utf8");
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeAdapter()]),
    skills: { get: () => null }
  });
  const outcome = await app.executeRun({ description: "Testar runtime", providerId: "fake", verificationCommands: [{ name: "test", command: `${process.execPath} -e \"process.exit(0)\"` }] });
  assert.equal(outcome.run.status, "completed");
  assert.equal(outcome.verification.status, "passed");
  assert.ok((await app.listArtifacts({ runId: outcome.run.id })).some((artifact) => artifact.type === "DIFF"));
  const projects = await app.listProjects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].status, "healthy");
  const inspection = await app.inspectRun(outcome.run.id);
  assert.equal(inspection.task.id, outcome.run.taskId);
  assert.equal(inspection.verification.status, "passed");
});

test("guided engineering quality findings prevent a false completed run", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-quality-gate-"));
  fs.writeFileSync(path.join(root, "large-module.js"), `${"const value = 1;\n".repeat(801)}`, "utf8");
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeAdapter()]),
    skills: { get: () => null }
  });
  const outcome = await app.executeRun({
    description: "Revisar módulo existente",
    providerId: "fake",
    profileId: "guided-engineering",
    verificationCommands: [{ name: "test", command: `${process.execPath} -e "process.exit(0)"` }]
  });
  assert.equal(outcome.verification.status, "passed");
  assert.equal(outcome.qualityFindings.some((finding) => finding.code === "excessive-file-responsibility"), true);
  assert.equal(outcome.run.status, "failed");
});

test("guided engineering quality review ignores symlinked and oversized sources", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-quality-bounds-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-quality-outside-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: root });
    execFileSync("git", ["config", "user.name", "test"], { cwd: root });
    const outsideSource = path.join(outside, "external.js");
    fs.writeFileSync(outsideSource, `${"const value = 1;\n".repeat(801)}`, "utf8");
    fs.symlinkSync(outsideSource, path.join(root, "external-link.js"));
    fs.writeFileSync(path.join(root, "huge.js"), `${"const value = 1;\n".repeat(70000)}`, "utf8");
    const app = new MaestroApplication({
      projectRoot: root,
      store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
      providers: new ProviderRegistry([new FakeAdapter()]),
      skills: { get: () => null }
    });
    const outcome = await app.executeRun({
      description: "Revisar fontes do projeto",
      providerId: "fake",
      profileId: "guided-engineering",
      verificationCommands: [{ name: "test", command: `${process.execPath} -e "process.exit(0)"` }]
    });
    assert.equal(outcome.verification.status, "passed");
    assert.equal(outcome.qualityFindings.some((finding) => finding.code === "excessive-file-responsibility"), false);
    assert.equal(outcome.qualityFindings.some((finding) => /external-link\.js|huge\.js/u.test(finding.message)), false);
    assert.equal(outcome.run.status, "completed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("guided engineering quality review works through a symlinked project root", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-quality-root-link-"));
  const root = path.join(base, "project");
  const link = path.join(base, "project-link");
  fs.mkdirSync(root);
  fs.symlinkSync(root, link);
  try {
    fs.writeFileSync(path.join(root, "large-module.js"), `${"const value = 1;\n".repeat(801)}`, "utf8");
    const app = new MaestroApplication({
      projectRoot: link,
      store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
      providers: new ProviderRegistry([new FakeAdapter()]),
      skills: { get: () => null }
    });
    const outcome = await app.executeRun({
      description: "Revisar módulo existente",
      providerId: "fake",
      profileId: "guided-engineering",
      verificationCommands: [{ name: "test", command: `${process.execPath} -e "process.exit(0)"` }]
    });
    assert.equal(outcome.qualityFindings.some((finding) => finding.code === "excessive-file-responsibility"), true);
    assert.equal(outcome.run.status, "failed");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("a skipped verification warns without breaking a compatibility run", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-skipped-verification-"));
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeAdapter()]),
    skills: { get: () => null }
  });
  const outcome = await app.executeRun({ providerId: "fake", description: "Run without checks", verificationCommands: [] });
  assert.equal(outcome.verification.status, "skipped");
  assert.equal(outcome.run.status, "completed");
  assert.equal(outcome.governanceWarnings.length, 1);
});

test("independent review is opt-in, risk based, and uses a fresh read-only execution", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-independent-review-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: root });
  execFileSync("git", ["config", "user.name", "test"], { cwd: root });
  fs.writeFileSync(path.join(root, "tracked.js"), "module.exports = 'before';\n", "utf8");
  execFileSync("git", ["add", "tracked.js"], { cwd: root });
  execFileSync("git", ["commit", "-qm", "initial"], { cwd: root });
  fs.writeFileSync(path.join(root, "tracked.js"), "module.exports = 'changed';\n", "utf8");
  const provider = new ReviewAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    governance: { features: { independentReview: true } },
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Alterar autenticação",
    semanticTask: { id: "auth", objective: "Alterar autenticação", title: "Auth", risk: "high", complexity: "complex", changeClass: "security-compliance", acceptanceCriteria: ["tests pass"] },
    verificationCommands: [{ name: "test", command: `${process.execPath} -e "process.exit(0)"` }]
  });
  assert.equal(provider.prompts.length, 2);
  assert.equal(outcome.review.status, "approved");
  assert.equal(outcome.run.status, "completed");
  assert.equal((await app.listArtifacts({ runId: outcome.run.id })).some((artifact) => artifact.type === "REVIEW"), true);
  const executions = await app.store.listExecutions({ runId: outcome.run.id });
  assert.equal(executions.filter((item) => item.metadata?.role === "independent-reviewer").length, 1);
  assert.match(provider.prompts[1], /OBJECTIVE/u);
  assert.match(provider.prompts[1], /module\.exports = 'changed'/u);
  assert.equal(provider.prompts[1].includes(provider.prompts[0]), false);
});

test("an approved Goal budget also limits the checks and the reviewer", async (t) => {
  const run = async (goalBudget, command = "process.exit(0)", onRecord = null) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-goal-budget-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync("git", args, { cwd: root });
    git("init", "-q"); git("config", "user.email", "test@example.invalid"); git("config", "user.name", "test");
    fs.writeFileSync(path.join(root, "tracked.js"), "before\n");
    git("add", "."); git("commit", "-qm", "initial");
    fs.writeFileSync(path.join(root, "tracked.js"), "changed\n");
    const provider = new ReviewAdapter(), timeouts = [];
    const execute = provider.execute.bind(provider);
    provider.execute = (request) => { timeouts.push(request.timeoutMs); return execute(request); };
    const app = new MaestroApplication({ projectRoot: root, governance: { features: { independentReview: true } },
      store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([provider]), skills: { get: () => null } });
    const record = app.record.bind(app);
    app.record = async (runId, type, data) => { onRecord?.(type); return record(runId, type, data); };
    const started = Date.now();
    const outcome = await app.executeRun({ providerId: "fake", description: "Alterar autenticação", goalBudget,
      semanticTask: { id: "auth", objective: "Alterar autenticação", title: "Auth", risk: "high", complexity: "complex", changeClass: "security-compliance", acceptanceCriteria: ["tests pass"] },
      verificationCommands: ["one", "two"].map((name) => ({ name, command: `"${process.execPath}" -e "${command}"` })) });
    return { outcome, timeouts, elapsed: Date.now() - started };
  };
  const enough = await run({ deadline: Date.now() + 60000, calls: 2 });
  assert.equal(enough.outcome.review.status, "approved");
  assert.equal(enough.timeouts.length, 2);
  assert.ok(enough.timeouts.every((ms) => ms > 0 && ms <= 60000), String(enough.timeouts));

  const lastCall = await run({ deadline: Date.now() + 60000, calls: 1 });
  assert.equal(lastCall.timeouts.length, 1, "no reviewer call beyond the approved number");
  assert.equal(lastCall.outcome.review.reason, "REVIEW_CALL_BUDGET_EXHAUSTED");
  assert.notEqual(lastCall.outcome.run.status, "completed");

  const slow = await run({ deadline: Date.now() + 5000, calls: 5 }, "setTimeout(()=>{},30000)");
  assert.equal(slow.outcome.verification.status, "failed");
  assert.deepEqual(slow.outcome.verification.checks.map((check) => check.failureCode), ["VERIFICATION_TIMEOUT", "VERIFICATION_TIMEOUT"]);
  assert.ok(slow.elapsed < 20000, `took ${slow.elapsed} ms`);
  assert.equal(slow.timeouts.length, 1, "nothing is reviewed after the deadline");

  const now = Date.now;
  t.after(() => { Date.now = now; });
  const expireAt = (event) => (type) => { if (type === event) Date.now = () => now() + 60000; };
  const beforeLaunch = await run({ deadline: now() + 60000, calls: 2 }, undefined, expireAt("run.started"));
  Date.now = now;
  assert.equal(beforeLaunch.timeouts.length, 0, "the implementation is not launched after the deadline");
  assert.equal(beforeLaunch.outcome.failureCode, "GOAL_DEADLINE_EXPIRED");
  const beforeReview = await run({ deadline: now() + 60000, calls: 2 }, undefined, expireAt("review.started"));
  Date.now = now;
  assert.equal(beforeReview.timeouts.length, 1, "the reviewer is not launched after the deadline");
  assert.equal(beforeReview.outcome.review.calls, 0);
  assert.equal(beforeReview.outcome.review.reason, "REVIEW_DURATION_BUDGET_EXHAUSTED");
  assert.notEqual(beforeReview.outcome.run.status, "completed");
});

test("a Goal deadline that prevents launch persists zero primary calls", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-deadline-no-launch-"));
  const provider = new FakeAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Run after the Goal deadline",
    goalBudget: { deadline: Date.now() - 1, calls: 2 },
    verificationCommands: []
  });
  assert.equal(outcome.failureCode, "GOAL_DEADLINE_EXPIRED");
  assert.equal(provider.prompts.length, 0, "the provider is not launched");
  const persisted = await app.store.getRun(outcome.run.id);
  assert.equal(persisted.metadata.resolution.budget.reservation.actual.calls, 0);
  assert.equal(persisted.metadata.cognitiveTelemetry.primaryCalls, 0);
});

test("independent review fails closed when the patch is incomplete", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-incomplete-review-"));
  const provider = new ReviewAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  const review = await app._runIndependentReview({
    request: {}, task: {}, run: {}, step: {}, provider, workspacePath: root,
    cognitiveBudget: { contextTokens: 12000 },
    changes: { available: true, patchComplete: false, patch: "partial patch" },
    verification: { status: "passed" }, evidence: []
  });
  assert.equal(review.status, "inconclusive");
  assert.equal(review.calls, 0);
  assert.equal(provider.prompts.length, 0);
});

test("independent review does not call the provider when the prompt budget truncates", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-truncated-review-"));
  const provider = new ReviewAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  const review = await app._runIndependentReview({
    request: {}, task: {}, run: {}, step: {}, provider, workspacePath: root,
    cognitiveBudget: { contextTokens: 1000 },
    changes: { available: true, patchComplete: true, changedFiles: ["big.js"], workingTreePatch: "x".repeat(200000) },
    verification: { status: "passed" }, evidence: []
  });
  assert.equal(review.status, "inconclusive");
  assert.equal(review.calls, 0);
  assert.equal(provider.prompts.length, 0);
});

test("independent review does not call the provider when there is nothing to review", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-empty-review-"));
  const provider = new ReviewAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  const review = await app._runIndependentReview({
    request: {}, task: {}, run: {}, step: {}, provider, workspacePath: root,
    cognitiveBudget: { contextTokens: 12000 },
    changes: { available: true, patchComplete: true, changedFiles: [], untrackedFiles: [] },
    verification: { status: "passed" }, evidence: []
  });
  assert.equal(review.status, "inconclusive");
  assert.equal(review.calls, 0);
  assert.equal(provider.prompts.length, 0);
});

test("LEAN and STANDARD runs do not add independent review calls", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-budget-review-calls-"));
  const provider = new ReviewAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    governance: { features: { independentReview: true } },
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider]),
    skills: { get: () => null }
  });
  const verificationCommands = [{ name: "test", command: `${process.execPath} -e "process.exit(0)"` }];
  await app.executeRun({ providerId: "fake", description: "Tiny change", semanticTask: { id: "lean", objective: "Tiny change", risk: "low", complexity: "simple", changeClass: "trivial", acceptanceCriteria: [] }, verificationCommands });
  await app.executeRun({ providerId: "fake", description: "Normal change", semanticTask: { id: "standard", objective: "Normal change", risk: "medium", complexity: "medium", changeClass: "local", acceptanceCriteria: [] }, verificationCommands });
  assert.equal(provider.prompts.length, 2);
  const executions = await app.store.listExecutions({});
  assert.equal(executions.filter((item) => item.metadata?.role === "independent-reviewer").length, 0);
});

test("task descriptions derive risk budgets and strict execution gates", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-derived-risk-"));
  const compatible = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeAdapter()]),
    skills: { get: () => null }
  });
  const prepared = await compatible.createRun({ providerId: "fake", description: "Alterar autenticação e permissões", semanticTask: { changeClass: "local" } });
  assert.equal(prepared.run.metadata.cognitiveBudget.tier, "assurance");
  assert.equal(prepared.run.metadata.cognitiveBudget.reviewRequirement, "independent");

  const strict = new MaestroApplication({
    projectRoot: root,
    governance: { mode: "strict" },
    store: new JsonFileRunStore({ filePath: path.join(root, "strict-runs.json") }),
    providers: new ProviderRegistry([new FakeAdapter()]),
    skills: { get: () => null }
  });
  await assert.rejects(strict.createRun({ providerId: "fake", description: "Alterar permissões" }), /high-risk execution requires/u);
});

test("critical tasks block before provider execution without human approval", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-critical-block-"));
  const adapter = new FakeAdapter();
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([adapter]), skills: { get: () => null } });
  const outcome = await app.executeRun({ providerId: "fake", description: "alterar autenticação", semanticTask: { id: "critical-1", objective: "alterar autenticação", risk: "critical", complexity: "complex" }, verificationCommands: [] });
  assert.equal(outcome.run.status, "blocked");
  assert.equal(adapter.prompts.length, 0);
  assert.match(outcome.review.reason, /human-approval-required/u);
  assert.equal(outcome.run.metadata.cognitiveTelemetry.primaryCalls, 0);
});

test("critical tasks execute once when an existing approval record is granted", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-critical-approved-"));
  const adapter = new FakeAdapter();
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([adapter]), skills: { get: () => null } });
  const outcome = await app.executeRun({ providerId: "fake", description: "alterar autenticação", semanticTask: { id: "critical-2", objective: "alterar autenticação", risk: "critical", complexity: "complex" }, approval: { userDecision: "approved" }, verificationCommands: [] });
  assert.equal(outcome.run.status, "completed");
  assert.equal(adapter.prompts.length, 1);
});

test("unsupported assurance reviewer blocks before primary provider execution", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-review-preflight-"));
  const adapter = new FakeAdapter();
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([adapter]), skills: { get: () => null }, governance: { features: { independentReview: true } } });
  const outcome = await app.executeRun({ providerId: "fake", description: "migrar autenticação", semanticTask: { id: "assurance-1", objective: "migrar autenticação", risk: "high", complexity: "complex" }, verificationCommands: [] });
  assert.equal(outcome.run.status, "blocked");
  assert.equal(adapter.prompts.length, 0);
  assert.match(outcome.review.reason, /reviewer-capability-unavailable/u);
  assert.equal(outcome.run.metadata.cognitiveTelemetry.primaryCalls, 0);
});

test("skill budget loads at most maxSkills and reports bounded telemetry", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-skill-budget-"));
  const loaded = new Map([["a", { id: "a" }], ["b", { id: "b" }], ["c", { id: "c" }]]);
  const adapter = new FakeAdapter();
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([adapter]), skills: { get: (id) => loaded.get(id) }, governance: { cognitiveBudget: { standard: { maxSkills: 2 } } } });
  const outcome = await app.executeRun({ providerId: "fake", description: "adicionar validação", semanticTask: { id: "standard-1", objective: "adicionar validação", risk: "low", complexity: "medium" }, skills: [{ id: "a", role: "explicit" }, { id: "b", role: "supporting" }, { id: "c", role: "supporting" }], verificationCommands: [] });
  assert.equal(outcome.run.status, "completed");
  const telemetry = (await app.listRuns({})).find((run) => run.id === outcome.run.id).metadata.cognitiveTelemetry;
  assert.equal(telemetry.skillsRequested, 3);
  assert.equal(telemetry.skillsLoaded, 2);
  assert.equal(telemetry.maxSkills, 2);
});

test("compatibility mode preserves the native prompt and strict mode opts into governance context", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-prompt-compatibility-"));
  const compatibilityProvider = new FakeAdapter();
  const compatibility = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "compatibility-runs.json") }),
    providers: new ProviderRegistry([compatibilityProvider]),
    skills: { get: () => null }
  });
  await compatibility.executeRun({ providerId: "fake", description: "Preservar prompt", verificationCommands: [] });
  assert.equal(compatibilityProvider.prompts[0].includes("Engineering contract:"), false);

  const strictProvider = new FakeAdapter();
  const strict = new MaestroApplication({
    projectRoot: root,
    governance: { mode: "strict" },
    store: new JsonFileRunStore({ filePath: path.join(root, "strict-runs.json") }),
    providers: new ProviderRegistry([strictProvider]),
    skills: { get: () => null }
  });
  await strict.executeRun({ providerId: "fake", description: "Usar governança explícita", verificationCommands: [{ name: "ok", command: `${process.execPath} -e "process.exit(0)"` }], evidence: [{ type: "test", value: "ok" }] });
  assert.equal(strictProvider.prompts[0].includes("Engineering contract:"), true);
});

test("projects can be registered before their first Run", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-project-"));
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }) });
  const project = await app.registerProject({ projectPath: root });
  assert.equal(project.known, true);
  assert.equal((await app.listProjects())[0].id, project.id);
});

test("missions persist independently from runs and remain project-scoped", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-mission-"));
  const store = new JsonFileRunStore({ filePath: path.join(root, "runs.json") });
  const app = new MaestroApplication({ projectRoot: root, store });
  await app.initialize();
  const mission = await app.createMission({ workspacePath: root, objective: "Organizar o cockpit", mode: "team" });
  assert.equal((await app.listMissions({ projectId: mission.projectId })).length, 1);
  const updated = await app.updateMission(mission.id, { status: "awaiting_approval", plan: { tasks: [] } });
  assert.equal(updated.status, "awaiting_approval");
  assert.deepEqual((await app.getMission(mission.id)).plan, { tasks: [] });
});

test("application orchestrates the intent session and creates a mission brief", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-app-intent-"));
  const store = new JsonFileRunStore({ filePath: path.join(root, "runs.json") });
  const app = new MaestroApplication({ projectRoot: root, store });

  const session = await app.startIntentSession({ workspacePath: root, rawIntent: "Criar form" });
  assert.equal(session.rawIntent, "Criar form");
  assert.equal(session.readinessScore, 0);

  const updated = await app.updateIntentSession(session.id, { readinessScore: 100, facts: ["React"] });
  assert.equal(updated.readinessScore, 100);

  const brief = await app.approveMissionBrief(session.id, { objective: "Criar form" });
  assert.equal(brief.objective, "Criar form");
  assert.equal(brief.intentSessionId, session.id);
});

test("budget-conflict blocks cleanly with task.projectId instead of throwing ReferenceError", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-budget-conflict-"));
  const loaded = new Map([["a", { id: "a" }], ["b", { id: "b" }]]);
  const adapter = new FakeAdapter();
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([adapter]),
    skills: { get: (id) => loaded.get(id) },
    governance: { cognitiveBudget: { standard: { maxSkills: 1 } } }
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "adicionar validação",
    semanticTask: { id: "conflict-1", objective: "adicionar validação", risk: "low", complexity: "medium" },
    skills: [{ id: "a", role: "explicit" }, { id: "b", role: "explicit" }],
    verificationCommands: []
  });
  assert.equal(outcome.run.status, "blocked");
  assert.equal(outcome.run.metadata.preflightBlock, "budget-conflict");
  assert.equal(adapter.prompts.length, 0);
  assert.match(outcome.governanceBlocking[0], /BUDGET_CONFLICT/);
});


test("cancelled provider result never triggers fallback handoff", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-cancel-handoff-"));
  const first = new FakeAdapter(); first.id = "first";
  const second = new FakeAdapter(); second.id = "second";
  first.execute = async () => ({ pid: 1, cancel() {}, result: Promise.resolve({ providerId: "first", pid: 1, exitCode: 1, stdout: "", stderr: "cancelled", durationMs: 1, cancelled: true, timedOut: false }) });
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([first, second]), skills: { get: () => null } });
  const outcome = await app.executeTaskWithHandoff({ description: "cancel test", providerId: "first", providerFallbacks: ["second"], verificationCommands: [] });
  assert.equal(outcome.run.status, "cancelled");
  assert.equal(outcome.handoff.providerSwitches, 0);
  assert.equal(second.prompts.length, 0);
});


test("executeRun releases activeRuns when post-provider execution throws", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-active-run-cleanup-"));
  const adapter = new FakeAdapter();
  adapter.execute = async () => ({ pid: 1, cancel() {}, result: Promise.resolve({ providerId: "fake", pid: 1, exitCode: 0, stdout: "ok", stderr: "", durationMs: 1, cancelled: false, timedOut: false, terminationUncertain: true }) });
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([adapter]), skills: { get: () => null } });
  await assert.rejects(() => app.executeRun({ description: "uncertain termination", providerId: "fake", verificationCommands: [] }), { code: "PROCESS_TERMINATION_UNCERTAIN" });
  assert.equal(app.activeRuns.size, 0);
});

test("cancelRun aborts verification after provider completion", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-cancel-verification-"));
  const adapter = new FakeAdapter();
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([adapter]), skills: { get: () => null } });
  let release;
  let entered;
  const enteredPromise = new Promise((resolve) => { entered = resolve; });
  app.verification.verify = async ({ signal }) => {
    entered();
    await new Promise((resolve) => { signal?.addEventListener("abort", resolve, { once: true }); setTimeout(resolve, 500); });
    return { id: "verification-cancel", runId: "run", status: "skipped", checks: [], metadata: {} };
  };
  const run = app.executeRun({ description: "cancel verification", providerId: "fake", verificationCommands: [{ name: "test", command: "echo ok" }] });
  await enteredPromise;
  const cancelled = await app.cancelRun([...app.activeRuns.keys()][0]);
  const outcome = await run;
  assert.equal(cancelled, true);
  assert.equal(outcome.run.status, "cancelled");
});

test("project verification ignores symlinked package.json and uses regular stack markers", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-verification-symlink-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-verification-outside-"));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(outside, "package.json"), JSON.stringify({ scripts: { test: "echo external" } }));
  fs.symlinkSync(path.join(outside, "package.json"), path.join(root, "package.json"));
  fs.writeFileSync(path.join(root, "pom.xml"), "<project></project>\n");
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }) });
  const bin = path.join(outside, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, process.platform === "win32" ? "mvn.exe" : "mvn"), "#!/bin/sh\n", { mode: 0o755 });
  const previous = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => { process.env.PATH = previous; });
  assert.deepEqual(app.inferProjectVerification(root), [{ name: "test", command: "mvn test" }]);
  // Interactive checks run without network or a writable home, where these tools cannot work.
  assert.deepEqual(app.inferProjectVerification(root, { isolated: true }), []);
  fs.unlinkSync(path.join(root, "package.json"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  assert.deepEqual(app.inferProjectVerification(root, { isolated: true }), [{ name: "test", command: "npm run test" }]);
});
