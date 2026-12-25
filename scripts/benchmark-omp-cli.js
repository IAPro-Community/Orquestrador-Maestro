#!/usr/bin/env node
"use strict";
// Measured comparison on a throwaway project with a real harness. Consumes real quota: refuses to run without
// --approve-real-usage. Numbers are whatever the harness reports; nothing is estimated here.
//   node scripts/benchmark-omp-cli.js --account claude:<perfil> --runs 3 --approve-real-usage [--out file.json]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const { parseArgs } = require("node:util");
const { checkModelLock, jsonEvents } = require("../runtime/providers/model-lock");
const { createNexusAccounts, parseAccountRef } = require("../runtime/accounts/nexus");
const { safeEnvironment } = require("../runtime/providers/process-execution");
const MODEL = "claude-haiku-5-5";
const CONDITIONS = ["1-harness-nativo", "3-maestro-plano+implementacao", "4-maestro-com-gate"];

const FILLER = {
  "utils.js": "exports.clamp = (n, a, b) => Math.min(Math.max(n, a), b);\nexports.noop = () => {};\n",
  "config.js": "module.exports = { locale: 'pt-BR', currency: 'BRL', pageSize: 20 };\n",
  "format.js": "exports.pad = (s, n) => String(s).padStart(n, '0');\nexports.trim = s => String(s).trim();\n",
  "README.md": "# Cadastro\nPequeno módulo de formulário.\n"
};
const TASKS = {
  simple: {
    target: "view.html", label: "texto de label (1 arquivo, simples)",
    files: { "view.html": "<label>Nome</label><input name='nome'>\n",
      "test/view.test.js": "const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../view.html'), 'utf8');\ntest('label completo', () => assert.match(html, /<label>Nome completo<\\/label>/));\ntest('campo preservado', () => assert.match(html, /<input name='nome'>/));\n" },
    planned: "Corrija o texto do label: troque 'Nome' por 'Nome completo' no formulário, sem alterar o campo input.",
    direct: "Corrija o texto do label em @view.html: troque 'Nome' por 'Nome completo', sem alterar o campo input."
  },
  standard: {
    target: "form.js", label: "validação de função (comportamento, padrão)",
    files: { "form.js": "exports.validName = function(name) { return true; };\n",
      "test/form.test.js": "const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst { validName } = require('../form');\ntest('vazio', () => assert.equal(validName(''), false));\ntest('espacos', () => assert.equal(validName('   '), false));\ntest('acentos', () => assert.equal(validName('Matemática'), true));\ntest('tipo', () => assert.equal(validName(42), false));\n" },
    planned: "Implemente validName em form.js: rejeitar valores vazios, só espaços ou que não sejam texto; aceitar nomes com acentos como 'Matemática'.",
    direct: null
  }
};

function fixture(task) {
  return { ...FILLER, ...TASKS[task].files, "package.json": JSON.stringify({ private: true, scripts: { test: "node --test" } }), ".gitignore": ".orquestrador/\n" };
}

function makeProject(root, task) {
  fs.mkdirSync(root);
  for (const [name, content] of Object.entries(fixture(task))) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q"); git("config", "user.email", "bench@example.invalid"); git("config", "user.name", "bench");
  git("add", "."); git("commit", "-qm", "base");
}

// Only the edited target goes into a fresh verifier. Neither the participant's tests nor
// its package scripts can decide success. Require the assertion count even for exit(0).
function verify(task, workspace, verifier) {
  const original = fixture(task);
  const target = TASKS[task].target;
  const checks = { changed: false, fixtureIntact: false, testsPassed: false };
  if (!workspace || !fs.existsSync(workspace)) return checks;
  const names = fs.readdirSync(workspace).filter(name => ![".git", ".orquestrador"].includes(name));
  if (!names.includes("test") || !fs.lstatSync(path.join(workspace, "test")).isDirectory()) return checks;
  const entries = names.filter(name => name !== "test").concat(fs.readdirSync(path.join(workspace, "test")).map(name => "test/" + name));
  if (entries.length !== Object.keys(original).length || entries.some(name => !Object.hasOwn(original, name))) return checks;
  let candidate;
  for (const name of entries) {
    const file = path.join(workspace, name);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.size > 65536) return checks;
    const body = fs.readFileSync(file, "utf8");
    if (name === target) candidate = body;
    else if (body !== original[name]) return checks;
  }
  checks.fixtureIntact = true;
  checks.changed = candidate !== original[target];
  if (!checks.changed) return checks;
  const testFile = Object.keys(original).find(name => name.startsWith("test/"));
  const extra = task === "simple"
    ? "test('estrutura', () => assert.equal(html.trim(), \"<label>Nome completo</label><input name='nome'>\"));"
    : "test('outros valores', () => { for (const v of [null, undefined, {}, ['Ana'], '\\t']) assert.equal(validName(v), false); for (const v of ['Ana', 'José']) assert.equal(validName(v), true); });";
  fs.mkdirSync(path.join(verifier, "test"), { recursive: true });
  fs.writeFileSync(path.join(verifier, target), candidate);
  fs.writeFileSync(path.join(verifier, testFile), original[testFile] + extra + "\n");
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", testFile], {
    cwd: verifier, env: { PATH: process.env.PATH, HOME: verifier, TMPDIR: verifier }, encoding: "utf8", timeout: 15000
  });
  const count = task === "simple" ? 3 : 5;
  checks.testsPassed = !result.error && result.status === 0 && result.stdout.split(/\r?\n/).includes("# pass " + count);
  return checks;
}

const amount = n => Number.isFinite(n) && n >= 0 ? n : null;
const tokens = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const plus = (a, b) => a === null || b === null ? null : a + b;
const metrics = ["turns", "freshInput", "cachedInput", "output", "costUSD"];
function claudeUsage(stdout) {
  const results = jsonEvents(stdout).filter(event => event.type === "result");
  const result = results.length === 1 ? results[0] : null;
  const u = result?.usage;
  return { turns: tokens(result?.num_turns), freshInput: plus(tokens(u?.input_tokens), tokens(u?.cache_creation_input_tokens)),
    cachedInput: tokens(u?.cache_read_input_tokens), output: tokens(u?.output_tokens), costUSD: amount(result?.total_cost_usd) };
}

function observe(stage, execution, runtimeLock) {
  const stdout = execution?.stdout || "";
  const lock = checkModelLock("claude", MODEL, stdout, execution?.stdoutTruncated);
  const verified = lock.verified && (stage === "native" || (runtimeLock?.verified === true && runtimeLock.requested === MODEL &&
    runtimeLock.observed?.length === 1 && runtimeLock.observed[0] === MODEL));
  return { stage, model: verified ? MODEL : null, error: lock.code || (!verified ? "MODEL_LOCK_UNVERIFIED" :
    execution.exitCode !== 0 || execution.error || execution.signal ? "PROCESS_FAILED" : null), usage: claudeUsage(stdout) };
}

function totalUsage(stages, calls) {
  return { calls, ...Object.fromEntries(metrics.map(name => [name,
    calls && calls === stages.length ? stages.reduce((n, stage) => plus(n, stage.usage[name]), 0) : null])) };
}

async function trial(task, condition, account, nexus) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-"));
  const previous = process.env.MAESTRO_HOME;
  const root = path.join(temp, "project");
  const home = path.join(temp, "home");
  const state = {};
  const stages = [];
  let error = null, strategy = null, started;
  const native = condition === CONDITIONS[0];
  try {
    fs.mkdirSync(home);
    process.env.MAESTRO_HOME = home;
    makeProject(root, task);
    const entry = (await nexus.list().catch(() => [])).find(a => a.provider + ":" + a.profile === account);
    if (!entry?.authenticated || !entry.eligible || entry.reason !== "OK") {
      return { pass: false, error: "ACCOUNT_UNAVAILABLE", strategy, durationMs: null, stages, usage: totalUsage(stages, 0),
        changed: false, fixtureIntact: null, testsPassed: null };
    }
    started = Date.now();
    if (native) {
      const result = spawnSync(nexus.bin, [account, "--", "--print", "--output-format", "stream-json", "--verbose", "--model", MODEL,
        "--no-session-persistence", "--restricted", "--safe-mode", "--strict-mcp-config", "--tools=Read,Glob,Grep,Edit,Write",
        "--permission-mode", "acceptEdits", "--max-turns", "25", TASKS[task].planned],
      { cwd: root, encoding: "utf8", env: safeEnvironment(), timeout: 600000, maxBuffer: 32 * 1024 * 1024 });
      stages.push(observe("native", { ...result, exitCode: result.status, stdoutTruncated: Boolean(result.error) }));
    } else {
      const { createRuntimeApplication } = require("../cli/shared-context");
      const { loadProfileV2 } = require("../runtime/interaction/task-session");
      const { runMode } = require("../runtime/interaction/session-modes");
      const role = { provider: "claude", model: MODEL, account };
      const profile = loadProfileV2({ version: 2, id: "bench", planner: role, executor: role,
        limits: { planMaxTurns: 8, implementMaxTurns: 16, timeoutMs: 600000 } });
      const app = await createRuntimeApplication(root);
      // The temporary Maestro home does not govern the client's own session storage.
      const claude = app.providers.get("claude");
      claude.commandPrefixArgs = Object.freeze([...claude.commandPrefixArgs, "--no-session-persistence"]);
      const text = (condition === CONDITIONS[2] && TASKS[task].direct) || TASKS[task].planned;
      try {
        await runMode({ app, projectPath: root, profile, task: text, mode: "maestro", approvedPlannerUse: true, state,
          approvePlan: async plan => plan.files.length === 1 && plan.files[0] === TASKS[task].target,
          onStrategy: pick => { strategy = pick.strategy; },
          onStage: (type, data) => {
            if (type === "result") stages.push(observe(data.stage, data.result.execution, data.result.modelLock));
          } });
      } catch (e) {
        error = ["PLAN_INVALID", "PLAN_NOT_APPROVED", "ACCOUNT_UNAVAILABLE", "SESSION_NO_CHANGES", "VERIFICATION_FAILED"].includes(e.code) ? e.code : "SESSION_FAILED";
      }
      if (!error && (state.implement?.run?.status !== "completed" || state.implement?.verification?.status !== "passed")) error = "SESSION_UNVERIFIED";
    }
    const calls = native ? 1 : state.calls || 0;
    const expected = native ? "native" : strategy === "direct" ? "implement" : "plan,implement";
    error = stages.find(stage => stage.error)?.error || error;
    if (!error && (calls !== stages.length || stages.map(stage => stage.stage).join(",") !== expected)) error = "INCOMPLETE_STAGES";
    const checks = verify(task, native ? root : state.workspace, path.join(temp, "verify"));
    if (!error && !checks.fixtureIntact) error = "FIXTURE_CHANGED";
    if (!error && !checks.changed) error = "NO_CHANGE";
    if (!error && !checks.testsPassed) error = "INDEPENDENT_TEST_FAILED";
    return { pass: !error, error, strategy, durationMs: Date.now() - started, stages, usage: totalUsage(stages, calls), ...checks };
  } finally {
    if (previous === undefined) delete process.env.MAESTRO_HOME;
    else process.env.MAESTRO_HOME = previous;
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

function median(values) {
  if (!values.length || !values.every(Number.isFinite)) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}
function summarize(runs) {
  const passed = runs.filter(run => run.pass);
  const ms = median(passed.map(run => run.durationMs));
  return { n: runs.length, passRate: passed.length + "/" + runs.length, strategy: [...new Set(runs.map(r => r.strategy).filter(Boolean))].join(","),
    durationS: ms === null ? null : Math.round(ms / 100) / 10, ...Object.fromEntries(["calls", ...metrics].map(key => [key, median(passed.map(run => run.usage[key]))])),
    errors: runs.map(run => run.error).filter(Boolean), samples: runs };
}

async function main(args) {
  if (!args.includes("--approve-real-usage")) { console.error("Recusado: use --approve-real-usage (consome cota real)."); return 2; }
  const { values } = parseArgs({ args, options: { account: { type: "string" }, runs: { type: "string", default: "3" },
    out: { type: "string" }, "approve-real-usage": { type: "boolean" } } });
  const runs = Number(values.runs);
  const account = values.account || process.env.MAESTRO_BENCHMARK_ACCOUNT;
  const ref = parseAccountRef(account);
  if (ref.provider !== "claude" || ref.balanced || !Number.isSafeInteger(runs) || runs < 1) return 2;
  const nexus = createNexusAccounts();
  const results = {};
  let failed = false;
  for (const task of Object.keys(TASKS)) {
    const cells = Object.fromEntries(CONDITIONS.map(key => [key, []]));
    for (let i = 0; i < runs; i++) {
      for (const name of i % 2 ? [...CONDITIONS].reverse() : CONDITIONS) {
        process.stderr.write(`[${task}] ${name} ${i + 1}/${runs}\n`);
        const result = await trial(task, name, account, nexus);
        cells[name].push(result);
        if (!result.pass) failed = true;
      }
    }
    results[task] = Object.fromEntries(CONDITIONS.map(name => [name, summarize(cells[name])]));
  }
  const report = { generatedAt: new Date().toISOString(), model: MODEL, runsPerCell: runs, results,
    aggregation: "Medianas das entregas aceitas. Uma métrica ausente em qualquer entrega aceita permanece nula.",
    notMeasured: ["2-omp-agentes-nativos: exige modelo/login próprio no OMP, não executado"] };
  const json = JSON.stringify(report, null, 2);
  if (values.out) fs.writeFileSync(values.out, json + "\n");
  console.log(json);
  return failed ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }, () => {
  console.error("Benchmark interrompido. Confira a conta Claude explícita, cota Nexus e ambiente local.");
  process.exitCode = 2;
});
module.exports = { claudeUsage, observe, totalUsage, summarize, verify, makeProject, trial };
