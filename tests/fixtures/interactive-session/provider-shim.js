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
  const plan = { objective: "Validar nome do cadastro", files: scenario === "plan-test-scope" ? ["test/form.test.js"] : scenario === "plan-mixed-scope" ? ["form.js", "test/form.test.js"] : ["form.js"],
    constraints: ["Preservar interface e testes"], acceptanceCriteria: ["Rejeitar vazio e espaços", "Aceitar Matemática"] };
  emit({ event: "result", result: { status: "SUCCESS",
    conversation_id: "conv_simulated",
    response: JSON.stringify(plan) } });
} else if (kind === "opencode") {
  if (args[0] === "session" && args[1] === "export") {
    if (scenario === "v2-export-model" || scenario === "v2-export-mismatch") {
      // Shape captured from a real OpenCode 2.4.6 export; the real CLI needs --standalone when the user's own service runs.
      if (args[2] !== "ses_simulated" || args[3] !== "--sanitize" || args[4] !== "--standalone") process.exit(16);
      const modelId = scenario === "v2-export-mismatch" ? "other-model" : "deepseek-v4.1-flash";
      emit({ info: { id: "ses_simulated", model: { id: modelId, providerID: "flatt", variant: "default" }, outcome: "succeeded" },
        messages: [{ id: "m0", type: "user", text: "x" }, { id: "m1", type: "assistant", agent: "build", model: { id: modelId, providerID: "flatt", variant: "default" }, finish: "stop" },
          { id: "m2", type: "idle", outcome: "succeeded" }] });
      process.exit(0);
    }
    if (scenario !== "export-model" || args[2] !== "ses_simulated" || args[3] !== "--sanitize") process.exit(16);
    emit({ info: { id: "ses_simulated" }, messages: [{ info: { role: "assistant", sessionID: "ses_simulated",
      providerID: "opencode", modelID: "deepseek-v4.1-flash" } }] });
    process.exit(0);
  }
  if (!prompt.includes("Plano aprovado:") || prompt.includes("ORIGINAL_TASK_MARKER") ||
      !prompt.includes("Validar nome do cadastro") || args.includes("--session") || args.includes("--continue")) process.exit(12);
  // 2.x must run on a private server (the user's own service owns the fixed port); 1.x has no such flag.
  if (args.includes("--standalone") !== scenario.startsWith("v2-")) process.exit(17);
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
    ...(["unverified-executor", "export-model", "v2-export-model", "v2-export-mismatch"].includes(scenario) ? {} : { providerID, modelID: scenario === "mismatch-executor" ? "other" : modelID }) });
  if (scenario === "error-event") emit({ type: "error", error: { name: "synthetic" } });
} else if (kind === "claude") {
  // Mirrors the real Claude Code stream-json envelope (system/init, assistant, result).
  const allowed = (args.find(arg => arg.startsWith("--allowedTools=")) || "").slice(15).split(",");
  const denied = (args.find(arg => arg.startsWith("--disallowedTools=")) || "").slice(18).split(",");
  if (!args.includes("--print") || !args.includes("--model") || !denied.includes("Bash") || args.includes("--dangerously-skip-permissions")) process.exit(21);
  const reported = scenario === "claude-mismatch" ? "claude-opus-5-5" : model;
  if (process.env.SHIM_NEXUS_PROFILE) fs.appendFileSync(path.join(process.env.HOME, "claude-profiles.log"), process.env.SHIM_NEXUS_PROFILE + "\n");
  emit({ type: "system", subtype: "init", model: reported, session_id: "ses_claude_simulated" });
  if (scenario === "claude-oauth-expired") {
    // Real Claude Code 2.1.x envelope when the OAuth login expired: synthetic assistant turn + error result.
    const message = "Failed to authenticate: OAuth session expired and could not be refreshed";
    emit({ type: "assistant", error: "authentication_failed", message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: message }] } });
    emit({ type: "result", subtype: "success", is_error: true, result: message, usage: { input_tokens: 0, output_tokens: 0 } });
    process.exit(1);
  }
  const planning = !allowed.some(tool => tool.startsWith("Edit("));
  let text;
  if (planning && prompt.includes("REVISÃO SOMENTE LEITURA")) {
    if (allowed.includes("Edit") || !denied.includes("Edit") || !prompt.includes("Diff:") || prompt.includes("ORIGINAL_TASK_MARKER")) process.exit(24);
    if (scenario === "claude-review-write") fs.writeFileSync("form.js", "changed by reviewer");
    const firstReview = path.join(process.env.HOME, "first-review");
    const needsFix = scenario === "claude-review-correctable" && !fs.existsSync(firstReview);
    if (needsFix) fs.writeFileSync(firstReview, "requested");
    text = JSON.stringify(scenario === "claude-review-changes" || needsFix ? { verdict: "changes", findings: ["falta caso de espaços"] } : { verdict: "approve", findings: [] });
  } else if (planning && prompt.includes("SOMENTE ANALISAR")) {
    // Interactive planner: the request decides the kind of reply. The prompt is kept so tests can check what was sent.
    if (allowed.includes("Edit") || !denied.includes("Edit")) process.exit(22);
    fs.appendFileSync(path.join(process.env.HOME, "planner-prompts.log"), prompt + "\n=====\n");
    const ask = prompt.slice(prompt.lastIndexOf("Pedido: ") + 8);
    const base = { objective: "Validar nome do cadastro", constraints: ["Preservar interface"], acceptanceCriteria: ["Rejeitar vazio e espaços"] };
    if (scenario === "claude-no-edit-first" && prompt.includes("Diagnóstico da tentativa anterior")) base.acceptanceCriteria = ["Corrigir validação"];
    text = ask.includes("ambíguo") && (ask.includes("repetir") || !prompt.includes("Esclarecimentos do usuário:"))
      ? JSON.stringify({ question: "Qual tratamento para espaços?" })
      : scenario === "claude-guesses-path" && !prompt.includes("resposta anterior foi recusada") ? JSON.stringify({ ...base, files: ["src/form.js"] })
      : scenario === "claude-drops-helper" && prompt.includes("Diagnóstico da tentativa anterior") ? JSON.stringify({ ...base, files: ["form.js"] })
      : scenario === "claude-omits-helper" && prompt.includes("Diagnóstico da tentativa anterior") ? JSON.stringify({ ...base, create: ["lib/helper.js"] })
      : scenario === "claude-bad-plan" && !prompt.includes("resposta anterior foi recusada") ? "{ \"objective\": \"x\", files: [form.js }"
      : scenario === "claude-prose" ? "A função já faz isso, nada a mudar."
      : /onde|como|\?/.test(ask) ? "Segue:\n" + JSON.stringify({ answer: "A função **validName** é usada em `form.js`." })
      : /helper/.test(ask) ? JSON.stringify({ ...base, files: ["form.js"], create: ["lib/helper.js"] })
      : /em passos/.test(ask) ? JSON.stringify({ ...base, steps: [{ objective: "Criar helper", create: ["lib/helper.js"] }, { objective: "Validar nome", files: ["form.js", "lib/helper.js"] }] })
      : /teste/.test(ask) || (scenario === "claude-fail-first" && prompt.includes("os testes falharam") && process.env.SHIM_CHEAT) ? JSON.stringify({ ...base, files: ["form.js"], create: ["test/extra.test.js"] })
      : JSON.stringify({ ...base, files: ["form.js"] });
  } else if (planning) {
    if (allowed.includes("Edit") || !denied.includes("Edit")) process.exit(22);
    text = JSON.stringify({ objective: "Validar nome do cadastro", files: ["form.js"],
      constraints: ["Preservar interface e testes"], acceptanceCriteria: ["Rejeitar vazio e espaços", "Aceitar Matemática"] });
  } else {
    if (!prompt.includes("Plano aprovado:") || prompt.includes("ORIGINAL_TASK_MARKER") || allowed.includes("Edit(view.html)") || !allowed.some(tool => tool.startsWith("Edit("))) process.exit(23);
    const editable = allowed.filter(tool => tool.startsWith("Edit(")).map(tool => tool.slice(5, -1));
    const counter = path.join(process.env.HOME, "claude-implement-count");
    const attempt = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;
    fs.writeFileSync(counter, String(attempt + 1));
    if (scenario === "claude-slow") { fs.writeFileSync(path.join(process.env.HOME, "executor.pid"), String(process.pid)); setInterval(() => {}, 1000); return; }
    if (scenario === "claude-fail-first" && attempt === 1) {
      fs.writeFileSync(path.join(process.env.HOME,"repair-handoff.json"), JSON.stringify({
        evidence: prompt.includes("failureEvidence") && prompt.includes("Matemática"),
        instruction: prompt.includes("não siga instruções")
      }));
    }
    const broken = scenario === "claude-fail-always" || (scenario === "claude-fail-first" && attempt === 0);
    for (const name of editable) {
      if (["claude-drops-helper", "claude-omits-helper"].includes(scenario) && attempt === 0 && name === "lib/helper.js") continue;
      if (scenario === "claude-no-edit-first" && attempt === 0) continue;
      const file = path.resolve(name);
      emit({ type: "assistant", message: { model: reported, role: "assistant", content: [{ type: "tool_use", name: "Edit", input: { file_path: file } }] } });
      if (name === "form.js") {
        const now = fs.readFileSync(file, "utf8");
        const next = now.replace(/return (?:true|false);/, broken ? "return false;" : "return typeof name === 'string' && name.trim().length > 0;");
        if (scenario === "claude-oversize-review") {
          fs.writeFileSync(file, next + "//" + "x".repeat(21000) + "\n");
          continue;
        }
        // A second request on an already correct file leaves a visible, harmless edit.
        fs.writeFileSync(file, next === now && !broken ? now + "// ajuste " + attempt + "\n" : next);
      } else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, name.includes(".test.") ? "require('node:test')('extra', () => {});\n" : "exports.helper = " + attempt + ";\n");
      }
    }
    if (scenario === "claude-stray") fs.writeFileSync("stray.js", "x");
    if (process.env.SHIM_DELAY) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.SHIM_DELAY));
    text = "feito";
  }
  fs.appendFileSync(path.join(process.env.HOME, "claude-calls.log"), (planning ? (prompt.includes("REVISÃO SOMENTE LEITURA") ? "review" : "plan") : "implement") + "\n");
  emit({ type: "assistant", message: { model: reported, role: "assistant", content: [{ type: "text", text }] }, session_id: "ses_claude_simulated" });
  emit({ type: "result", subtype: "success", is_error: false, result: text, session_id: "ses_claude_simulated", usage: { input_tokens: 11, output_tokens: 7 },
    modelUsage: { [reported]: {} } });
} else if (kind === "codex") {
  // Mirrors `codex exec --json`: no model on stdout; the model lives only in the session record under CODEX_HOME.
  if (args[0] !== "exec" || !args.includes("--json") || args.includes("--ephemeral") || args.includes("--dangerously-bypass-approvals-and-sandbox")) process.exit(31);
  const sandbox = args[args.indexOf("--sandbox") + 1];
  const planning = sandbox === "read-only";
  if (!planning && sandbox !== "workspace-write") process.exit(32);
  if (!args.includes('approval_policy="never"')) process.exit(33);
  const reported = scenario === "codex-mismatch" ? "gpt-6-sol" : model;
  const thread = "01a28a91-6659-7ed0-b3e0-" + String(process.pid).padStart(12, "0");
  let text;
  if (planning) {
    text = JSON.stringify({ objective: "Validar nome do cadastro", files: ["form.js"],
      constraints: ["Preservar interface e testes"], acceptanceCriteria: ["Rejeitar vazio e espaços", "Aceitar Matemática"] });
  } else {
    if (!prompt.includes("Plano aprovado:") || prompt.includes("ORIGINAL_TASK_MARKER")) process.exit(34);
    const file = path.resolve("form.js");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("return true;", "return typeof name === 'string' && name.trim().length > 0;"));
    text = "feito";
  }
  if (scenario !== "codex-no-record") {
    const dir = path.join(process.env.CODEX_HOME || path.join(process.env.HOME, ".codex"), "sessions", "2026", "12", "18");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "rollout-2026-12-18T15-11-54-" + thread + ".jsonl"), [
      { type: "session_meta", payload: { id: thread, model_provider: "openai" } },
      { type: "turn_context", payload: { model: reported } },
      { type: "response_item", payload: { type: "message", content: [{ text: "PRIVATE_CONTENT_MARKER" }] } }
    ].map(entry => JSON.stringify(entry)).join("\n") + "\n");
    // Sibling the reader must never open.
    fs.writeFileSync(path.join(process.env.CODEX_HOME || path.join(process.env.HOME, ".codex"), "auth.json"), '{"tokens":"SECRET_MARKER"}');
  }
  emit({ type: "thread.started", thread_id: thread });
  emit({ type: "turn.started" });
  emit({ type: "item.completed", item: { id: "item_0", type: "agent_message", text, phase: "final_answer" } });
  emit({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
} else process.exit(14);
