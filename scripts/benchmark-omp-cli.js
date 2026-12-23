#!/usr/bin/env node
"use strict";
// Measured comparison on a throwaway project with a real harness. Consumes real quota: refuses to run without
// --approve-real-usage. Numbers are whatever the harness reports; nothing is estimated here.
//   node scripts/benchmark-omp-cli.js --account claude:<perfil> --runs 3 --approve-real-usage [--out file.json]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
if (!flag("--approve-real-usage")) { console.error("Recusado: use --approve-real-usage (consome cota real)."); process.exit(2); }
const ACCOUNT = value("--account");
if (!ACCOUNT) { console.error("Informe a conta Nexus: --account claude:<perfil>."); process.exit(2); }
const RUNS = Number(value("--runs", "3"));
const MODEL = "claude-haiku-5-5";
const NEXUS = process.env.MAESTRO_NEXUS_BIN || "nexus";

const FILLER = {
  "utils.js": "exports.clamp = (n, a, b) => Math.min(Math.max(n, a), b);\nexports.noop = () => {};\n",
  "config.js": "module.exports = { locale: 'pt-BR', currency: 'BRL', pageSize: 20 };\n",
  "format.js": "exports.pad = (s, n) => String(s).padStart(n, '0');\nexports.trim = s => String(s).trim();\n",
  "README.md": "# Cadastro\nPequeno módulo de formulário.\n"
};
const TASKS = {
  simple: {
    label: "texto de label (1 arquivo, simples)",
    files: { "view.html": "<label>Nome</label><input name='nome'>\n",
      "test/view.test.js": "const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../view.html'), 'utf8');\ntest('label completo', () => assert.match(html, /<label>Nome completo<\\/label>/));\ntest('campo preservado', () => assert.match(html, /<input name='nome'>/));\n" },
    planned: "Corrija o texto do label: troque 'Nome' por 'Nome completo' no formulário, sem alterar o campo input.",
    direct: "Corrija o texto do label em @view.html: troque 'Nome' por 'Nome completo', sem alterar o campo input."
  },
  standard: {
    label: "validação de função (comportamento, padrão)",
    files: { "form.js": "exports.validName = function(name) { return true; };\n",
      "test/form.test.js": "const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst { validName } = require('../form');\ntest('vazio', () => assert.equal(validName(''), false));\ntest('espacos', () => assert.equal(validName('   '), false));\ntest('acentos', () => assert.equal(validName('Matemática'), true));\ntest('tipo', () => assert.equal(validName(42), false));\n" },
    planned: "Implemente validName em form.js: rejeitar valores vazios, só espaços ou que não sejam texto; aceitar nomes com acentos como 'Matemática'.",
    direct: null
  }
};

function makeProject(task) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-"));
  const files = { ...FILLER, ...TASKS[task].files, "package.json": JSON.stringify({ private: true, scripts: { test: "node --test" } }), ".gitignore": ".orquestrador/\n" };
  for (const [name, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), content); }
  const git = (...a) => execFileSync("git", a, { cwd: root, stdio: "pipe" });
  git("init", "-q"); git("config", "user.email", "bench@example.invalid"); git("config", "user.name", "bench"); git("add", "."); git("commit", "-qm", "base");
  return root;
}
const testsPass = dir => spawnSync("npm", ["test", "--silent"], { cwd: dir, encoding: "utf8", timeout: 60000 }).status === 0;
const changedFiles = dir => execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" }).split("\n").filter(Boolean).map(l => l.slice(3));

function claudeUsage(stdout) {
  const result = stdout.split("\n").map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.type === "result").at(-1);
  const u = result?.usage || {};
  return { calls: 1, turns: result?.num_turns ?? null, freshInput: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    cachedInput: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0, costUSD: typeof result?.total_cost_usd === "number" ? result.total_cost_usd : null };
}
const add = (a, b) => ({ calls: a.calls + b.calls, turns: (a.turns ?? 0) + (b.turns ?? 0), freshInput: a.freshInput + b.freshInput, cachedInput: a.cachedInput + b.cachedInput,
  output: a.output + b.output, costUSD: a.costUSD === null || b.costUSD === null ? null : a.costUSD + b.costUSD });
const zero = { calls: 0, turns: 0, freshInput: 0, cachedInput: 0, output: 0, costUSD: 0 };

// C1: the harness alone, the way a user would call it without Maestro (same model and account).
function nativeRun(task) {
  const root = makeProject(task);
  const started = Date.now();
  const result = spawnSync(NEXUS, [ACCOUNT, "--", "--print", "--output-format", "stream-json", "--verbose", "--model", MODEL, "--permission-mode", "acceptEdits", "--max-turns", "25", TASKS[task].planned],
    { cwd: root, encoding: "utf8", timeout: 600000, maxBuffer: 32 * 1024 * 1024 });
  const usage = claudeUsage(result.stdout || "");
  return { root, durationMs: Date.now() - started, usage, pass: testsPass(root), changed: changedFiles(root) };
}

async function maestroRun(task, useGate) {
  const root = makeProject(task);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-home-"));
  process.env.MAESTRO_HOME = home;
  const { createRuntimeApplication } = require("../cli/shared-context");
  const { loadTaskProfile } = require("../runtime/interaction/task-session");
  const { runMode } = require("../runtime/interaction/session-modes");
  const file = path.join(home, "profile.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "bench", planner: { provider: "claude", model: MODEL, account: ACCOUNT },
    executor: { provider: "claude", model: MODEL, account: ACCOUNT }, limits: { planMaxTurns: 8, implementMaxTurns: 16, timeoutMs: 600000 } }));
  const app = await createRuntimeApplication(root);
  const text = useGate && TASKS[task].direct ? TASKS[task].direct : TASKS[task].planned;
  const started = Date.now();
  let outcome, error = null, waits = 0;
  // Nexus quota data flaps (UNKNOWN_QUOTA for minutes); Maestro correctly refuses, so the benchmark waits and says so.
  for (;;) {
    try { outcome = await runMode({ app, projectPath: root, profile: loadTaskProfile(file), task: text, mode: "maestro", approvedPlannerUse: true, approvePlan: async () => true }); error = null; break; }
    catch (e) {
      error = e.code || "ERROR";
      if (error !== "ACCOUNT_UNAVAILABLE" || waits >= 8) break;
      waits++; await new Promise(resolve => setTimeout(resolve, 30000));
    }
  }
  const state = outcome?.state || {};
  const usages = Object.values(state.usage || {}).filter(Boolean);
  const usage = usages.reduce((sum, u) => add(sum, { calls: 1, turns: u.turns, freshInput: (u.inputTokens ?? 0) + (u.cacheWriteTokens ?? 0), cachedInput: u.cachedInputTokens ?? 0, output: u.outputTokens ?? 0, costUSD: u.costUSD }), zero);
  const worktree = state.workspace;
  return { root, durationMs: Date.now() - started - waits * 30000, waits, strategy: outcome?.strategy ?? null, error, usage,
    pass: Boolean(worktree) && testsPass(worktree), changed: worktree ? changedFiles(worktree) : [] };
}

const median = values => { const v = values.filter(x => x !== null && x !== undefined).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
function summarize(runs) {
  return { n: runs.length, passRate: runs.filter(r => r.pass).length + "/" + runs.length, strategy: [...new Set(runs.map(r => r.strategy).filter(Boolean))].join(","),
    durationS: Math.round(median(runs.map(r => r.durationMs)) / 100) / 10, calls: median(runs.map(r => r.usage.calls)), turns: median(runs.map(r => r.usage.turns)),
    freshInput: median(runs.map(r => r.usage.freshInput)), cachedInput: median(runs.map(r => r.usage.cachedInput)), output: median(runs.map(r => r.usage.output)),
    costUSD: median(runs.map(r => r.usage.costUSD)), errors: runs.map(r => r.error).filter(Boolean), accountWaits: runs.reduce((n, r) => n + (r.waits || 0), 0) };
}

(async () => {
  const results = {};
  for (const task of Object.keys(TASKS)) {
    results[task] = {};
    const conditions = { "1-harness-nativo": () => nativeRun(task), "3-maestro-plano+implementacao": () => maestroRun(task, false), "4-maestro-com-gate": () => maestroRun(task, true) };
    for (const [name, fn] of Object.entries(conditions)) {
      const runs = [];
      for (let i = 0; i < RUNS; i++) { process.stderr.write(`[${task}] ${name} ${i + 1}/${RUNS}\n`); runs.push(await fn()); }
      results[task][name] = summarize(runs);
    }
  }
  const report = { generatedAt: new Date().toISOString(), model: MODEL, account: ACCOUNT.split(":")[0] + ":<perfil>", runsPerCell: RUNS, results,
    notMeasured: ["2-omp-agentes-nativos: exige modelo/login próprio no OMP (OAuth interativo); não executado"] };
  if (value("--out")) fs.writeFileSync(value("--out"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
})();
