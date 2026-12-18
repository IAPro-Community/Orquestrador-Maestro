"use strict";
// Real OMP TUI + local mock model. Opt-in: MAESTRO_OMP_ISO=<dir> node --test tests/e2e/omp-tui.e2e.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { skip, startOmp, sleep } = require("./omp-harness");

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const runs = o => {
  const file = path.join(o.f.root, ".orquestrador/runtime/runs.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).runs : [];
};

test("mock counter sees native chat (control)", { skip, timeout: 90000 }, async t => {
  const o = await startOmp(); t.after(o.stop);
  await o.waitFor(/Mock 1/);
  o.type("diga oi");
  await o.waitFor(/mock reply/);
  assert.ok(o.inferences().length >= 1);
});

test("/maestro full flow causes zero host inference and keeps task out of host", { skip, timeout: 120000 }, async t => {
  const o = await startOmp(); t.after(o.stop);
  await o.waitFor(/Mock 1/);
  o.type("/maestro TASK_MARKER_E2E corrigir cadastro");
  await o.waitFor(/Maestro — Planejamento/);
  o.keys("Enter");
  await o.waitFor(/Aprovar plano/);
  o.keys("Enter");
  await o.waitFor(/concluído; verificações passaram/, 60000);
  await sleep(3000); // let any deferred title/prediction work fire
  assert.equal(o.inferences().length, 0, "host model was called");
  assert.deepEqual(runs(o).map(r => r.status), ["completed", "completed"]);
  const hostFiles = fs.readdirSync(o.agentDir, { recursive: true }).map(f => path.join(o.agentDir, f))
    .filter(f => fs.statSync(f).isFile());
  // history.db is OMP's local composer recall (what the user typed), never model context.
  const leaked = hostFiles.filter(file => !/history\.db/.test(path.basename(file)) &&
    fs.readFileSync(file).includes("TASK_MARKER_E2E"));
  assert.deepEqual(leaked, [], "task text reached host session/context storage");
});

test("/maestro-cancel during implementation stops executor and records no success", { skip, timeout: 120000 }, async t => {
  const o = await startOmp({ scenario: "slow" }); t.after(o.stop);
  await o.waitFor(/Mock 1/);
  o.type("/maestro corrigir cadastro");
  await o.waitFor(/Maestro — Planejamento/);
  o.keys("Enter");
  await o.waitFor(/Aprovar plano/);
  o.keys("Enter");
  const pidFile = path.join(o.f.home, "executor.pid");
  for (let i = 0; i < 60 && !fs.existsSync(pidFile); i++) await sleep(250);
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  assert.ok(alive(pid));
  o.type("/maestro-cancel");
  await o.waitFor(/bloqueado\/cancelado|falha na integração/, 30000);
  for (let i = 0; i < 40 && alive(pid); i++) await sleep(250);
  assert.equal(alive(pid), false, "executor still running");
  assert.equal(o.inferences().length, 0);
  const stored = runs(o);
  assert.ok(stored.some(r => r.providerId === "agy"), "planner run not recorded");
  assert.ok(!stored.some(r => r.providerId === "opencode" && r.status === "completed"));
  assert.match(fs.readFileSync(path.join(o.f.root, "form.js"), "utf8"), /return true/);
});

test("closing OMP mid-run leaves no orphan executor", { skip, timeout: 120000 }, async t => {
  const o = await startOmp({ scenario: "slow" }); t.after(o.stop);
  await o.waitFor(/Mock 1/);
  o.type("/maestro corrigir cadastro");
  await o.waitFor(/Maestro — Planejamento/);
  o.keys("Enter");
  await o.waitFor(/Aprovar plano/);
  o.keys("Enter");
  const pidFile = path.join(o.f.home, "executor.pid");
  for (let i = 0; i < 60 && !fs.existsSync(pidFile); i++) await sleep(250);
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  o.keys("C-c"); await sleep(300); o.keys("C-c");
  for (let i = 0; i < 60 && (o.alive() && /omp|Mock/.test(o.screen())); i++) await sleep(250);
  for (let i = 0; i < 60 && alive(pid); i++) await sleep(250);
  assert.equal(alive(pid), false, "orphan executor after host exit");
});
