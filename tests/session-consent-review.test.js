"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { asksForTests, loadTaskProfile, executeTaskSession } = require("../runtime/interaction/task-session");

test("a negation about something else does not cancel an explicit request for tests", () => {
  for (const task of ["Corrija sem quebrar a API e adicione testes", "keep the API and add tests", "Não mude a interface, mas crie um teste",
    "Mantenha o layout. Adicione testes de regressão", "sem alterar a API, escreva testes", "não esqueça de adicionar testes",
    "don't forget to add tests", "corrija sem quebrar os testes e adicione um teste", "fix it without breaking the API, then write unit tests"])
    assert.equal(asksForTests(task), true, task);
  for (const task of ["não adicione testes", "corrija o bug sem criar testes", "do not refactor or add tests", "não crie arquivos nem adicione testes",
    "Adicione logs e não altere os testes", "crie um teste, mas não altere os testes existentes", "avoid writing docs; never add tests",
    "não quero que você adicione testes", "não altere a API e os testes", "corrija sem quebrar os testes"])
    assert.equal(asksForTests(task), false, task);
});

const claude = { provider: "claude", model: "claude-haiku-5-5" };
async function attempt(t, { task, profile = {}, enabled = true, ...extra }) {
  const f = fixture("success"); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  fs.mkdirSync(path.join(f.root, ".orquestrador"), { recursive: true });
  fs.writeFileSync(path.join(f.root, ".orquestrador/config.json"), JSON.stringify({ features: { independentReview: enabled } }));
  const file = path.join(f.tmp, "profile.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "safe", planner: claude, executor: claude, ...profile }));
  const state = {}, approvals = [];
  let error = null;
  try {
    const app = await require("../cli/shared-context").createRuntimeApplication(f.root);
    assert.equal(app.governance.features.independentReview, enabled);
    await executeTaskSession({ app, projectPath: f.root, profile: loadTaskProfile(file), task, approvedPlannerUse: true,
      approvePlan: async plan => { approvals.push(plan); return true; }, state, ...extra });
  } catch (e) { error = e; }
  return { state, error, approvals };
}

const RISKY = "Migrar autenticação e pagamentos";
const SKIP = { skip: process.platform === "win32", timeout: 90000 };

test("independentReview: a high-risk session runs its own reviewer instead of being blocked", SKIP, async t => {
  const { state, error } = await attempt(t, { task: RISKY, profile: { reviewer: claude } });
  assert.equal(error, null, error?.stack);
  assert.equal(state.review.verdict, "approve");
  assert.equal(state.calls, 3);
});

test("independentReview: without a reviewer the plan is refused with a clear code, before approval and any edit", SKIP, async t => {
  for (const profile of [{}, { reviewer: claude, review: "never" }]) {
    const { state, error, approvals } = await attempt(t, { task: RISKY, profile });
    assert.equal(error?.code, "INDEPENDENT_REVIEW_UNAVAILABLE", error?.stack);
    assert.equal(approvals.length, 0);
    assert.equal(state.implement, undefined);
  }
});

test("independentReview: continuing a high-risk result asks for the reviewer, whatever its class", SKIP, async t => {
  for (const changeClass of ["structural", "domain-critical", "security"]) {
    const previous = { risk: { changeClass, highRisk: true } };
    const refused = await attempt(t, { task: "Validar nome do cadastro", previous });
    assert.equal(refused.error?.code, "INDEPENDENT_REVIEW_UNAVAILABLE", changeClass);
    const { state, error } = await attempt(t, { task: "Validar nome do cadastro", previous, profile: { reviewer: claude } });
    assert.equal(error, null, error?.stack);
    assert.equal(state.review.verdict, "approve", changeClass);
    assert.deepEqual(state.risk, previous.risk);
  }
});

test("independentReview: plan mode, ordinary requests and projects without the feature are unaffected", SKIP, async t => {
  for (const options of [{ task: RISKY, stopAfterPlan: true }, { task: "Validar nome do cadastro" }, { task: RISKY, enabled: false }]) {
    const { state, error } = await attempt(t, options);
    assert.equal(error, null, options.task + ": " + error?.stack);
    assert.equal(state.review, undefined);
  }
});

test("independentReview: the runtime refuses an implementation that no session reviewer will follow", SKIP, async t => {
  const f = fixture("success"); t.after(f.cleanup);
  const { MaestroApplication } = require("../runtime/application/maestro-application");
  const provider = { id: "claude", detect: async () => ({ installed: true }), capabilities: async () => new Proxy({}, { get: () => true }),
    supportsExplicitModelLock: () => true, observeModelLock: () => null };
  const app = new MaestroApplication({ projectRoot: f.root, governance: { features: { independentReview: true } }, providers: new Map([["claude", provider]]) });
  const create = scope => app.createRun({ providerId: "claude", model: claude.model, description: RISKY, workspacePath: f.root, interactiveScope: scope });
  const block = async scope => (await create(scope)).run.metadata.preflightBlock;
  assert.equal(await block({ stage: "implement" }), "INDEPENDENT_REVIEW_UNAVAILABLE");
  assert.equal(await block({ stage: "implement", sessionReview: true }), undefined);
  assert.equal(await block({ stage: "plan" }), undefined);
});
