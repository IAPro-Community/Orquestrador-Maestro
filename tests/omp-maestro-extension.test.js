"use strict";
const { describe, it: test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openUi } = require("./fixtures/omp-ui");
const O = { skip: process.platform === "win32", timeout: 60000 };
const NEON = { profile: "neon-deepseek" };
const store = s => { const file = path.join(s.f.root, ".orquestrador/runtime/runs.json"); return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { runs: [] }; };

// Agent Hub projection (ctx.startAgent): display only, never a second orchestrator.
function withHub(s, { reject = false } = {}) {
  const agents = [];
  s.ctx.startAgent = async (spec, run) => {
    if (reject) throw new Error("running-job limit");
    const entry = { spec, activities: [], closed: 0, abort: new AbortController() };
    entry.promise = run({ id: spec.name, jobId: "job-" + spec.name, signal: entry.abort.signal, isShutdown: () => false,
      append() { throw new Error("must not append transcript"); }, setActivity: text => entry.activities.push(text) });
    entry.started = { id: spec.name, jobId: "job-" + spec.name, close: async () => { entry.closed++; } };
    agents.push(entry);
    return entry.started;
  };
  return agents;
}

describe("OMP extension contract", { concurrency: 5 }, () => {
  test("two harnesses, verified models, real tests, isolated until applied", O, async t => {
    const s = await openUi(t, NEON);
    await s.say("ORIGINAL_TASK_MARKER: corrigir cadastro", "Sim", "Descartar");
    const runs = store(s);
    assert.deepEqual(runs.runs.map(r => r.providerId), ["agy", "opencode"]);
    assert.ok(runs.runs.every(r => r.metadata.modelLock.verified));
    assert.equal(runs.verifications.find(v => v.status === "passed").checks.length, 1);
    assert.match(s.read("form.js"), /return true/);
    assert.match(s.read("view.html"), /local uncommitted/);
    assert.doesNotMatch(JSON.stringify(s.messages), /ORIGINAL_TASK_MARKER/);
  });
  test("not authorised: no worker, no run", O, async t => {
    const s = await openUi(t, NEON);
    await s.say("corrigir cadastro", "Não");
    assert.equal(s.children.length, 0);
    assert.equal(store(s).runs.length, 0);
  });
  test("a different model than requested blocks before the executor", O, async t => {
    const s = await openUi(t, { ...NEON, scenario: "mismatch-planner" });
    await s.say("corrigir cadastro", "Sim");
    assert.equal(store(s).runs.length, 1);
    assert.match(s.last(), /MODEL_LOCK_MISMATCH/);
  });
  test("a failure says what happened and what to do, naming the harness", O, async t => {
    const s = await openUi(t, { ...NEON, scenario: "auth" });
    await s.say("corrigir cadastro", "Sim");
    assert.match(s.last(), /O login do opencode expirou[\s\S]*Rode `opencode`[\s\S]*PROVIDER_AUTH_REQUIRED/);
  });
  test("OMP's own modes, subagents and background work keep Maestro out", O, async t => {
    const s = await openUi(t);
    s.modes.vibe.status = "active"; await s.say("x"); s.modes.vibe.status = "inactive";
    s.ctx.agent.kind = "sub"; await s.say("x"); s.ctx.agent.kind = "main";
    s.ctx.getAsyncJobSnapshot = () => ({ running: [{ id: "native" }], delivery: { queued: 0, delivering: false } }); await s.say("x");
    assert.equal(s.children.length, 0);
    assert.equal(s.dialogs.length, 0);
    s.ctx.getAsyncJobSnapshot = undefined; s.modes.plan.status = "active";
    assert.equal(s.hooks.get("input")({ text: "corrigir", source: "interactive" }, s.ctx), undefined);
    s.modes.plan.status = "inactive";
    assert.equal(s.hooks.get("input")({ text: "corrigir", source: "rpc" }, s.ctx), undefined, "only interactive typing");
  });
  test("a repeated submission cannot launch twice", O, async t => {
    const s = await openUi(t);
    let resume;
    const first = s.say("corrigir cadastro", () => new Promise(resolve => { resume = resolve; }));
    while (!resume) await new Promise(r => setTimeout(r, 20));
    await s.say("corrigir cadastro");
    assert.deepEqual(s.hooks.get("cache_warming_decision")(), { action: "stop" });
    assert.deepEqual(s.hooks.get("session_before_switch")(), { cancel: true });
    resume("Não");
    await first;
    assert.equal(s.children.length, 0);
    assert.equal(s.hooks.get("cache_warming_decision")(), undefined);
  });
  test("Agent Hub shows harness, model, session and observed model; no task text, no fabricated numbers", O, async t => {
    const s = await openUi(t, NEON);
    const agents = withHub(s);
    await s.say("ORIGINAL_TASK_MARKER corrigir", "Sim", "Descartar");
    assert.deepEqual(agents.map(a => a.spec.agent), ["maestro:plan", "maestro:implement"]);
    assert.deepEqual(agents.map(a => a.spec.model), ["agy/gemini-4-neon-medium", "opencode/deepseek-v4.1-flash"]);
    assert.ok(agents.every(a => a.closed === 1 && /sessão session-/.test(a.spec.description)));
    assert.doesNotMatch(JSON.stringify(agents.map(a => a.spec)), /ORIGINAL_TASK_MARKER|form\.js/);
    assert.ok(agents[0].activities.some(text => /plan completed · modelo confirmado: gemini-4-neon-medium/.test(text)));
    assert.ok(agents[1].activities.some(text => /testes do projeto/.test(text)));
  });
  test("cancelling from the Hub cancels the run", O, async t => {
    const s = await openUi(t, { scenario: "claude-slow" });
    const agents = withHub(s);
    const running = s.say("corrigir cadastro", "Sim");
    while (!fs.existsSync(path.join(s.f.home, "executor.pid"))) await new Promise(r => setTimeout(r, 50));
    agents.at(-1).abort.abort();
    await running;
    assert.match(s.last(), /Tarefa cancelada/);
  });
  test("the Hub is optional: a refusing startAgent does not change the result", O, async t => {
    const s = await openUi(t);
    withHub(s, { reject: true });
    await s.say("corrigir cadastro", "Sim", "Aplicar");
    assert.match(s.last(), /Aplicado/);
  });
});
