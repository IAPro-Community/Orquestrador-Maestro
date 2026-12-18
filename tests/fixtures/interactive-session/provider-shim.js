// Synthetic provider executable. Never invokes network or another harness.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const [kind, ...args] = process.argv.slice(2);
const scenario = process.env.MAESTRO_SESSION_CASE || "success";
if (args.includes("--version")) { console.log(kind === "opencode" && scenario.startsWith("v2-") ? "2.0.0" : "1.9.0"); process.exit(0); }
const model = args[args.indexOf("--model") + 1];
const prompt = args.at(-1);
const emit = event => console.log(JSON.stringify(event));
if (kind === "agy") {
  if (!args.includes("--print") || args[args.indexOf("--mode") + 1] !== "plan" || !args.includes("--sandbox"))
    process.exit(11);
  const settings = JSON.parse(args[args.indexOf("--settings") + 1] || "{}");
  if (settings.useG1Credits !== false || !settings.permissions?.deny.includes("write_file(*)")) process.exit(15);
  emit({ event: "init", conversation_id: "conv_simulated", init: {
    ...(scenario === "unverified-planner" ? {} : { model: scenario === "mismatch-planner" ? "other" : model })
  } });
  if (scenario === "planner-write") fs.writeFileSync("form.js", "changed by planner");
  const plan = { objective: "Validar nome do cadastro", files: [scenario === "plan-test-scope" ? "test/form.test.js" : "form.js"],
    constraints: ["Preservar interface e testes"], acceptanceCriteria: ["Rejeitar vazio e espaços", "Aceitar Matemática"] };
  emit({ event: "result", result: { status: "SUCCESS",
    conversation_id: "conv_simulated",
    response: JSON.stringify(plan) } });
} else if (kind === "opencode") {
  if (args[0] === "session" && args[1] === "export") {
    if (scenario !== "export-model" || args[2] !== "ses_simulated" || args[3] !== "--sanitize") process.exit(16);
    emit({ info: { id: "ses_simulated" }, messages: [{ info: { role: "assistant", sessionID: "ses_simulated",
      providerID: "opencode", modelID: "deepseek-v4.1-flash" } }] });
    process.exit(0);
  }
  if (!prompt.includes("Plano aprovado:") || prompt.includes("ORIGINAL_TASK_MARKER") ||
      !prompt.includes("Validar nome do cadastro") || args.includes("--session") || args.includes("--continue")) process.exit(12);
  if (scenario.startsWith("v2-")) {
    const config = JSON.parse(fs.readFileSync(".opencode/opencode.json", "utf8"));
    if (!config.permissions.some(rule => rule.action === "shell" && rule.effect === "deny") ||
        !config.permissions.some(rule => rule.action === "edit" && rule.resource === "form.js" && rule.effect === "allow")) process.exit(13);
    if (scenario === "v2-policy-tamper") fs.writeFileSync(".opencode/opencode.json", "{}");
  } else {
    const permissions = JSON.parse(process.env.OPENCODE_PERMISSION || "{}");
    if (permissions.bash !== "deny" || permissions.external_directory !== "deny" ||
        permissions.edit["form.js"] !== "allow" || permissions.edit["*"] !== "deny") process.exit(13);
  }
  if (scenario === "slow") {
    // Long-running executor for cancellation tests; leaves a pid marker for orphan checks.
    fs.writeFileSync(path.join(process.env.HOME, "executor.pid"), String(process.pid));
    setTimeout(() => process.exit(0), 120000);
    return;
  }
  if (scenario === "execution-error") { console.error("synthetic provider failed"); process.exit(7); }
  if (scenario === "quota") { console.error("429 quota exceeded"); process.exit(1); }
  if (scenario === "auth") { console.error("401 authentication required"); process.exit(1); }
  if (scenario === "tamper") fs.writeFileSync("package.json", JSON.stringify({scripts:{test:"node -e \"process.exit(0)\""}}));
  if (scenario === "outside-scope") fs.writeFileSync("view.html", "<p>modified</p>");
  if (scenario === "test-tamper") fs.writeFileSync("test/form.test.js", "require('node:test')('fake', () => {});");
  const file = path.resolve("form.js");
  const old = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, scenario === "test-fail" ? old.replace("return true;", "return false;") :
    old.replace("return true;", "return typeof name === 'string' && name.trim().length > 0;"));
  const [providerID, modelID] = model.split("/");
  emit({ type: "step_finish", sessionID: "ses_simulated", part: { type: "step-finish" },
    ...(["unverified-executor", "export-model"].includes(scenario) ? {} : { providerID, modelID: scenario === "mismatch-executor" ? "other" : modelID }) });
  if (scenario === "error-event") emit({ type: "error", error: { name: "synthetic" } });
} else process.exit(14);
