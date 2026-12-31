"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

// Focused tests for the meta-harness information architecture: grouped main menu,
// honest integration status and the screen invariants at both mockup sizes.

test("main menu is mission-first with honest groups", async () => {
  const { mainMenu } = await import("../cli/extensions/omp/menu.mjs");
  const view = mainMenu({ state: { active: { mode: "maestro" }, pending: { files: ["a.js", "b.js"] },
    current: { planner: "claude/claude-haiku-5-5", executor: "claude/claude-haiku-5-5" } } });
  assert.equal(view.title, "Maestro");
  assert.match(view.lines.join("\n"), /Controle de missão · seus harnesses continuam sendo seus/);
  assert.match(view.lines.join("\n"), /Modelos: claude\/claude-haiku-5-5/);
  const headings = view.options.filter(entry => entry.heading).map(entry => entry.heading);
  assert.deepEqual(headings, ["Começar", "Harnesses", "Configuração"]);
  const labels = view.options.filter(entry => !entry.heading).map(entry => entry.label);
  assert.deepEqual(labels.slice(0, 4), ["Nova missão", "Continuar de onde parei", "Resultado pendente (2 arquivo(s))", "Tarefas anteriores"]);
  assert.equal(labels[4], "Desfazer última alteração aplicada", "undo stays within reach of the opening group");
  assert.ok(labels.indexOf("Integração") > labels.indexOf("Tarefas anteriores"), "harnesses come before configuration");
  assert.deepEqual(labels.slice(-4), ["Modelos", "Conta", "Modo", "Diagnóstico"]);
});

test("orchestrate mode keeps the conversation settings reachable and secondary", async () => {
  const { mainMenu } = await import("../cli/extensions/omp/menu.mjs");
  const view = mainMenu({ state: { active: { mode: "maestro" }, settings: { preference: "balanced" }, current: {} } });
  const labels = view.options.filter(entry => !entry.heading).map(entry => entry.label);
  assert.ok(labels.includes("Modelos desta conversa"));
  assert.ok(labels.includes("Desativar orquestração"));
  assert.equal(labels.includes("Modelos"), false, "conversation settings replace the global model picker");
});

test("grouped menu renders at 80x24 and 120x30; headings are never selectable", async () => {
  const { ask } = await import("../cli/extensions/omp/screen.mjs");
  let view, result, rows = 24;
  const ctx = { ui: { custom: factory => { view = factory({ requestRender() {}, size: () => ({ rows }) }, {}, {}, key => { result = key; }); } } };
  await ask(ctx, { title: "Maestro", lines: ["Controle de missão · seus harnesses continuam sendo seus"],
    options: [{ heading: "Começar" }, { key: "new", label: "Nova missão", desc: "Descreva o objetivo; o Maestro decide se vale orquestrar" },
      { heading: "Configuração" }, { key: "models", label: "Modelos" }, { key: "mode", label: "Modo" }] });
  const read = width => {
    const screen = view.render(width);
    assert.equal(screen.length, rows);
    assert.ok(screen.every(line => [...line.replace(/\x1b\[\d+m/g, "")].length <= width), "no line exceeds the columns");
    return screen.join("\n");
  };
  assert.match(read(80), /Começar[\s\S]+❯ Nova missão/);
  assert.doesNotMatch(read(80), /Descreva o objetivo/, "descriptions stay out of the narrow layout");
  rows = 30;
  assert.match(read(120), /Nova missão {2}(?:\x1b\[\d+m)?Descreva o objetivo/, "descriptions appear as a column at 120 columns");
  assert.match(read(120), /Configuração/);
  view.handleInput("\x1b[B"); // skips the "Configuração" heading
  assert.match(read(120), /❯ Modelos/);
  view.handleInput("\x1b[B");
  view.handleInput("\r");
  assert.equal(result, "mode");
});

test("enter on a hidden option shows visible feedback and never confirms", async () => {
  const { ask } = await import("../cli/extensions/omp/screen.mjs");
  let view, result;
  const ctx = { ui: { custom: factory => { view = factory({ requestRender() {}, size: () => ({ rows: 10 }) }, {}, {}, key => { result = key; }); } } };
  await ask(ctx, { scrollMenu: true, title: "Conversa", lines: Array.from({ length: 12 }, (_, i) => "Detalhe " + i),
    options: [{ key: "yes", label: "Usar sugestão" }, { key: "cancel", label: "Cancelar" }] });
  const read = () => view.render(80).join("\n");
  read(); // first paint settles the scroll window
  view.handleInput("\x1b[5~"); // scrolls away from the selected option
  assert.doesNotMatch(read(), /❯ Usar sugestão/);
  view.handleInput("\r");
  assert.equal(result, undefined, "a hidden option is never confirmed");
  const after = read();
  assert.match(after, /Opção fora da tela/, "the feedback is visible text, not a silent no-op");
  assert.match(after, /❯ Usar sugestão/, "the view follows the cursor back");
  view.handleInput("\x1b[B");
  assert.doesNotMatch(read(), /Opção fora da tela/);
  view.handleInput("\r");
  assert.equal(result, "cancel");
});

test("NO_COLOR removes ANSI colour; information is never colour-only", async () => {
  const { ask, colorDiff } = await import("../cli/extensions/omp/screen.mjs");
  process.env.NO_COLOR = "1";
  try {
    let view;
    const ctx = { ui: { custom: factory => new Promise(resolve => { view = factory({ requestRender() {}, size: () => ({ rows: 20, columns: 80 }) }, {}, {}, resolve); }) } };
    const patch = "diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-old\n+new\n";
    const picked = ask(ctx, { title: "Pronto", lines: ["✖ falhou"], options: [{ key: "apply", label: "Aplicar" },
      { key: "view", label: "Ver diff" }, { key: "discard", label: "Descartar" }], body: colorDiff(patch) });
    const text = () => view.render(80).join("\n");
    assert.doesNotMatch(text(), /\x1b\[/, "no escape sequences with NO_COLOR");
    assert.match(text(), /❯ Aplicar/, "focus stays visible without colour");
    assert.match(text(), /✖ falhou/, "status icons carry the meaning without colour");
    view.handleInput("\x1b[B"); view.handleInput("\r");
    assert.match(text(), /\+new/, "diff signs survive without colour");
    assert.doesNotMatch(text(), /\x1b\[/);
    view.handleInput("\x1b"); // back to the menu, cursor on "Ver diff"
    view.handleInput("\x1b[B"); view.handleInput("\r");
    assert.equal(await picked, "discard");
  } finally { delete process.env.NO_COLOR; }
});

test("without a custom UI the same decisions survive through select/confirm", async () => {
  const { ask } = await import("../cli/extensions/omp/screen.mjs");
  const calls = [];
  const answers = ["Ver diff", "Aplicar"];
  const ctx = { ui: {
    select: async (title, options) => { calls.push(["select", title, options]); return answers.shift(); },
    confirm: async (title, body) => { calls.push(["confirm", title, body]); return true; } } };
  const picked = await ask(ctx, { title: "Pronto", lines: ["2 arquivo(s) alterado(s)"],
    options: [{ key: "apply", label: "Aplicar" }, { heading: "Decisão" }, { key: "view", label: "Ver diff" }], body: ["+linha"] });
  assert.equal(picked, "apply", "the diff opens and the next choice still resolves");
  const [first] = calls;
  assert.match(first[1], /Decisão:/, "group headings reach the legacy title");
  assert.deepEqual(first[2], ["Aplicar", "Ver diff"], "headings stay out of the selectable list");
  assert.equal(calls[1][0], "confirm", "viewing the body uses the confirm fallback");
  assert.match(calls[1][2], /\+linha/, "the body is readable without ANSI");
});

test("integration screen reports levels honestly and never claims governed or goal-integrated", async () => {
  const { integrationView } = await import("../cli/extensions/omp/menu.mjs");
  const screens = [];
  const ctx = { cwd: "/tmp", ui: { select: async (title, options) => { screens.push({ title, options }); return "Voltar"; }, notify() {} } };
  const catalog = async args => args[0] === "integration" ? { hosts: [
      { id: "claude", name: "Claude Code", installed: true, version: "2.1.325", level: "portable", detail: "hooks-not-configured", supported: true },
      { id: "codex", name: "Codex", installed: false, version: null, level: "portable", detail: null, supported: false }],
    summary: { governed: 0, goalIntegrated: 0 }, checkedAt: "2026-12-29T12:00:00.000Z" } : {};
  await integrationView(ctx, catalog);
  const text = screens[0].title;
  assert.match(text, /Estado: 0 governed · 0 goal-integrated/);
  assert.match(text, /Claude Code 2\.1\.325\s+Portable · hooks disponíveis/);
  assert.match(text, /Codex\s+não detectado/);
  assert.match(text, /não substitui o harness/);
  assert.doesNotMatch(text, /Governed/, "a portable host is never promoted on screen");
  assert.doesNotMatch(text, /\/home\/|\.claude\/settings/, "no host paths leak");
  assert.deepEqual(screens[0].options,
    ["Instalar integração no Claude Code (dry-run)", "Ver status / rollback", "Usar CLI standalone (headless/CI)", "Voltar"]);
});

test("integration dry-run reports the plan without touching the host", async () => {
  const { integrationView } = await import("../cli/extensions/omp/menu.mjs");
  const screens = [];
  const answers = ["Instalar integração no Claude Code (dry-run)", "Voltar"];
  const ctx = { cwd: "/tmp", ui: { select: async (title, options) => { screens.push({ title, options }); return answers.shift(); }, notify() {} } };
  const catalog = async args => args[0] === "integration" ? { hosts: [
      { id: "claude", name: "Claude Code", installed: true, version: "2.1", level: "portable", detail: "hooks-not-configured", supported: true }],
    summary: { governed: 0, goalIntegrated: 0 }, checkedAt: "2026-12-29T12:00:00.000Z" }
    : args[0] === "integration-plan" ? { host: "claude", action: "installed", changed: true, dryRun: true, note: null } : {};
  await integrationView(ctx, catalog);
  const text = screens[1].title;
  assert.match(text, /Dry-run · Claude Code/);
  assert.match(text, /Nada foi alterado/);
  assert.match(text, /rollback claude/);
  assert.doesNotMatch(text, /\/home\/|\.claude\//, "the plan never prints the host config path");
});
