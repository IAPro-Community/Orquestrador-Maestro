"use strict";
// Real OMP TUI + local mock model + simulated harnesses. Opt-in: needs `maestro-cli install` or MAESTRO_OMP_ISO=<dir>.
const { describe, it: test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { skip, startOmp, sleep } = require("./omp-harness");
const hostModel = path.resolve(__dirname, "../../cli/extensions/omp/host-model.mjs");

const O = { skip, timeout: 120000 };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const form = o => fs.readFileSync(path.join(o.f.root, "form.js"), "utf8");
const calls = o => { const file = path.join(o.f.home, "claude-calls.log"); return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : []; };
const open = async (t, options) => { const o = await startOmp(options); t.after(o.stop); await o.waitFor(/Maestro · /); await o.waitFor(/Mock 1/); return o; };
const authorise = async o => { await o.waitFor(/nesta sessão\?/); await sleep(300); o.keys("Enter"); };
const choose = async (o, screen, downs = 0) => { const text = await o.waitFor(screen, 60000); await sleep(300); for (let i = 0; i < downs; i++) { o.keys("Down"); await sleep(120); } o.keys("Enter"); return text; };
// history.db is OMP's local composer recall (what the user typed), never model context.
const leaks = (o, marker) => fs.readdirSync(o.agentDir, { recursive: true }).map(f => path.join(o.agentDir, f))
  .filter(f => fs.statSync(f).isFile() && !/history\.db/.test(path.basename(f)) && fs.readFileSync(f).includes(marker));

describe("OMP TUI", { concurrency: 3 }, () => {
  test("control: in plain OMP mode the text reaches the host model and the counter sees it", O, async t => {
    const o = await startOmp({ mode: "native" }); t.after(o.stop);
    await o.waitFor(/OMP puro/); await o.waitFor(/Mock 1/);
    o.type("diga oi");
    await o.waitFor(/mock reply/);
    assert.ok(o.inferences().length >= 1);
  });
  test("Orchestrate preview uses no inference and a new OMP chat starts in the previous mode", O, async t => {
    const o = await open(t);
    o.type("/orquestrar");
    await choose(o, /Simular um pedido sem chamar modelos/, 6);
    await o.waitFor(/Exemplo sem segredos/);
    await sleep(350);
    o.type("Migrar autenticação");
    const preview = await choose(o, /Prévia · nenhuma tarefa iniciada/);
    assert.match(preview, /autenticação[\s\S]*opus[\s\S]*haiku/);
    await choose(o, /Ativar nesta conversa/);
    await o.waitFor(/Orquestração ativa só nesta conversa/);
    o.type("/new");
    await o.waitFor(/Maestro · claude-haiku/);
    await sleep(400);
    o.type("/maestro");
    const menu = await o.waitFor(/Modo: Automático/);
    assert.doesNotMatch(menu, /Desativar orquestração/);
    assert.deepEqual(calls(o), []);
    assert.equal(o.inferences().length, 0);
  });
  test("Orchestrate in the real TUI clarifies, replans and waits for a second approval", O, async t => {
    const o = await open(t, { scenario: "claude-fail-first" });
    o.type("/orquestrar");
    await choose(o, /Ativar nesta conversa/);
    await o.waitFor(/Orquestração ativa só nesta conversa/);
    o.type("Validar cadastro ambíguo");
    const roles = await choose(o, /Usar sugestão/);
    assert.match(roles, /claude:work/);
    await o.waitFor(/Qual tratamento para espaços/);
    await sleep(350);
    o.type("Recusar nomes em branco");
    await choose(o, /Revise o plano antes de continuar/);
    await choose(o, /Tentativa 1 bloqueada[\s\S]*Replanejar/);
    await o.waitFor(/Revise o plano antes de continuar/);
    assert.deepEqual(calls(o), ["plan", "plan", "implement", "plan"]);
    assert.match(form(o), /return true/);
    o.keys("Enter");
    await choose(o, /Pronto[\s\S]*testes do projeto passaram/);
    await o.waitFor(/Aplicado no projeto: form\.js/);
    assert.deepEqual(calls(o), ["plan", "plan", "implement", "plan", "implement"]);
    assert.match(form(o), /trim\(\)/);
    assert.equal(o.inferences().length, 0);
  });
  test("two requests in a row on the same file, both applied; 0 host inference; nothing private stored by OMP", O, async t => {
    const o = await open(t, { env: { SHIM_DELAY: "4000" } });
    o.type("corrigir cadastro TASK_MARKER_E2E");
    await authorise(o);
    await o.waitFor(/● editando form\.js \(\d+s\)/);
    const done = await choose(o, /Pronto[\s\S]*testes do projeto passaram/);
    assert.match(done, /form\.js \+1 -1/);
    await o.waitFor(/Aplicado no projeto: form\.js/);
    assert.match(form(o), /trim\(\)/);
    o.type("agora outro detalhe");
    await choose(o, /Pronto[\s\S]*form\.js \+1 -0/);
    for (let i = 0; i < 40 && !/ajuste/.test(form(o)); i++) await sleep(250);
    assert.match(form(o), /trim\(\)[\s\S]*ajuste/);
    await sleep(2000);
    assert.equal(o.inferences().length, 0, "host model was called");
    for (const marker of ["TASK_MARKER_E2E", "Rejeitar vazio e espaços", "name.trim()"]) assert.deepEqual(leaks(o, marker), [], marker);
    assert.equal(o.f.git("log", "--oneline").split("\n").length, 1);
  });
  test("see the diff, apply, undo from the menu: the file is back byte for byte", O, async t => {
    const o = await open(t);
    const before = form(o);
    o.type("corrigir cadastro");
    await authorise(o);
    await choose(o, /Pronto/, 1);
    assert.match(await o.waitFor(/↑↓ rola/), /\+exports\.validName[\s\S]*trim/);
    o.keys("Escape"); await o.waitFor(/❯ Ver diff/); o.keys("Up"); await sleep(200); o.keys("Enter");
    await o.waitFor(/Aplicado no projeto/);
    o.type("/maestro");
    await choose(o, /Desfazer última/, 3);
    await choose(o, /Desfazer a última alteração aplicada\?/);
    await o.waitFor(/Desfeito: form\.js/);
    assert.equal(form(o), before);
    assert.equal(o.inferences().length, 0);
  });
  test("a question is answered with one call and no change, and the next one is accepted at once", O, async t => {
    const o = await open(t);
    o.type("onde validName é usada?");
    await authorise(o);
    await o.waitFor(/validName é usada em form\.js/);
    o.type("e onde mais?"); // typed the moment the answer appears
    for (let i = 0; i < 80 && calls(o).length < 2; i++) await sleep(250);
    assert.deepEqual(calls(o), ["plan", "plan"], "the next request is accepted immediately");
    assert.match(form(o), /return true/);
    assert.equal(o.inferences().length, 0);
  });
  test("ask for an adjustment, then a new file, before applying anything", O, async t => {
    const o = await open(t);
    o.type("corrigir cadastro");
    await authorise(o);
    await choose(o, /Pronto/, 2);
    await o.waitFor(/Escreva o ajuste/);
    assert.match(form(o), /return true/);
    o.type("criar helper tambem");
    await choose(o, /Pronto[\s\S]*lib\/helper\.js/);
    await o.waitFor(/Aplicado no projeto/);
    assert.ok(fs.existsSync(path.join(o.f.root, "lib/helper.js")));
  });
  test("finish, decide later, ask a question, then apply: the pending result survives", O, async t => {
    const o = await open(t);
    o.type("corrigir cadastro");
    await authorise(o);
    await o.waitFor(/Pronto[\s\S]*testes do projeto passaram/, 60000);
    await sleep(300); o.keys("Escape");
    await o.waitFor(/Resultado guardado/);
    o.type("onde validName é usada?");
    // Nothing changed by the question, but the pending result is offered again.
    await o.waitFor(/validName é usada em form\.js/, 60000);
    await sleep(500);
    o.type("/maestro");
    await choose(o, /Resultado pendente/);
    await choose(o, /Pronto[\s\S]*testes do projeto passaram/);
    await o.waitFor(/Aplicado no projeto: form\.js/);
    assert.match(form(o), /trim\(\)/);
  });
  test("failed tests: fix continues and passes", O, async t => {
    const o = await open(t, { scenario: "claude-fail-first" });
    o.type("corrigir cadastro");
    await authorise(o);
    await choose(o, /os testes falharam[\s\S]*Tentar corrigir/);
    await choose(o, /Pronto[\s\S]*testes do projeto passaram/);
    await o.waitFor(/Aplicado no projeto/);
    assert.equal(o.inferences().length, 0);
  });
  test("unavailable account: pick another and the same task goes on", O, async t => {
    const role = { provider: "claude", model: "claude-haiku-5-5", account: "claude:empty" };
    const o = await open(t, { profile: { version: 2, id: "conta", planner: role, executor: role } });
    o.type("corrigir cadastro");
    await authorise(o);
    await choose(o, /não está disponível\. Continuar com qual/);
    await choose(o, /Pronto/);
    await o.waitFor(/conta claude:work/);
  });
  test("Esc cancels a running task: executor ends, project untouched, a new request works", O, async t => {
    const o = await open(t, { scenario: "claude-slow" });
    o.type("corrigir cadastro");
    await authorise(o);
    const pidFile = path.join(o.f.home, "executor.pid");
    for (let i = 0; i < 80 && !fs.existsSync(pidFile); i++) await sleep(250);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    o.keys("Escape");
    await o.waitFor(/Tarefa cancelada/);
    for (let i = 0; i < 40 && alive(pid); i++) await sleep(250);
    assert.equal(alive(pid), false);
    assert.match(form(o), /return true/);
    o.type("onde fica?");
    await o.waitFor(/é usada em/);
    assert.equal(o.inferences().length, 0);
  });
  test("closing OMP mid-run leaves no orphan executor", O, async t => {
    const o = await open(t, { scenario: "claude-slow" });
    o.type("corrigir cadastro");
    await authorise(o);
    const pidFile = path.join(o.f.home, "executor.pid");
    for (let i = 0; i < 80 && !fs.existsSync(pidFile); i++) await sleep(250);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    o.keys("C-c"); await sleep(300); o.keys("C-c");
    for (let i = 0; i < 80 && alive(pid); i++) await sleep(250);
    assert.equal(alive(pid), false, "orphan executor after host exit");
  });
  test("Agent Hub lists both harnesses and the model is confirmed", O, async t => {
    const o = await open(t, { profile: "neon-deepseek" });
    o.type("corrigir cadastro TASK_MARKER_E2E");
    await authorise(o);
    await choose(o, /Pronto/);
    await o.waitFor(/Aplicado/);
    o.type("/jobs");
    const jobs = await o.waitFor(/Background Jobs[\s\S]*maestro-implement/);
    assert.match(jobs, /agy\/gemini-4-neon-high/);
    assert.match(jobs, /opencode\/deepseek-v4\.1-flash/);
    assert.doesNotMatch(jobs.slice(jobs.indexOf("Background Jobs")), /TASK_MARKER_E2E|form\.js/);
    assert.equal(o.inferences().length, 0);
  });
  test("isolated host without any OMP model: no startup warning, and plain OMP mode says what to do", O, async t => {
    const o = await startOmp({ hostModels: false, mode: "native", args: ["-e", hostModel] }); t.after(o.stop);
    await o.waitFor(/OMP puro/);
    await sleep(3000);
    assert.doesNotMatch(o.screen(), /No default model|Warning:/);
    o.type("diga oi");
    await o.waitFor(/O OMP não tem um modelo próprio/);
  });
  test("a model of the user's own is preferred over the stand-in", O, async t => {
    const o = await startOmp({ withModel: false, mode: "native", args: ["-e", hostModel] }); t.after(o.stop);
    await o.waitFor(/OMP puro/); await o.waitFor(/Mock 1/);
    o.type("diga oi");
    await o.waitFor(/mock reply/);
  });
  test("first launch: configures itself; typing is enough", O, async t => {
    const o = await startOmp({ firstRun: true }); t.after(o.stop);
    await o.waitFor(/Maestro · claude-opus-5-6 \(conta claude:work\) \+ claude-haiku-5-5/); await o.waitFor(/Mock 1/);
    o.type("corrigir cadastro");
    await authorise(o);
    await choose(o, /Pronto/);
    await o.waitFor(/Aplicado no projeto/);
    assert.equal(o.inferences().length, 0);
  });
});
