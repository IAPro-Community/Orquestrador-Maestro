"use strict";
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openUi } = require("./fixtures/omp-ui");
const options = { skip: process.platform === "win32", timeout: 90000 };

describe("OMP orchestration", { concurrency: 3 }, () => {
  it("discovers roles for one task only and cancels without launching a worker", options, async t => {
    const s = await openUi(t, { confirmPlans: false });
    // This fixture has an unmanaged CLI login, so the automatic suggestion may include Claude.
    fs.writeFileSync(path.join(s.f.tmp, "bin", "nexus"), "#!/usr/bin/env node\nconsole.log(process.argv[2] === 'version' ? 'IAPro Nexus 1.4.0' : '[]');\n");
    await s.say("", "Modo", "Orquestrar", "Ativar nesta conversa");
    const dir = path.join(s.f.home, ".orquestrador");
    const before = fs.readFileSync(path.join(dir, "interaction-state.json"), "utf8");
    assert.equal(JSON.parse(before).mode, "maestro");
    await s.say("corrigir cadastro", "Mudar preferência", "Profundo", "Cancelar");
    assert.match(s.dialogs.at(-1).title, /claude\/claude-opus-5-6/);
    assert.equal(s.children.length, 0);
    assert.deepEqual(s.calls(), []);
    assert.deepEqual(s.notes.at(-1), ["editor", "corrigir cadastro"]);
    await s.say("corrigir @form.js", "Usar sugestão", "Cancelar");
    assert.match(s.dialogs.at(-1).title, /Revise o plano/);
    assert.deepEqual(s.calls(), ["plan"]);
    assert.equal(fs.readFileSync(path.join(dir, "interaction-state.json"), "utf8"), before);
    assert.deepEqual(fs.readdirSync(path.join(dir, "profiles")), []);
    assert.equal(s.branches(), "");
  });

  it("pins the approved account and requests permission for replanning and for each edit", options, async t => {
    const s = await openUi(t, { mode: "orchestrate", scenario: "claude-fail-first", accounts: { claude: "claude:work" } });
    await s.say("corrigir cadastro", "Usar perfil atual", "Executar", "Ver falha", "Replanejar", "Executar", "Aplicar");
    assert.match(s.dialogs[0].title, /claude\/claude-haiku-5-5 @claude:work/);
    assert.deepEqual(s.calls(), ["plan", "implement", "plan", "implement"], JSON.stringify(s.notes));
    assert.equal(s.dialogs.filter(d => /Revise o plano/.test(d.title)).length, 2);
    assert.match(s.dialogs.find(d => d.body)?.body || "", /Matemática/);
    assert.match(s.prompts(), /Matemática/);
    assert.deepEqual(fs.readFileSync(path.join(s.f.home, "claude-profiles.log"), "utf8").trim().split("\n"), Array(4).fill("claude:work"));
    assert.match(s.read("form.js"), /trim\(\)/);
    assert.match(s.last(), /testes passaram/);
    assert.ok(s.messages.every(m => m.message.excludeFromContext && !m.options.triggerTurn));
    assert.equal(s.branches(), "");
  });

  it("answers the planner in the same worker without exposing the clarification to the host", options, async t => {
    const s = await openUi(t, { mode: "orchestrate" });
    const questions = [];
    s.ctx.ui.input = async question => { questions.push(question); return "Validar nome CLARIFICATION_MARKER"; };
    await s.say("pedido ambíguo", "Usar perfil atual", "Executar", "Aplicar");
    assert.equal(questions.length, 1);
    assert.equal(s.children.length, 1);
    assert.deepEqual(s.calls(), ["plan", "plan", "implement"]);
    assert.match(s.prompts(), /CLARIFICATION_MARKER/);
    assert.doesNotMatch(JSON.stringify(s.messages), /CLARIFICATION_MARKER/);
    assert.match(s.read("form.js"), /trim\(\)/);
  });

  it("stops before execution if the user dismisses a clarification", options, async t => {
    const s = await openUi(t, { mode: "orchestrate" });
    await s.say("pedido ambíguo", "Usar perfil atual");
    assert.deepEqual(s.calls(), ["plan"]);
    assert.match(s.last(), /CLARIFICATION_REQUIRED/);
    assert.equal(s.branches(), "");
  });

  it("never applies a failed attempt after a declined replan", options, async t => {
    const s = await openUi(t, { mode: "orchestrate", scenario: "claude-fail-always" });
    await s.say("corrigir cadastro", "Usar perfil atual", "Executar", "Parar");
    assert.deepEqual(s.calls(), ["plan", "implement"]);
    assert.match(s.last(), /CONTINUATION_NOT_APPROVED/);
    assert.match(s.read("form.js"), /return true/);
    assert.equal(s.branches(), "");
  });
});

describe("Orchestration belongs to the conversation", () => {
  it("saves roles only in this chat, resets permissions on switch and restores choices on resume", options, async t => {
    const s = await openUi(t);
    const file = path.join(s.f.home, ".orquestrador", "interaction-state.json");
    const original = fs.readFileSync(file, "utf8");
    s.answers.push("Planejador ·", "claude", "claude-opus", "Executor ·", "claude", "claude-haiku",
      "Revisor ·", "claude", "claude-sonnet", "Sempre", "Ativar nesta conversa");
    await s.commands.get("orquestrar")("", s.ctx);
    assert.match(s.status.at(-1), /Orquestrar.*opus.*haiku.*sonnet/, JSON.stringify(s.notes));
    assert.equal(s.children.length, 0);
    await s.say("validar cadastro", "Usar sugestão", "Executar", "Aplicar");
    assert.deepEqual(s.calls(), ["plan", "implement", "review"], JSON.stringify(s.notes));
    const change = async id => {
      s.ctx.sessionManager.getSessionId = () => id;
      await s.hooks.get("session_switch")({}, s.ctx);
    };
    await change("second-chat");
    assert.doesNotMatch(s.status.at(-1), /Orquestrar|opus/);
    await s.say("ajuste o texto em @form.js", "Sim", "Descartar");
    assert.deepEqual(s.calls(), ["plan", "implement", "review", "implement"]);
    await change("fixture-chat");
    assert.match(s.status.at(-1), /Orquestrar.*opus.*haiku.*sonnet/);
    await s.say("", "Desativar orquestração");
    assert.doesNotMatch(s.status.at(-1), /Orquestrar|opus/);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  });

  it("a partial draft can be cancelled, and changing only this request does not change later routing", options, async t => {
    const s = await openUi(t, { mode: "orchestrate" });
    await s.say("", "Modelos desta conversa", "Prioridade", "Econômico", "Cancelar");
    await s.say("validar nome", "Ajustar modelos", "Planejador ·", "claude", "claude-sonnet", "Conferir seleção", "Cancelar");
    assert.match(s.dialogs.at(-1).title, /só neste pedido[\s\S]*sonnet.*fixado manualmente/);
    await s.say("validar nome", "Cancelar");
    assert.match(s.dialogs.at(-1).title, /opus/);
    assert.doesNotMatch(s.dialogs.at(-1).title, /sonnet|fixado manualmente/);
    assert.equal(s.children.length, 0);
  });

  it("isolates pending edits and recent requests from other chats and the ordinary mode", options, async t => {
    const s = await openUi(t, { mode: "orchestrate" });
    await s.say("validar nome PRIVATE_CHAT_MARKER", "Usar perfil atual", "Executar", undefined);
    await s.until(() => /resultado pendente/.test(s.status.at(-1)));
    s.ctx.sessionManager.getSessionId = () => "second";
    await s.hooks.get("session_switch")({}, s.ctx);
    assert.doesNotMatch(s.status.at(-1), /pendente|Orquestrar/);
    await s.say("onde fica o cadastro?", "Sim");
    assert.doesNotMatch(s.prompts().split("=====")[1], /PRIVATE_CHAT_MARKER/);
    await s.say("", "Modo", "Orquestrar", "Ativar nesta conversa");
    assert.doesNotMatch(s.status.at(-1), /pendente/);
    s.ctx.sessionManager.getSessionId = () => "fixture-chat";
    await s.hooks.get("session_switch")({}, s.ctx);
    assert.match(s.status.at(-1), /Orquestrar.*pendente/);
    await s.say("", "Resultado pendente", "Descartar");
    assert.equal(s.branches(), "");
    assert.match(s.read("form.js"), /return true/);
  });
});

describe("chat configuration", () => {
  it("previews a task with draft roles without saving it or running a model", options, async t => {
    const s = await openUi(t);
    s.answers.push("Simular", "Migrar autenticação", "Voltar", "Cancelar");
    await s.commands.get("orquestrar")("", s.ctx);
    assert.match(s.dialogs[1].title, /Prévia.*[\s\S]*autenticação[\s\S]*opus[\s\S]*haiku/);
    assert.equal(s.children.length, 0);
    assert.equal(fs.existsSync(path.join(s.f.home, ".orquestrador", "orchestration")), false);
    assert.doesNotMatch(s.status.at(-1), /Orquestrar/);
  });

  it("does not preselect an alternative when a pinned role is missing", options, async t => {
    const s = await openUi(t);
    const { conversationKey, saveSettings } = require("../runtime/interaction/orchestration-settings");
    saveSettings(conversationKey(s.f.root, "omp", "fixture-chat"), {
      preference: "balanced", planner: { provider: "claude", model: "claude-absent" }
    }, path.join(s.f.home, ".orquestrador"));
    await s.say("validar nome", ({ options }) => options[0]);
    assert.match(s.dialogs[0].title, /planejador fixado/);
    assert.match(s.dialogs[0].options[0], /Cancelar/);
    assert.equal(s.children.length, 0);
    assert.deepEqual(s.notes.at(-1), ["editor", "validar nome"]);
  });

  it("blocks a corrupt chat configuration until explicitly reset, without changing native mode", options, async t => {
    const s = await openUi(t, { mode: "native" });
    const { conversationKey } = require("../runtime/interaction/orchestration-settings");
    const dir = path.join(s.f.home, ".orquestrador", "orchestration");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, conversationKey(s.f.root, "omp", "fixture-chat") + ".json"), "{");
    await s.hooks.get("session_start")({}, s.ctx);
    await s.say("validar pedido");
    assert.match(s.notes.at(-1)[0], /inválida/);
    assert.equal(s.children.length, 0);
    s.answers.push("Desativar nesta conversa");
    await s.commands.get("orquestrar")("", s.ctx);
    assert.match(s.status.at(-1), /OMP puro/);
    assert.equal(s.hooks.get("input")({ text: "oi", source: "interactive" }, s.ctx), undefined);
  });
});
