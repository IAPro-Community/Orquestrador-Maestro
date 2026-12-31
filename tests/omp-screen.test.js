"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { activityOf, createActivityTracker } = require("../runtime/interaction/activity");

test("keys: legacy and kitty encodings, releases ignored", async () => {
  const { parseKey } = await import("../cli/extensions/omp/screen.mjs");
  const cases = { "\x1b": "escape", "\x1b[27u": "escape", "\x1b[27;1u": "escape", "\r": "enter", "\x1b[13u": "enter", "\x1b[A": "up", "\x1bOB": "down", "\x1b[1;1A": "up", "\x1b[6~": "pagedown", "q": "q" };
  for (const [raw, key] of Object.entries(cases)) assert.equal(parseKey(raw), key, JSON.stringify(raw));
  assert.equal(parseKey("\x1b[1;1:3A"), null);
  assert.equal(parseKey("texto colado"), null);
});
test("decision screen: move, open the diff, scroll, go back, choose", async () => {
  const { ask, colorDiff } = await import("../cli/extensions/omp/screen.mjs");
  const ambient = process.env.NO_COLOR; // the colour expectation below is pinned; restore NO_COLOR after
  delete process.env.NO_COLOR;
  const patch = "diff --git a/x.js b/x.js\nindex 1..2 100644\n--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-old\n+new\x1b[2J\n" + "+line\n".repeat(60);
  let view;
  const ctx = { ui: { custom: factory => new Promise(resolve => { view = factory({ requestRender() {}, size: () => ({ rows: 20, columns: 80 }) }, {}, {}, resolve); }) } };
  const picked = ask(ctx, { title: "Pronto", options: [{ key: "apply", label: "Aplicar" }, { key: "view", label: "Ver diff" }, { key: "discard", label: "Descartar" }], body: colorDiff(patch) });
  const text = () => view.render(80).join("\n");
  assert.match(text(), /❯ Aplicar/);
  view.handleInput("\x1b[B"); view.handleInput("\r");
  assert.match(text(), /\x1b\[32m\+new/);
  assert.doesNotMatch(text(), /\x1b\[2J|index 1/, "terminal control in a diff is neutralised");
  const first = text(); view.handleInput("\x1b[6~"); assert.notEqual(text(), first);
  view.handleInput("\x1b"); assert.match(text(), /❯ Ver diff/);
  view.handleInput("\x1b[B"); view.handleInput("\r");
  assert.equal(await picked, "discard");
  if (ambient !== undefined) process.env.NO_COLOR = ambient;
});
test("decision screen fills the terminal and never exceeds its width", async () => {
  const { ask, wrap } = await import("../cli/extensions/omp/screen.mjs");
  let view;
  const ctx = { ui: { custom: factory => new Promise(resolve => { view = factory({ requestRender() {}, size: () => ({ rows: 24, columns: 40 }) }, {}, {}, resolve); }) } };
  const long = "uma frase longa que precisa continuar na linha de baixo sem cortar";
  ask(ctx, { title: "Pronto", lines: [long], options: [{ key: "view", label: "Ver diff" }], body: ["\x1b[32m+" + "x".repeat(100) + "\x1b[0m"] });
  const plain = () => view.render(40).map(line => line.replace(/\x1b\[\d+m/g, ""));
  const check = rows => { assert.equal(rows.length, 24); assert.ok(rows.every(row => [...row].length <= 40)); };
  check(plain()); assert.match(plain()[0], /Pronto/);
  assert.equal(wrap(long, 38).join(""), long);
  view.handleInput("\r"); check(plain());
  assert.equal(plain().join("").match(/x/g).length, 100, "a long diff row is wrapped, not cut");
});
test("activity: tool and project path only, for every harness", () => {
  const w = "/w";
  const claude = (name, input) => ({ type: "assistant", message: { content: [{ type: "text", text: "SECRET" }, { type: "tool_use", name, input }] } });
  assert.equal(activityOf(claude("Read", { file_path: "/w/a.js" }), w), "lendo a.js");
  assert.equal(activityOf(claude("Edit", { file_path: "/w/src/a.js" }), w), "editando src/a.js");
  assert.equal(activityOf(claude("Read", { file_path: "/etc/passwd" }), w), "lendo arquivos", "paths outside the task are not shown");
  assert.equal(activityOf(claude("Bash", { command: "echo SECRET" }), w), "executando um comando");
  assert.equal(activityOf({ type: "item.started", item: { type: "command_execution", command: "SECRET" } }, w), "executando um comando");
  assert.equal(activityOf({ type: "item.completed", item: { type: "file_change", changes: [{ path: "/w/b.js" }] } }, w), "editando b.js");
  assert.equal(activityOf({ type: "tool_use", part: { tool: "edit", state: { input: { filePath: "/w/c.js" } } } }, w), "editando c.js");
  assert.equal(activityOf({ type: "assistant", message: { content: [{ type: "text", text: "SECRET" }] } }, w), null);
  const seen = []; let now = 0;
  const tracker = createActivityTracker(text => seen.push(text), { now: () => now });
  tracker.workspace(w);
  const line = JSON.stringify(claude("Read", { file_path: "/w/a.js" })) + "\n";
  tracker.push(line.slice(0, 20)); tracker.push(line.slice(20)); tracker.push(line);
  tracker.push(JSON.stringify(claude("Edit", { file_path: "/w/a.js" })) + "\n"); now = 600;
  tracker.push(JSON.stringify(claude("Edit", { file_path: "/w/a.js" })) + "\n");
  assert.deepEqual(seen, ["lendo a.js", "editando a.js"], "split chunks joined, repeats and bursts dropped");
});

test("activity resolves workspace aliases and hides paths that resolve outside", { skip: process.platform === "win32" }, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-activity-path-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const workspace = path.join(tmp, "workspace");
  const alias = path.join(tmp, "workspace-alias");
  const outside = path.join(tmp, "outside");
  fs.mkdirSync(path.join(workspace, "src"), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(workspace, "src", "form.js"), "");
  fs.symlinkSync(workspace, alias, "dir");
  const edit = file_path => ({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path } }] } });
  assert.equal(activityOf(edit(path.join(workspace, "src", "form.js")), alias), "editando src/form.js");
  assert.equal(activityOf(edit(path.join(outside, "secret.js")), alias), "editando arquivos");
});

test("a short terminal can read routing details without accepting a hidden selection", async () => {
  const { ask } = await import("../cli/extensions/omp/screen.mjs");
  let view, result;
  const ctx = { ui: { custom: factory => { view = factory({ requestRender() {}, size: () => ({ rows: 12 }) }, {}, {}, key => { result = key; }); } } };
  await ask(ctx, { scrollMenu: true, title: "Conversa", lines: Array.from({ length: 11 }, (_, i) => "Detalhe " + i),
    options: [{ key: "yes", label: "Usar sugestão" }, { key: "cancel", label: "Cancelar" }] });
  const read = () => {
    const screen = view.render(40);
    assert.equal(screen.length, 12);
    return screen.join("\n");
  };
  assert.match(read(), /❯ Usar sugestão/);
  view.handleInput("\x1b[5~");
  assert.match(read(), /Detalhe 0/);
  view.handleInput("\r");
  assert.equal(result, undefined);
  assert.match(read(), /❯ Usar sugestão/);
  view.handleInput("\x1b[B");
  assert.match(read(), /❯ Cancelar/);
  view.handleInput("\r");
  assert.equal(result, "cancel");
});

test("plan approval still shows the action after resizing, and Enter cannot confirm from a hidden row", async () => {
  const { ask } = await import("../cli/extensions/omp/screen.mjs");
  let view, result, rows = 36;
  const ctx = { ui: { custom: factory => { view = factory({ requestRender() {}, size: () => ({ rows }) }, {}, {}, key => { result = key; }); } } };
  await ask(ctx, { title: "Revise o plano antes de continuar", lines: Array.from({ length: 15 }, (_, i) => "Passo " + i),
    options: [{ key: "yes", label: "Executar" }, { key: "no", label: "Cancelar" }] });
  const read = width => {
    const screen = view.render(width);
    assert.equal(screen.length, rows);
    assert.ok(screen.every(line => [...line.replace(/\x1b\[\d+m/g, "")].length <= width));
    return screen.join("\n");
  };
  assert.match(read(125), /Passo 0[\s\S]+❯ Executar/);
  rows = 13;
  assert.match(read(48), /❯ Executar[\s\S]+PgUp/);
  view.handleInput("\x1b[5~");
  assert.doesNotMatch(read(48), /Executar/);
  view.handleInput("\r");
  assert.equal(result, undefined);
  assert.match(read(48), /❯ Executar/);
  view.handleInput("\x1b[B");
  assert.match(read(28), /❯ Cancelar/);
  view.handleInput("\r");
  assert.equal(result, "no");
});

test("the model picker describes a user override instead of advertising the shipped preset", async () => {
  const { openMenu } = await import("../cli/extensions/omp/menu.mjs");
  const custom = { id: "haiku-haiku", source: "user", planner: "claude/claude-sonnet-5-5", executor: "claude/claude-haiku-5-5" };
  let choices;
  await openMenu({
    ctx: { ui: { select: async (title, options) => {
      if (title.startsWith("Maestro")) return "Modelos";
      choices = options;
    } } },
    catalog: async () => ({ providers: ["claude"] }),
    state: async () => ({ active: { mode: "maestro" }, profiles: [custom], current: custom })
  });
  assert.ok(choices.some(label => label.startsWith("haiku-haiku — claude/claude-sonnet-5-5")));
  assert.equal(choices.some(label => label.startsWith("Econômico")), false);
});

test("the diff shows every changed line, even when it looks like a header", async () => {
  const { colorDiff } = await import("../cli/extensions/omp/screen.mjs");
  const ambient = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  try {
    const file = name => "diff --git a/" + name + " b/" + name + "\nindex 1..2 100644\n--- a/" + name + "\n+++ b/" + name + "\n";
    const rows = colorDiff(file("x.js") + "@@ -1,2 +1,2 @@ fn\n same\n--- total;\n+++ total;\n\\ No newline at end of file\n" + file("y.js") + "@@ -0,0 +1 @@\n+index 5\n").join("\n");
    assert.match(rows, /\x1b\[31m--- total;/);
    assert.match(rows, /\x1b\[32m\+\+\+ total;/);
    assert.match(rows, /\+index 5/);
    assert.doesNotMatch(rows, /a\/x\.js|b\/y\.js|index 1\.\.2/);
  } finally {
    if (ambient !== undefined) process.env.NO_COLOR = ambient;
  }
});
test("a chosen account also applies to the built-in profile", () => {
  const { withAccounts } = require("../cli/extensions/omp/profile-roles.cjs");
  const profile = withAccounts(require("../runtime/interaction/task-session").loadTaskProfile(), { agy: "agy:work" });
  assert.equal(profile.planner.account, "agy:work");
  assert.equal(profile.executor.account, undefined);
});
