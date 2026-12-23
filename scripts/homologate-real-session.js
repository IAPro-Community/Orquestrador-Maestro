#!/usr/bin/env node
"use strict";
// Real-harness homologation of one interactive Maestro session on a throwaway project.
// Consumes real quota: refuses to run without --approve-real-usage. Use the cheapest models.
//   node scripts/homologate-real-session.js --profile <profile.json> [--mode maestro|plan] --approve-real-usage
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

(async () => {
  const f = fixture("success");               // project layout only; provider shims are NOT used (PATH untouched)
  // Maestro state goes to the throwaway home; HOME itself stays real so Nexus can find its accounts.
  process.env.MAESTRO_HOME = f.home;
  const { createRuntimeApplication } = require("../cli/shared-context");
  const { loadTaskProfile } = require("../runtime/interaction/task-session");
  const { runMode } = require("../runtime/interaction/session-modes");
  const profile = loadTaskProfile(path.resolve(value("--profile")));
  const app = await createRuntimeApplication(f.root);
  const started = Date.now();
  const stages = [];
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
    const outcome = await runMode({ app, projectPath: f.root, profile, approvedPlannerUse: true, mode,
      task: mode === "build" ? (value("--task") || "Rejeitar nome vazio ou só espaços em @form.js; aceitar Matemática; preservar a interface e os testes.")
        : "Rejeitar nome vazio ou só espaços em form.js; aceitar Matemática; preservar a interface e os testes.",
      approvePlan: async plan => { stages.push({ stage: "plan-approved", files: plan.files }); return true; },
      onStage: (stage, data) => {
        if (stage === "result") stages.push({ stage: data.stage, status: data.result.run.status, requested: data.result.modelLock?.requested,
          observed: data.result.modelLock?.observed, verified: data.result.modelLock?.verified, exitCode: data.result.execution?.exitCode });
        else if (stage === "plan" || stage === "implement" || stage === "review") stages.push({ stage: stage + "-start", provider: data.provider, model: data.model, account: data.account });
      } });
    Object.assign(state, outcome.state);
  } catch (e) { error = { code: e.code || "ERROR", message: String(e.message).slice(0, 200) }; }
  const store = path.join(f.root, ".orquestrador/runtime/runs.json");
  const raw = fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "";
  const report = {
    ok: !error && (value("--mode") === "plan" ? Boolean(state.planArtifact) : state.implement?.verification?.status === "passed"),
    error, durationMs: Date.now() - started, stages,
    verification: state.implement?.verification?.status ?? null,
    originalCheckoutUntouched: /return true/.test(fs.readFileSync(path.join(f.root, "form.js"), "utf8")),
    worktreeFormJs: state.workspace ? fs.readFileSync(path.join(state.workspace, "form.js"), "utf8").trim() : null,
    storeMentionsEmail: /[\w.+-]+@[\w-]+\.[\w.-]+/.test(raw),
    accountEvents: (raw.match(/"type": "provider\.account"/g) || []).length,
    project: f.root
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})();
