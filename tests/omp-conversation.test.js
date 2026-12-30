"use strict";
const { describe, it: test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openUi } = require("./fixtures/omp-ui");
const { isolationTool } = require("../runtime/verification/session-command");
const O = { skip: process.platform === "win32", timeout: 90000 };

// Each case has its own project, home and processes, so they can run side by side.
describe("conversation in the OMP", { concurrency: 5 }, () => {
test("first task: authorise once, decide once; the plan does not stop the flow", O, async t => {
  const s = await openUi(t);
  await s.say("corrigir cadastro TASK_MARKER", "Sim", "Aplicar");
  assert.equal(s.dialogs.length, 2);
  assert.match(s.dialogs[0].title, /Usar claude-haiku-5-5 nesta sessão/);
  assert.match(s.dialogs[1].title, /testes do projeto passaram[\s\S]*form\.js \+1 -1/);
  assert.match(s.read("form.js"), /trim\(\)/);
  assert.match(s.last(), /^✔ Aplicado no projeto: form\.js/);
  assert.match(s.last(), /reversão disponível/);
  assert.ok(s.messages.every(m => m.message.excludeFromContext === true && m.options.triggerTurn === false));
  assert.doesNotMatch(JSON.stringify(s.messages), /TASK_MARKER/);
  assert.equal(s.f.git("log", "--oneline").split("\n").length, 1, "nothing is committed on the user's branch");
  assert.equal(s.f.git("diff", "--cached", "--name-only"), "", "nothing is staged");
  assert.equal(s.branches(), "", "finished sessions leave no branch behind");
  assert.ok(s.widgets.some(rows => rows?.[0]?.includes("editando form.js")), "live activity");
  // Without isolation the plan is shown in a confirmation instead.
  if (isolationTool()) assert.ok(s.widgets.some(rows => /Plano: Validar nome/.test(rows?.[1] || "")), "plan visible without stopping");
});
test("a second task on the same file continues from the applied, uncommitted result", O, async t => {
  const s = await openUi(t);
  await s.say("corrigir cadastro", "Sim", "Aplicar");
  await s.say("agora mais um detalhe", "Aplicar");
  assert.equal(s.dialogs.length, 3, "one decision only");
  assert.match(s.read("form.js"), /trim\(\)[\s\S]*\/\/ ajuste/);
  assert.match(s.read("view.html"), /local uncommitted/, "the user's own edits survive");
  assert.match(s.prompts(), /Contexto recente[\s\S]*Pedido: corrigir cadastro \| Arquivos: form\.js \| Resultado: aplicado no projeto/);
});
test("a file the user edits during the task is never overwritten; the result is kept", O, async t => {
  const s = await openUi(t);
  await s.say("corrigir cadastro", "Sim", ({ f }) => { fs.appendFileSync(path.join(f.root, "form.js"), "// minha edição\n"); return "Aplicar"; });
  assert.match(s.read("form.js"), /return true[\s\S]*minha edição/);
  assert.match(s.last(), /Você alterou os mesmos arquivos/);
  assert.notEqual(s.branches(), "");
  await s.say("", "Resultado pendente", "Descartar");
  assert.equal(s.branches(), "");
  assert.match(s.last(), /descartado/);
});
test("a question asked while a result waits for a decision does not lose it", O, async t => {
  const s = await openUi(t);
  await s.say("corrigir cadastro", "Sim", "Pedir ajuste");
  await s.until(() => /resultado pendente/.test(s.status.at(-1)));
  await s.say("onde validName é usada?");
  await s.say("", "Resultado pendente", "Aplicar");
  assert.match(s.read("form.js"), /trim\(\)/);
  assert.equal(s.branches(), "");
});
test("asking for an adjustment continues the pending result; the project only gets the final version", O, async t => {
  const s = await openUi(t);
  await s.say("corrigir cadastro", "Sim", "Pedir ajuste");
  assert.match(s.read("form.js"), /return true/);
  await s.until(() => /resultado pendente/.test(s.status.at(-1)));
  await s.say("ajuste o detalhe", "Aplicar");
  assert.match(s.read("form.js"), /trim\(\)[\s\S]*\/\/ ajuste/);
  assert.equal(s.branches(), "");
});
test("a question is answered with one call and changes nothing", O, async t => {
  const s = await openUi(t);
  const before = s.f.git("status", "--porcelain");
  await s.say("onde validName é usada?", "Sim");
  assert.deepEqual(s.calls(), ["plan"]);
  assert.equal(s.dialogs.length, 1);
  assert.match(s.last(), /\*\*validName\*\* é usada em `form\.js`/);
  assert.equal(s.f.git("status", "--porcelain"), before);
  assert.equal(s.branches(), "");
});
test("new files are created and applied; undo restores the project byte for byte", O, async t => {
  const s = await openUi(t);
  const before = s.read("form.js");
  await s.say("criar helper", "Sim", "Aplicar");
  assert.match(s.read("lib/helper.js"), /helper/);
  await s.say("agora outro ajuste no helper", "Aplicar"); // lib/helper.js is still untracked in the project
  assert.match(s.read("lib/helper.js"), /helper = 1/);
  await s.say("", "Desfazer", "Desfazer");
  assert.match(s.read("lib/helper.js"), /helper = 0/);
  const one = await openUi(t);
  await one.say("criar helper", "Sim", "Aplicar");
  await one.say("", "Desfazer", "Desfazer");
  assert.equal(one.read("form.js"), before);
  assert.equal(one.exists("lib/helper.js"), false);
  await one.say("", "Desfazer", "Desfazer");
  assert.match(one.notes.at(-1)[0], /Não há alteração/);
});

test("catalog undo keeps working for a legacy applied record with a conversation key", O, async t => {
  const s = await openUi(t);
  await s.say("criar helper", "Sim", "Aplicar");
  const key = require("../runtime/interaction/orchestration-settings").conversationKey(s.f.root, "omp", "fixture-chat");
  const run = (...args) => require("node:child_process").spawnSync(process.execPath, [require("node:path").resolve(__dirname, "../cli/extensions/omp/catalog.cjs"), ...args], { cwd: s.f.root, env: s.env, encoding: "utf8" });
  assert.notEqual(run("undo", key).status, 0, "undo needs the application that was shown");
  const result = run("undo", key, JSON.parse(run("last-apply", key).stdout).id);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /"files":\["form\.js","lib\/helper\.js"\]/);
  assert.equal(s.exists("lib/helper.js"), false);
  const history = JSON.parse(s.read(".orquestrador/runtime/conversation.json"));
  assert.equal(history.turns.at(-1).outcome, "undone", "the classic history that applied it knows it was undone");
});

test("the models confirmed on screen are the ones that run, even if another window changes the profile", O, async t => {
  const model = name => ({ provider: "claude", model: name });
  const mine = { version: 2, id: "mine", planner: model("claude-haiku-5-5"), executor: model("claude-haiku-5-5") };
  const other = { ...mine, id: "other", planner: { provider: "codex", model: "gpt-other" } };
  const save = (f, profile) => fs.writeFileSync(path.join(f.home, ".orquestrador/profiles", profile.id + ".json"), JSON.stringify(profile));
  const s = await openUi(t, { profile: mine });
  await s.say("corrigir cadastro", ({ f }) => {
    save(f, other);
    fs.writeFileSync(path.join(f.home, ".orquestrador/interaction-state.json"), JSON.stringify({ profile: "other", mode: "maestro" }));
    return "Sim";
  }, "Aplicar");
  assert.match(s.read("form.js"), /trim\(\)/);
  const edited = await openUi(t, { profile: mine });
  await edited.say("corrigir cadastro", ({ f }) => { save(f, { ...mine, executor: model("claude-opus-5-6") }); return "Sim"; });
  assert.match(edited.last(), /PROFILE_CHANGED/);
  assert.deepEqual(edited.calls().filter(Boolean), [], "no model was called");
});

test("files outside the plan are refused and nothing is offered", O, async t => {
  const s = await openUi(t, { scenario: "claude-stray" });
  await s.say("corrigir cadastro", "Sim");
  assert.match(s.last(), /arquivos fora do plano[\s\S]*SESSION_SCOPE_VIOLATION/);
  assert.equal(s.exists("stray.js"), false);
  assert.equal(s.branches(), "");
});
test("tests change only when asked, after showing the plan, and the result says so", O, async t => {
  const s = await openUi(t);
  await s.say("adicionar teste do cadastro", "Sim", "Executar", "Aplicar");
  assert.match(s.dialogs[1].title, /test\/extra\.test\.js \(novo\)[\s\S]*testes serão alterados/);
  assert.match(s.dialogs[2].title, /não são prova independente/);
  assert.ok(s.exists("test/extra.test.js"));
});
test("a large request runs in steps and ends in a single decision", O, async t => {
  const s = await openUi(t);
  await s.say("fazer tudo em passos", "Sim", "Executar", "Aplicar");
  assert.deepEqual(s.calls(), ["plan", "implement", "implement"]);
  assert.match(s.dialogs[1].title, /1\. Criar helper[\s\S]*2\. Validar nome/);
  assert.ok(s.widgets.some(rows => /Passo 2\/2/.test(rows?.[0] || "")));
  assert.match(s.read("form.js"), /trim\(\)/);
  assert.ok(s.exists("lib/helper.js"));
});
test("failed tests offer a fix that continues the edit with the test output", O, async t => {
  const s = await openUi(t, { scenario: "claude-fail-first" });
  await s.say("corrigir cadastro", "Sim", "Tentar corrigir", "Aplicar");
  assert.match(s.dialogs[1].title, /os testes falharam/);
  assert.ok(!s.dialogs[1].options.some(label => /Aplicar/.test(label)));
  assert.match(s.prompts(), /os testes falharam\. Corrija a causa no código; os testes estão certos[^\n]*\n[\s\S]*Matemática[\s\S]*Pedido: corrigir cadastro\n/);
  assert.match(s.read("form.js"), /trim\(\)/);
  assert.match(s.last(), /testes passaram/);
  assert.equal(s.branches(), "");
});
test("a correction can never rewrite the tests the user did not mention", O, async t => {
  const s = await openUi(t, { scenario: "claude-fail-first", env: { SHIM_CHEAT: "1" } }); // the planner lists a test file while correcting
  await s.say("corrigir cadastro", "Sim", "Tentar corrigir", "Aplicar");
  assert.equal(s.exists("test/extra.test.js"), false);
  assert.match(s.last(), /testes passaram/);
});
test("the correction cycle stops on a repeated failure and never applies by itself", O, async t => {
  const s = await openUi(t, { scenario: "claude-fail-always", mode: "goal" });
  await s.say("corrigir cadastro", "Sim", "Descartar");
  const implemented = s.calls().filter(c => c === "implement").length;
  assert.ok(implemented >= 1 && implemented <= 3, String(implemented));
  assert.match(s.read("form.js"), /return true/);
  assert.equal(s.branches(), "");
});
test("an unavailable account offers the others and continues the same task", O, async t => {
  const role = { provider: "claude", model: "claude-haiku-5-5", account: "claude:empty" };
  const s = await openUi(t, { profile: { version: 2, id: "conta", planner: role, executor: role } });
  await s.say("corrigir cadastro", "Sim", "claude:work", "Aplicar");
  assert.deepEqual(s.dialogs[1].options, ["claude:work", "claude:spare"]);
  assert.match(s.read("form.js"), /trim\(\)/);
  await s.until(() => /conta claude:work/.test(s.status.at(-1)));
  assert.match(fs.readFileSync(path.join(s.f.home, ".orquestrador/profiles/conta.json"), "utf8"), /claude:empty/, "the saved profile is not rewritten");
  const declined = await openUi(t, { profile: { version: 2, id: "conta", planner: role, executor: role } });
  await declined.say("corrigir cadastro", "Sim", undefined);
  assert.match(declined.last(), /sem cota[\s\S]*ACCOUNT_EXHAUSTED/);
  assert.deepEqual(declined.calls(), []);
});
test("Esc cancels: the harness process ends and the project is untouched", O, async t => {
  const s = await openUi(t, { scenario: "claude-slow" });
  const running = s.say("corrigir cadastro", "Sim");
  const pidFile = path.join(s.f.home, "executor.pid");
  for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise(r => setTimeout(r, 100));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  const kept = s.hooks.get("input")({ text: "próxima ideia", source: "interactive" }, s.ctx);
  assert.equal(kept.handled, true);
  assert.deepEqual(s.notes.at(-2), ["editor", "próxima ideia"], "text typed meanwhile is not lost");
  assert.deepEqual(s.key("\x1b"), { consume: true });
  await running;
  for (let i = 0; i < 40; i++) { try { process.kill(pid, 0); } catch { break; } await new Promise(r => setTimeout(r, 100)); }
  assert.throws(() => process.kill(pid, 0));
  assert.match(s.last(), /Tarefa cancelada/);
  assert.match(s.read("form.js"), /return true/);
  assert.equal(s.branches(), "");
});

test("cancel while a clarification dialog is open never sends a user-valid answer", O, async t => {
  const s = await openUi(t, { mode: "orchestrate" });
  let asked;
  const question = new Promise(resolve => { asked = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  s.ctx.ui.input = async () => { asked(); await gate; return "Validar nome CLARIFICATION_MARKER"; };
  const running = s.say("pedido ambíguo", "Usar perfil atual");
  await question;
  s.commands.get("maestro-cancel")(undefined, s.ctx);
  release(undefined);
  await running;
  assert.match(s.last(), /Tarefa cancelada/);
  assert.equal(s.read("form.js"), "exports.validName = function(name) { return true; };\n");
});
test("plan mode shows the plan and changes nothing; plain OMP mode is left alone", O, async t => {
  const s = await openUi(t, { mode: "plan" });
  await s.say("corrigir cadastro", "Sim", "Fechar");
  assert.match(s.dialogs[1].title, /Plano pronto[\s\S]*form\.js/);
  assert.deepEqual(s.calls(), ["plan"]);
  const input = text => s.hooks.get("input")({ text, source: "interactive" }, s.ctx);
  assert.deepEqual(input("corrigir"), { text: "/maestro corrigir" });
  for (const text of ["/model", "!ls", "$ x", "  "]) assert.equal(input(text), undefined, text);
  await s.say("", "Modo", "Usar o OMP puro");
  assert.equal(input("corrigir"), undefined);
});
test("the menu switches models and account; changing models asks for authorisation again", O, async t => {
  const s = await openUi(t);
  await s.say("onde fica?", "Sim");
  await s.say("", "Modelos", "Equilibrado");
  assert.match(s.status.at(-1), /claude-sonnet-5-5 \+ claude-haiku-5-5/);
  await s.say("", "Conta", "claude:spare");
  assert.match(s.status.at(-1), /conta claude:spare/);
  const count = s.dialogs.length;
  await s.say("onde fica?", "Sim");
  assert.equal(s.dialogs.length, count + 1);
  await s.say("", "Modelos", "Personalizar", "claude", "claude-haiku-5-5", "claude", "claude-haiku-5-5", "(nenhum)", "meu");
  assert.ok(fs.existsSync(path.join(s.f.home, ".orquestrador/profiles/meu.json")));
});
test("a project without tests says so and is never called verified", O, async t => {
  const s = await openUi(t);
  fs.writeFileSync(path.join(s.f.root, "package.json"), JSON.stringify({ private: true }));
  await s.say("corrigir cadastro", "Sim", "Aplicar");
  assert.match(s.dialogs[1].title, /Sem testes: confira o diff/);
  assert.match(s.last(), /sem testes/);
  const goal = await openUi(t, { mode: "goal" });
  fs.writeFileSync(path.join(goal.f.root, "package.json"), JSON.stringify({ private: true }));
  await goal.say("corrigir cadastro", "Sim", "Aplicar");
  assert.equal(goal.calls().filter(c => c === "implement").length, 1, "no quota spent repeating what cannot be proven");
});
test("credentials and nested repositories never reach the working copy", O, async t => {
  const s = await openUi(t);
  fs.writeFileSync(path.join(s.f.root, ".env"), "TOKEN=abc");
  let copy;
  await s.say("corrigir cadastro", "Sim", ({ f }) => { copy = JSON.parse(fs.readFileSync(path.join(f.root, ".orquestrador/runtime/pending.json"), "utf8")).workspace; assert.equal(fs.existsSync(path.join(copy, ".env")), false); return "Descartar"; });
  assert.ok(copy && !fs.existsSync(copy));
});

test("Nova missão asks the objective in the menu before anything runs", O, async t => {
  const s = await openUi(t);
  await s.say("", "Nova missão", "corrigir cadastro TASK_MARKER", "Sim", "Aplicar");
  assert.ok(s.dialogs.some(dialog => /Usar claude-haiku-5-5 nesta sessão/.test(dialog.title)), "the mission goes through the normal authorisation");
  assert.match(s.read("form.js"), /trim\(\)/);
  assert.doesNotMatch(JSON.stringify(s.messages), /TASK_MARKER/);
});
});
