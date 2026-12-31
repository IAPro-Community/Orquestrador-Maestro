"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bench = require("../scripts/benchmark-omp-cli");
const script = require.resolve("../scripts/benchmark-omp-cli");
const model = "claude-haiku-5-5";

function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bench-control-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function stream(id = model) {
  const session_id = "bench-session-1";
  return [{ type: "system", subtype: "init", model: id, session_id }, { type: "assistant", message: { model: id }, session_id },
    { type: "result", subtype: "success", is_error: false, session_id, modelUsage: { [id]: {} }, usage: { input_tokens: 2, cache_creation_input_tokens: 3, output_tokens: 0 } }]
    .map(e => JSON.stringify(e)).join("\n");
}

test("real benchmark refuses missing consent or a non-pinned account before executing", () => {
  for (const args of [[], ["--approve-real-usage", "--account", "claude:balance"], ["--approve-real-usage", "--account", "codex:example"]]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stderr, /example|balance/);
  }
});

test("real benchmark checks process exit and independent model locks for every stage", () => {
  const locked = { verified: true, requested: model, observed: [model] };
  for (const stage of ["native", "plan", "implement"]) {
    const check = (stdout, exitCode = 0) => bench.observe(stage, { stdout, exitCode }, locked);
    assert.equal(check(stream()).model, model);
    assert.equal(check(stream("other-model")).error, "MODEL_LOCK_MISMATCH");
    assert.equal(check(model).error, "MODEL_LOCK_UNVERIFIED");
    assert.equal(check(stream(), 1).error, "PROCESS_FAILED");
    if (stage !== "native") assert.equal(bench.observe(stage, { stdout: stream(), exitCode: 0 }).error, "MODEL_LOCK_UNVERIFIED");
  }
});

test("missing telemetry never becomes free usage or a complete median", () => {
  const usage = bench.claudeUsage(stream());
  assert.deepEqual(usage, { turns: null, freshInput: 5, cachedInput: null, output: 0, costUSD: null });
  const incomplete = bench.claudeUsage('{"type":"result","usage":{"input_tokens":1},"total_cost_usd":0}');
  assert.equal(incomplete.freshInput, null);
  assert.equal(incomplete.costUSD, 0);
  assert.equal(bench.totalUsage([{ usage }, { usage: incomplete }], 2).costUSD, null);
  assert.equal(bench.totalUsage([{ usage }], 2).freshInput, null);
  const summary = bench.summarize([{ pass: true, durationMs: 1000, usage }, { pass: true, durationMs: 2000, usage: incomplete },
    { pass: false, durationMs: 5000, error: "NO_CHANGE" }]);
  assert.equal(summary.costUSD, null);
  assert.equal(summary.durationS, 1.5);
  assert.equal(summary.passRate, "2/3");
});

test("quota uncertainty prevents a launch and restores the Maestro home", async () => {
  const before = process.env.MAESTRO_HOME;
  let home;
  const blocked = await bench.trial("simple", "1-harness-nativo", "claude:example", { async list() {
    home = process.env.MAESTRO_HOME;
    return [{ provider: "claude", profile: "example", authenticated: true, eligible: false, reason: "UNKNOWN_QUOTA" }];
  } });
  assert.equal(blocked.error, "ACCOUNT_UNAVAILABLE");
  assert.equal(blocked.usage.calls, 0);
  assert.equal(blocked.usage.costUSD, null);
  assert.equal(process.env.MAESTRO_HOME, before);
  assert.equal(fs.existsSync(path.dirname(home)), false);
});

test("the independent fixture rejects no-op, edited tests, fake success and an incomplete solution", t => {
  const root = temporary(t);
  const project = path.join(root, "project");
  bench.makeProject(project, "standard");
  const target = path.join(project, "form.js");
  const check = key => bench.verify("standard", project, path.join(root, key));
  assert.equal(check("noop").changed, false);
  fs.writeFileSync(target, "process.exit(0)");
  assert.equal(check("exit").testsPassed, false);
  fs.writeFileSync(target, "exports.validName = name => name === 'Matemática'");
  assert.equal(check("partial").testsPassed, false);
  fs.writeFileSync(target, "exports.validName = name => typeof name === 'string' && name.trim().length > 0;");
  assert.deepEqual(check("good"), { changed: true, fixtureIntact: true, testsPassed: true });
  fs.writeFileSync(path.join(project, "test/form.test.js"), "");
  assert.equal(check("tampered").fixtureIntact, false);
});

test("the synthetic matrix uses the real Maestro session, omits identities and cleans every temporary home", { skip: process.platform === "win32" }, t => {
  const root = temporary(t);
  const bin = path.join(root, "bin");
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(bin);
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(bin, "claude"), "#!/bin/sh\necho '2.1.358 (Claude Code)'\n", { mode: 0o700 });
  fs.writeFileSync(path.join(bin, "nexus"), `#!/usr/bin/env node
const args = process.argv.slice(2), fs = require("node:fs");
if (args[0] === "accounts") {
  console.log(JSON.stringify([{ provider_id: "claude", profile_id: "private-example", authenticated: true, eligibility: { eligible: true, reason: "OK" } }]));
  process.exit(0);
}
if (args[0] !== "claude:private-example" || !args.includes("${model}") || !args.includes("--no-session-persistence")) process.exit(1);
const target = fs.existsSync("view.html") ? "view.html" : "form.js";
const planning = args.includes("--tools=Read,Glob,Grep");
if (!planning) fs.writeFileSync(target, target === "view.html" ? "<label>Nome completo</label><input name='nome'>" : "exports.validName = name => typeof name === 'string' && name.trim().length > 0");
const result = JSON.stringify({ objective: "Editar", files: [target], constraints: ["Limitar escopo"], acceptanceCriteria: ["Teste"] });
const events = ${JSON.stringify(stream())}.split("\\n").map(l => JSON.parse(l));
events[2].result = planning ? result : "private-output " + process.cwd();
for (const e of events) console.log(JSON.stringify(e));
`, { mode: 0o700 });
  const result = spawnSync(process.execPath, [script, "--approve-real-usage", "--account", "claude:private-example", "--runs", "1"], {
    cwd: root, encoding: "utf8", timeout: 60000,
    env: { HOME: root, TMPDIR: tmp, PATH: bin + path.delimiter + process.env.PATH, MAESTRO_NEXUS_BIN: path.join(bin, "nexus") }
  });
  // Newer Node runners may leave their own compile cache beside the explicit
  // TMPDIR. It is not a Maestro temporary home and is removed with this fixture.
  assert.deepEqual(fs.readdirSync(tmp).filter(name => name !== "node-compile-cache"), []);
  assert.equal(result.stdout.includes(root), false);
  assert.doesNotMatch(result.stdout + result.stderr, /private-example|private-output/);
  const report = JSON.parse(result.stdout);
  for (const group of Object.values(report.results)) {
    assert.equal(Object.keys(group).length, 3);
    for (const cell of Object.values(group)) assert.equal(cell.passRate, "1/1", JSON.stringify(cell.samples));
  }
  assert.equal(result.status, 0);
});
