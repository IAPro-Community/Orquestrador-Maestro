#!/usr/bin/env node
"use strict";
// Real conversation: `maestro-cli` opens the real OMP TUI and a real harness does four things in a row (consumes quota).
//   node scripts/homologate-real-tui.js [--account claude:<perfil>] [--model <id>] --approve-real-usage
// Needs tmux and `maestro-cli install`. Without --account the harness's own login is used.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const args = process.argv.slice(2);
const value = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
if (!args.includes("--approve-real-usage")) { console.error("Recusado: use --approve-real-usage (consome cota real)."); process.exit(2); }
const account = value("--account"), nextAccount = value("--switch-account"), model = value("--model", "claude-haiku-5-5");
const cliPath = path.resolve(value("--installed-cli", path.resolve(__dirname, "../bin/maestro-cli.js")));
if (!/^claude-[a-z0-9][a-z0-9.-]{1,62}$/.test(model) || (nextAccount && (!account || account === nextAccount)) ||
    [account, nextAccount].some(ref => ref && !/^claude:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(ref))) {
  console.error("Confira o modelo e as contas distintas de Claude.");
  process.exit(2);
}
const ompDir = process.env.MAESTRO_OMP_DIR || require("../cli/launcher").dataDir();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const q = v => "'" + String(v).replace(/'/g, "'\\''") + "'";

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-real-tui-"));
  const project = path.join(tmp, "project"), state = path.join(tmp, "state");
  const file = name => path.join(project, name);
  fs.mkdirSync(file("test"), { recursive: true });
  fs.writeFileSync(file("nome.js"), "// Formata o nome digitado no cadastro.\nexports.formatar = function (nome) { return nome; };\n");
  fs.writeFileSync(file("cadastro.js"), "const { formatar } = require('./nome');\nexports.salvar = nome => ({ nome: formatar(nome) });\n");
  fs.writeFileSync(file("package.json"), JSON.stringify({ private: true, scripts: { test: "node --test" } }));
  fs.writeFileSync(file("test/nome.test.js"), "const test = require('node:test');\nconst assert = require('node:assert/strict');\nconst { formatar } = require('../nome');\ntest('texto', () => assert.equal(typeof formatar('Ana'), 'string'));\n");
  const git = (...a) => execFileSync("git", a, { cwd: project, stdio: "pipe", encoding: "utf8" });
  git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t"); git("add", "."); git("commit", "-qm", "base");
  fs.mkdirSync(path.join(state, ".orquestrador/profiles"), { recursive: true });
  const role = { provider: "claude", model, ...(account ? { account } : {}) };
  fs.writeFileSync(path.join(state, ".orquestrador/profiles/real.json"), JSON.stringify({ version: 2, id: "real", planner: role, executor: role, limits: { planMaxTurns: 8, implementMaxTurns: 12, timeoutMs: 300000 } }));
  fs.writeFileSync(path.join(state, ".orquestrador/interaction-state.json"), JSON.stringify({ profile: "real", mode: "maestro" }));
  const script = path.join(tmp, "run.sh");
  fs.writeFileSync(script, `#!/bin/sh\nexport MAESTRO_HOME=${q(state)} MAESTRO_OMP_DIR=${q(ompDir)} HOME=${q(os.homedir())} PATH=${q(process.env.PATH)}${process.env.MAESTRO_NEXUS_BIN ? " MAESTRO_NEXUS_BIN=" + q(process.env.MAESTRO_NEXUS_BIN) : ""}\ncd ${q(project)}\nexec node ${q(cliPath)}\n`, { mode: 0o700 });
  const session = "maestro-real-" + process.pid;
  execFileSync("tmux", ["new-session", "-d", "-s", session, "-x", "150", "-y", "50", script]);
  const screen = () => { try { return execFileSync("tmux", ["capture-pane", "-t", session, "-p"], { encoding: "utf8" }); } catch { return ""; } };
  const key = k => execFileSync("tmux", ["send-keys", "-t", session, k]);
  const type = async text => {
    // A busy host can treat Enter as pasted text. Wait for the actual composer, and never
    // repeat Enter on a permission prompt or a decision screen.
    // The cursor cell may still show a character from the previous frame.
    const pending = () => screen().split("\n").some(line => line.trimStart().startsWith("❯ " + text));
    execFileSync("tmux", ["send-keys", "-t", session, "-l", text]);
    const deadline = Date.now() + 15000;
    while (!pending() && Date.now() < deadline) await sleep(150);
    if (!pending()) throw new Error("O pedido não apareceu no campo de entrada.");
    await sleep(1000);
    if (!pending()) throw new Error("O campo mudou antes do envio.");
    key("Enter");
    await sleep(1500);
    if (pending()) key("Enter");
  };
  const waitFor = async (pattern, ms = 240000) => { const end = Date.now() + ms; while (Date.now() < end) { const s = screen(); if (pattern.test(s)) { await sleep(400); return s; } if (/│ ✖/.test(s)) break; await sleep(300); }
    // A pane may include account names, project paths, the prompt and generated text.
    throw new Error("TUI_WAIT_" + report.steps.length); };
  const report = { platform: process.platform, model, account: account ? "claude:<perfil>" : "login do harness", steps: [] };
  let since = Date.now(), decisions = 0;
  const step = (name, ok, detail) => { report.steps.push({ name, ok, seconds: Math.round((Date.now() - since) / 1000), decisions, ...(detail ? { detail } : {}) }); since = Date.now(); decisions = 0; if (!ok) throw new Error("falhou: " + name); };
  const enter = () => { decisions++; key("Enter"); };
  const applied = async (check) => { for (let i = 0; i < 40 && !check(); i++) await sleep(250); return check(); };
  const read = name => fs.readFileSync(file(name), "utf8");
  // Never load generated code into this process, which can access account configuration.
  const formats = (input, expected) => {
    const { sessionCommand } = require("../runtime/verification/session-command");
    const child = sessionCommand(process.execPath, ["-e",
      "const f=require('./nome.js').formatar;process.exitCode=f(process.argv[1])===process.argv[2]?0:1", input, expected],
      project, {PATH:process.env.PATH});
    return spawnSync(child.command, child.args, {cwd:project, env:child.env, timeout:5000, stdio:"ignore"}).status === 0;
  };
  const runState = () => JSON.parse(read(".orquestrador/runtime/runs.json"));
  const refs = () => runState().events.filter(e => e.type === "provider.account")
    .map(e => e.data.provider + ":" + e.data.profile);
  const switchAccount = async () => {
    await type("/maestro");
    await waitFor(/❯ Modelos/); key("Down"); await waitFor(/❯ Conta/); enter();
    await waitFor(/Qual conta usar/);
    for (let i = 0; i < 80; i++) {
      const selected = screen().split("\n").find(line => line.includes("❯ ") && line.includes(":"));
      if (selected?.split("❯ ")[1]?.split(/\s/)[0] === nextAccount) {
        enter();
        await waitFor(/Conta: claude:/);
        const active = JSON.parse(fs.readFileSync(path.join(state, ".orquestrador/interaction-state.json"), "utf8"));
        if (active.accounts?.claude !== nextAccount) throw Error("SWITCH_NOT_SAVED");
        return;
      }
      key("Down"); await sleep(200);
    }
    throw Error("SWITCH_TARGET_MISSING");
  };
  try {
    await waitFor(/Maestro · claude/, 60000); await sleep(4000); step("maestro abriu a TUI pronta para uso", true);
    await type("em nome.js, formatar deve remover os espaços do começo e do fim");
    await waitFor(/nesta sessão\?/, 20000); enter();
    await waitFor(/●/);
    await waitFor(/Aplicar no projeto/); enter();
    step("1. tarefa aplicada", await applied(() => formats(" Ana ", "Ana")));
    if (nextAccount) {
      const initial = refs();
      if (!initial.length || initial.some(ref => ref !== account)) throw Error("FIRST_ACCOUNT_NOT_CONFIRMED");
      report.beforeSwitch = initial.length;
      await switchAccount();
    }
    await type("agora também troque vários espaços seguidos por um só");
    if (nextAccount) { await waitFor(/nesta sessão\?/, 20000); enter(); }
    await waitFor(/Aplicar no projeto/); enter();
    step("2. ajuste no mesmo arquivo continua do que foi aplicado", await applied(() => formats("  Ana   Lia ", "Ana Lia")));
    const before = git("status", "--porcelain") + read("nome.js") + read("cadastro.js");
    await type("onde a função formatar é usada?");
    await waitFor(/cadastro\.js/);
    step("3. pergunta respondida sem alterar nada", git("status", "--porcelain") + read("nome.js") + read("cadastro.js") === before);
    // "da" stays lower case: a rule the request leaves out and the encoded data hides, so only the failure output shows it.
    const encoded = Buffer.from(JSON.stringify(["maria da silva", "Maria da Silva"])).toString("base64");
    fs.appendFileSync(file("test/nome.test.js"), "const [entrada, esperado] = JSON.parse(Buffer.from('" + encoded + "', 'base64').toString());\ntest('nomes compostos', () => assert.equal(formatar(entrada), esperado));\n");
    await type("em nome.js, formatar também deve deixar maiúscula a primeira letra de cada palavra");
    const outcome = await waitFor(/Tentar corrigir|Aplicar no projeto/);
    const failed = /Tentar corrigir/.test(outcome);
    if (failed) { enter(); await waitFor(/testes do projeto passaram/); }
    enter();
    step("4. falha nos testes corrigida e aplicada", await applied(() => formats("maria da silva", "Maria da Silva")), failed ? "falhou primeiro e corrigiu" : "acertou de primeira");
    const store = fs.readFileSync(file(".orquestrador/runtime/runs.json"), "utf8");
    const runs = JSON.parse(store).runs;
    if (nextAccount) {
      const after = refs().slice(report.beforeSwitch);
      step("troca explícita pelo menu com nova autorização e registro da conta em cada chamada",
        after.length > 0 && after.every(ref => ref === nextAccount) && refs().length === runs.length);
      report.afterSwitch = after.length;
    }
    report.calls = runs.length;
    step("modelo confirmado em todas as chamadas, sem e-mail no registro, sem commit e sem sobras", runs.length >= 4 &&
      runs.every(r => r.metadata?.modelLock?.verified && r.metadata.modelLock.observed?.length === 1 && r.metadata.modelLock.observed[0] === model) && !/[\w.+-]+@(?!localhost)[\w-]+\.[a-z]{2,}/i.test(store.replace(/t@example\.invalid/g, "")) &&
      git("log", "--oneline", "HEAD").trim().split("\n").length === 1 && !git("branch", "--list", "maestro-*").trim(), runs.length + " chamadas");
    report.ok = true;
  } catch (error) {
    report.ok = false;
    report.error = /^[A-Z0-9_]{2,80}$/.test(error.message) ? error.message : "TUI_CHECK_" + report.steps.length;
  }
  finally { try { execFileSync("tmux", ["kill-session", "-t", session]); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})();
