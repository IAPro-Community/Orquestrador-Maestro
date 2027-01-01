"use strict";
// The skill against a demo project with known defects: real CLI, copies, gates and reviews; only the models are scripted.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { demo } = require("./fixtures/readiness-demo/setup");

const cli = path.join(__dirname, "../bin/orquestrador-maestro.js");
const options = { skip: process.platform === "win32", timeout: 1200000 }; // the scripted agent is a POSIX executable
const SKILL = ["orchestrate", "--skill", "production-readiness-loop"];

function run(f, { input = "sim\n", args = ["--profile-file", f.profile], skill = SKILL, scenario } = {}) {
  const result = spawnSync(process.execPath, [cli, ...skill, ...args], { cwd: f.root, env: { ...f.env, ...(scenario ? { READINESS_CASE: scenario } : {}) }, encoding: "utf8", input, timeout: 900000 });
  assert.ifError(result.error);
  return { code: result.status, out: result.stdout + result.stderr };
}
const status = f => JSON.parse(run(f, { args: ["--status", "--json"] }).out);
const calls = f => fs.existsSync(path.join(f.home, "calls.log")) ? fs.readFileSync(path.join(f.home, "calls.log"), "utf8").trim().split("\n").map(line => line.split(" ")[0]) : [];
const store = f => JSON.parse(fs.readFileSync(path.join(f.root, ".orquestrador/runtime/runs.json"), "utf8"));
const item = (state, title) => state.items.find(entry => entry.title.includes(title));

test("takes the demo from known defects to GO, with the last proof given by a person", options, t => {
  const f = demo(); t.after(f.cleanup);
  const first = run(f);
  assert.equal(first.code, 2, first.out);
  const { missionId, readiness: state } = status(f);
  // The project's own tests passed from the start; the business and usability defects came from the audit.
  assert.equal(state.baseline.gates["engineering.unit-tests"], "passed");
  const shipping = item(state, "Frete grátis"), empty = item(state, "Carrinho vazio");
  assert.equal(shipping.source, "audit");
  // A first idea that passed the tests broke the critical journey: thrown away, alternatives compared, second one kept.
  assert.deepEqual(shipping.attempts.map(entry => entry.failure), ["GATE_REGRESSION"]);
  assert.equal(shipping.alternatives.length, 2);
  assert.equal(shipping.status, "resolved");
  assert.equal(shipping.regressionProof, true);
  // The independent reviewer sent one item back and only then accepted it.
  assert.deepEqual(empty.attempts.map(entry => entry.failure), ["REVIEW_REOPENED"]);
  assert.equal(empty.status, "resolved");
  // Already solved by the item of the security gate: nothing to edit, and the reviewer confirmed it.
  assert.deepEqual([item(state, "Pedido de outro").status, item(state, "Pedido de outro").attempts], ["resolved", []]);
  assert.equal(item(state, "Texto de ajuda").status, "recorded");
  assert.match(fs.readFileSync(path.join(f.home, "item-prompts.log"), "utf8"), /já falharam, não repita: GATE_REGRESSION/);
  assert.equal(state.phase, "BLOCKED"); assert.equal(state.reason, "READINESS_EXTERNAL_EVIDENCE"); assert.equal(state.verdict.verdict, "GO_CONDITIONAL");
  assert.equal(calls(f).length, state.usage.calls);
  // Nothing reached the project.
  assert.equal(f.git("status", "--porcelain"), "");
  const evidence = new Set(store(f).evidence.map(entry => entry.type));
  for (const type of ["readiness-gate", "readiness-audit", "readiness-plan", "readiness-rollback", "readiness-research", "readiness-item", "readiness-review", "readiness-round"]) assert.ok(evidence.has(type), type);

  const before = calls(f).length;
  const second = run(f, { input: "sim\naprovar\nRollback testado em homologação\n", args: ["--profile-file", f.profile, "--mission", missionId] });
  assert.equal(second.code, 0, second.out);
  assert.equal(status(f).readiness.phase, "PRODUCTION_READY");
  assert.equal(calls(f).length, before); // same commit: the proof was missing, not the work

  const name = second.out.match(/--conversation (readiness-[\w-]+)/)[1];
  // Ready, and then the project moved on: this run is blocked and says so, whatever the recorded verdict is.
  f.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "outro trabalho");
  const moved = run(f, { args: ["--profile-file", f.profile, "--mission", missionId] });
  assert.equal(moved.code, 1, moved.out);
  assert.match(moved.out, /parou antes de terminar\. Veredito registrado: GO —/);
  assert.equal(status(f).readiness.verdict.verdict, "GO");
  f.git("reset", "-q", "--soft", "HEAD~1");

  const applied = run(f, { skill: ["orchestrate"], args: ["--review", "--conversation", name], input: "aplicar\n" });
  assert.match(applied.out, /Aplicado ao projeto/);
  for (const script of ["test", "test:journeys", "test:security", "test:ui:a11y"]) assert.equal(spawnSync("npm", ["run", script], { cwd: f.root, env: f.env }).status, 0, script);
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
});

test("survives a killed process and never gets the spent calls back", options, async t => {
  const f = demo("hang"), marker = path.join(f.home, "editing"), pid = () => fs.existsSync(marker) ? Number(fs.readFileSync(marker, "utf8")) : 0;
  // The scripted agent has its own process group: it is ended by its number, also when an assertion fails.
  const end = () => { if (pid()) try { process.kill(pid(), "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; } };
  t.after(() => { end(); f.cleanup(); });
  const child = spawn(process.execPath, [cli, ...SKILL, "--profile-file", f.profile], { cwd: f.root, env: f.env, stdio: ["pipe", "ignore", "ignore"], detached: true });
  child.stdin.write("sim\n");
  const limit = Date.now() + 600000;
  while (!pid()) { assert.ok(Date.now() < limit, "the executor never started"); await new Promise(resolve => setTimeout(resolve, 200)); }
  const closed = new Promise(resolve => child.on("close", resolve));
  process.kill(-child.pid, "SIGKILL");
  await closed;
  end();
  const gone = () => { try { process.kill(pid(), 0); return false; } catch { return true; } }, until = Date.now() + 10000;
  while (!gone()) { assert.ok(Date.now() < until, "the scripted agent is still running"); await new Promise(resolve => setTimeout(resolve, 50)); }
  fs.rmSync(marker);
  const { missionId, readiness } = status(f);
  assert.equal(readiness.phase, "IMPLEMENTING");
  assert.ok(readiness.inFlight.itemId);
  const spent = readiness.usage.calls;
  assert.ok(spent >= 4, String(spent));
  const resumed = run(f, { args: ["--profile-file", f.profile, "--mission", missionId], scenario: "full" });
  assert.equal(resumed.code, 2, resumed.out);
  const after = status(f).readiness;
  assert.ok(after.usage.calls > spent);
  assert.equal(after.verdict.verdict, "GO_CONDITIONAL");
  assert.ok(after.decisions.some(entry => entry.what === "Retomar depois de interrupção"));
  // Only the mission's own copy is left.
  assert.equal(f.git("worktree", "list").split("\n").filter(line => line.includes("maestro-session-")).length, 1);
});

test("stops at the call budget with the state kept", options, t => {
  const f = demo("full", config => ({ ...config, budget: { ...config.budget, maxProviderCalls: 6 } })); t.after(f.cleanup);
  const result = run(f);
  assert.equal(result.code, 1, result.out);
  const { readiness } = status(f);
  assert.equal(readiness.reason, "CALL_BUDGET_EXHAUSTED");
  assert.ok(readiness.usage.calls <= 6 && calls(f).length <= 6);
  assert.equal(readiness.verdict.verdict, "NO_GO");
  assert.equal(readiness.review.valid, true); // the last call went to the reviewer, not to one more edit
  assert.match(readiness.nextAction, /aumentar o limite/);
  assert.match(result.out, /orchestrate --review/); // what was already accepted is not lost
  // Somebody wrote in the copy meanwhile: going on stops instead of cleaning it, and the result goes on being offered.
  const { missionId } = status(f), again = () => run(f, { args: ["--profile-file", f.profile, "--mission", missionId] }), spent = calls(f).length;
  const name = result.out.match(/--review --conversation (readiness-[\w-]+)/)[1], offered = () => run(f, { skill: ["orchestrate"], args: ["--review", "--conversation", name], input: "\n" }).out;
  const shown = offered(), notes = path.join(readiness.work.workspace, "notas.txt");
  assert.match(shown, /src\/|public\/|README/);
  fs.writeFileSync(notes, "minhas notas\n");
  const edited = again();
  assert.equal(edited.code, 1, edited.out);
  assert.equal(status(f).readiness.reason, "READINESS_WORKSPACE_CHANGED");
  assert.equal(fs.readFileSync(notes, "utf8"), "minhas notas\n");
  fs.rmSync(notes);
  assert.equal(offered(), shown);
  // The project moved on: same thing.
  f.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "outro trabalho");
  assert.equal(again().code, 1);
  assert.equal(status(f).readiness.reason, "READINESS_PROJECT_CHANGED");
  assert.match(offered(), /src\/|public\/|README/);
  assert.equal(calls(f).length, spent);
});

test("gives up on an approach that keeps failing instead of spending forever", options, t => {
  const f = demo("stagnant"); t.after(f.cleanup);
  const result = run(f);
  assert.equal(result.code, 1, result.out);
  const { readiness } = status(f), shipping = item(readiness, "Frete grátis");
  assert.equal(shipping.status, "stuck");
  assert.equal(shipping.attempts.length, readiness.config.limits.maxAttemptsPerItem);
  assert.equal(readiness.verdict.verdict, "NO_GO");
  assert.ok(readiness.round < readiness.config.budget.maxRounds);
  // The blocked item did not hold back the independent ones.
  assert.equal(item(readiness, "Carrinho vazio").status, "resolved");
});

test("moves to the fallback profile when quota ends, and pauses when there is none", options, t => {
  const f = demo("quota"); t.after(f.cleanup);
  const paused = run(f);
  assert.equal(paused.code, 1, paused.out);
  assert.equal(status(f).readiness.reason, "READINESS_PROVIDERS_EXHAUSTED");
  assert.equal(status(f).readiness.phase, "PAUSED");
  assert.equal(item(status(f).readiness, "Acessibilidade").attempts.length, 0); // no quota says nothing about the item
  // Going on without a new profile asks the same model again: the quota may be back.
  const spent = status(f).readiness.usage.calls;
  assert.match(run(f, { args: ["--profile-file", f.profile, "--mission", status(f).missionId] }).out, /Modelo indisponível: claude\/claude-opus-5-6/);
  assert.ok(status(f).readiness.usage.calls > spent);
  const profiles = path.join(f.home, ".orquestrador/profiles");
  fs.mkdirSync(profiles, { recursive: true });
  const raw = JSON.parse(fs.readFileSync(f.profile, "utf8"));
  fs.writeFileSync(path.join(profiles, "reserva.json"), JSON.stringify({ ...raw, id: "reserva", planner: { provider: "claude", model: "claude-sonnet-5-5" } }));
  f.write({ ...f.settings, models: { fallbackProfiles: ["reserva"] } });
  const resumed = run(f, { args: ["--profile-file", f.profile, "--mission", status(f).missionId] });
  assert.equal(resumed.code, 2, resumed.out);
  assert.match(resumed.out, /Modelo indisponível: claude\/claude-opus-5-6/);
});

test("a person decides about sensitive paths while the other items go on", options, t => {
  const f = demo("question", config => ({ ...config, security: { ...config.security, humanApprovalPaths: ["src/orders.js"] } })); t.after(f.cleanup);
  const first = run(f);
  assert.equal(first.code, 1, first.out);
  let { missionId, readiness } = status(f);
  assert.equal(readiness.reason, "READINESS_WAITING_HUMAN");
  assert.equal(item(readiness, "Autenticação").status, "waiting_human");
  assert.equal(item(readiness, "Frete grátis").status, "resolved");
  assert.equal(item(readiness, "Carrinho vazio").status, "waiting_human");
  // Answers in the order the requests were made: access first (a gate), then the business question, then the missing proof.
  const second = run(f, { input: "sim\naprovar\nPode alterar o acesso aos pedidos\nMostrar a mensagem de carrinho vazio\n\n", args: ["--profile-file", f.profile, "--mission", missionId] });
  assert.equal(second.code, 2, second.out);
  ({ readiness } = status(f));
  assert.equal(item(readiness, "Autenticação").status, "resolved");
  assert.equal(item(readiness, "Carrinho vazio").status, "resolved");
});

test("refuses to start without consent, isolation or an independent reviewer", options, t => {
  const f = demo(); t.after(f.cleanup);
  assert.match(run(f, { input: "não\n" }).out, /MODEL_USE_NOT_APPROVED/);
  const raw = JSON.parse(fs.readFileSync(f.profile, "utf8")), same = path.join(f.tmp, "same.json");
  fs.writeFileSync(same, JSON.stringify({ ...raw, reviewer: raw.executor }));
  assert.match(run(f, { args: ["--profile-file", same] }).out, /INDEPENDENT_REVIEW_UNAVAILABLE/);
  f.write({ ...f.settings, gatess: {} });
  assert.match(run(f).out, /READINESS_CONFIG_INVALID/);
  assert.match(run(f, { args: ["--review"] }).out, /incompatíveis/);
  assert.match(run(f, { skill: ["orchestrate", "--skill", "outra"] }).out, /incompatíveis/);
  assert.deepEqual(calls(f), []);
});
