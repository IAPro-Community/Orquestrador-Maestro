"use strict";
// Drives the real extension + worker + runtime with simulated harnesses and a scripted UI (hosts without custom()).
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { fixture } = require("./interactive-session/setup");
const { isolationTool } = require("../../runtime/verification/session-command");
const dir = path.resolve(__dirname, "../../cli/extensions/omp");

// answers: strings or functions; each decision consumes the next one and must match an offered label.
async function openUi(t, { scenario = "success", answers = [], profile = "haiku-haiku", mode = "maestro", accounts, env: extra = {}, confirmPlans = mode !== "orchestrate" && !isolationTool() } = {}) {
  const f = fixture(scenario);
  t.after(f.cleanup);
  const env = { ...f.env, ...extra };
  const root = path.join(f.home, ".orquestrador");
  fs.mkdirSync(path.join(root, "profiles"), { recursive: true });
  if (typeof profile === "object") fs.writeFileSync(path.join(root, "profiles", profile.id + ".json"), JSON.stringify(profile));
  if (mode === "orchestrate") {
    const { conversationKey, saveSettings } = require("../../runtime/interaction/orchestration-settings");
    saveSettings(conversationKey(f.root, "omp", "fixture-chat"), { preference: "balanced" }, root);
    mode = "maestro";
  }
  fs.writeFileSync(path.join(root, "interaction-state.json"), JSON.stringify({ profile: profile.id || profile, mode, ...(accounts ? { accounts } : {}) }));
  const { createExtension } = await import("../../cli/extensions/omp/maestro.mjs");
  const commands = new Map(), hooks = new Map(), messages = [], widgets = [], dialogs = [], notes = [], status = [], children = [];
  // Never the default catalog: it would read and write the developer's own Maestro state.
  const catalog = async (args, { input } = {}) => {
    const r = spawnSync(process.execPath, [path.join(dir, "catalog.cjs"), ...args], { cwd: f.root, env, input, encoding: "utf8" });
    const parsed = JSON.parse(r.stdout.split("\n")[0]);
    if (parsed.error) throw Object.assign(new Error(parsed.error.message), { code: parsed.error.code });
    return parsed;
  };
  createExtension(cwd => { const child = spawn(process.execPath, [path.join(dir, "worker.cjs")], { cwd, env, stdio: ["pipe", "pipe", "ignore"] }); children.push(child); return child; }, catalog)({
    registerCommand: (name, command) => commands.set(name, command.handler), on: (name, hook) => hooks.set(name, hook),
    sendMessage: (message, options) => messages.push({ message, options })
  });
  const modes = Object.fromEntries(["plan", "vibe", "precise", "goal", "loop"].map(key => [key, { status: "inactive" }]));
  let onKey;
  const ctx = { cwd: f.root, sessionManager: { getSessionId: () => "fixture-chat" }, hasUI: true, mode: "tui", agent: { kind: "main" }, isIdle: () => true, hasPendingMessages: () => false, sessionModes: { getState: () => modes },
    ui: {
      select: async (title, options) => {
        // Without bubblewrap (Windows, macOS, some CI hosts) every plan is confirmed first. Flows that are not about that
        // confirmation answer it here, so they read the same on every system. Orchestration asks for every plan everywhere.
        const run = /Revise o plano/.test(title) && options.find(option => option.startsWith("Executar"));
        if (run && confirmPlans && !String(answers[0]).startsWith("Executar")) return run;
        dialogs.push({ title, options });
        let want = answers.shift();
        if (typeof want === "function") want = await want({ title, options, f });
        if (want === undefined) return undefined;
        const hit = options.find(option => option.startsWith(want));
        if (!hit) throw new Error("no option " + want + " in " + title + ": " + options.join(" | "));
        return hit;
      },
      confirm: async (title, body) => { dialogs.push({ title, body }); return true; },
      input: async () => answers.shift(), notify: (...args) => notes.push(args), setStatus: (_k, text) => status.push(text), setEditorText: text => notes.push(["editor", text]),
      setWidget: (_k, rows) => widgets.push(rows), onTerminalInput: handler => { onKey = handler; return () => { onKey = undefined; }; }
    } };
  const lines = name => { const file = path.join(f.home, name); return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : []; };
  return { f, env, ctx, modes, hooks, messages, widgets, dialogs, notes, status, children, answers, commands,
    say: (text, ...next) => { answers.push(...next); return commands.get("maestro")(text, ctx); },
    until: async check => { for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error("condition not reached"); },
    key: data => onKey?.(data), calls: () => lines("claude-calls.log"), prompts: () => lines("planner-prompts.log").join("\n"),
    read: file => fs.readFileSync(path.join(f.root, file), "utf8"), exists: file => fs.existsSync(path.join(f.root, file)),
    last: () => messages.at(-1)?.message.content || "", branches: () => f.git("branch", "--list", "maestro-session-*") };
}
module.exports = { openUi };
