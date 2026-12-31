#!/usr/bin/env node
"use strict";
// Real-harness homologation of one interactive Maestro session on a throwaway project.
// Consumes real quota: refuses to run without --approve-real-usage. Use the cheapest models.
//   node scripts/homologate-real-session.js --profile <profile.json> [--mode maestro|plan|orchestrate] --approve-real-usage
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("../tests/fixtures/interactive-session/setup");

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
if (!flag("--approve-real-usage") || !value("--profile")) {
  console.error("Uso: node scripts/homologate-real-session.js --profile <perfil.json> --approve-real-usage");
  process.exit(2);
}

async function run(f) {
  // Maestro state goes to the throwaway home; HOME itself stays real so Nexus can find its accounts.
  process.env.MAESTRO_HOME = f.home;
  const { createRuntimeApplication } = require("../cli/shared-context");
  const { loadTaskProfile } = require("../runtime/interaction/task-session");
  const { runMode } = require("../runtime/interaction/session-modes");
  const profile = loadTaskProfile(path.resolve(value("--profile")));
  const app = await createRuntimeApplication(f.root);
  const started = Date.now();
  const stages = [];
  const before = { head: f.git("rev-parse", "HEAD"), index: f.git("ls-files","-s"),
    changes: f.git("diff","--binary","HEAD"), files: f.git("status","--porcelain") };
  const accounts = new Map();
  if (args.includes("--debug-events")) {
    // Event kinds and tool names only, never text: shows what the harness is doing while a stage is slow.
    let tail = "";
    app.subscribe(event => {
      const d = event.data || event; if (event.type !== "provider.output" || d.stream !== "stdout") return;
      const lines = (tail + d.chunk).split("\n"); tail = lines.pop();
      for (const line of lines) { try { const e = JSON.parse(line); console.error(((Date.now() - started) / 1000).toFixed(0).padStart(4) + "s", e.type, e.part?.type || "", e.part?.tool || e.part?.state?.status || ""); } catch { /* not an event line */ } }
    });
  }
  let error = null;
  const state = {};
  try {
    const mode = value("--mode") || "maestro";
    if (!["maestro","plan","orchestrate","goal"].includes(mode)) throw Object.assign(Error(), { code:"MODE_UNSUPPORTED" });
    const outcome = await runMode({ state, app, projectPath: f.root, profile, approvedPlannerUse: true, mode,
      task: value("--task") || "Rejeitar nome vazio ou só espaços em form.js; aceitar Matemática; preservar a interface e os testes.",
      approvePlan: async plan => { const allowed = plan.files.length === 1 && plan.files[0] === "form.js";
        stages.push({ stage: allowed ? "plan-approved" : "plan-rejected", count: plan.files.length }); return allowed; },
      onStage: (stage, data) => {
        if (stage === "result") stages.push({ stage: data.stage, status: data.result.run.status, requested: data.result.modelLock?.requested,
          observed: data.result.modelLock?.observed, verified: data.result.modelLock?.verified, exitCode: data.result.execution?.exitCode });
        else if (stage === "plan" || stage === "implement" || stage === "review") {
          if (data.account && !accounts.has(data.account)) accounts.set(data.account, accounts.size + 1);
          stages.push({ stage: stage + "-start", provider: data.provider, model: data.model, slot: accounts.get(data.account) });
        }
      } });
    if (outcome.decision && outcome.decision !== "PASS") error = { code: outcome.reason || outcome.decision };
  } catch (e) { error = { code: /^[A-Z_0-9]+$/.test(e.code || "") ? e.code : "ERROR" }; }
  const store = path.join(f.root, ".orquestrador/runtime/runs.json");
  const raw = fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "";
  const last = state.last || state;
  const results = stages.filter(event => event.status);
  const report = {
    error, durationMs: Date.now() - started, stages,
    verification: last.implement?.verification?.status ?? null,
    originalCheckoutUntouched: before.head === f.git("rev-parse","HEAD") && before.index === f.git("ls-files","-s") &&
      before.changes === f.git("diff","--binary","HEAD") && before.files === f.git("status","--porcelain"),
    storeMentionsEmail: /[\w.+-]+@[\w-]+\.[\w.-]+/.test(raw),
    accountEvents: (raw.match(/"type": "provider\.account"/g) || []).length
  };
  require("../runtime/interaction/result-lifecycle").dropRun(f.root, state);
  report.cleaned = f.git("branch", "--list", "maestro-session-*") === "";
  report.ok = !error && report.cleaned && !report.storeMentionsEmail && report.originalCheckoutUntouched &&
    results.length > 0 && results.every(item => item.verified && item.exitCode === 0) &&
    (value("--mode") === "plan" ? Boolean(last.planArtifact) : report.verification === "passed");
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
(async () => {
  const f = fixture("success");
  try { await run(f); }
  finally { f.cleanup(); }
})().catch(() => { console.error("Falha na preparação do ensaio. Confira o perfil e os pré-requisitos."); process.exitCode = 1; });
