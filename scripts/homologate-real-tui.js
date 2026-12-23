#!/usr/bin/env node
"use strict";
// Real conversation: `maestro-cli` opens the real OMP TUI and a real harness does four things in a row (consumes quota).
//   node scripts/homologate-real-tui.js [--account claude:<perfil>] [--model <id>] --approve-real-usage
// Needs tmux and `maestro-cli install`. Without --account the harness's own login is used.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const args = process.argv.slice(2);
const value = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
if (!args.includes("--approve-real-usage")) { console.error("Recusado: use --approve-real-usage (consome cota real)."); process.exit(2); }
const account = value("--account"), model = value("--model", "claude-haiku-5-5");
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
  fs.writeFileSync(script, `#!/bin/sh\nexport MAESTRO_HOME=${q(state)} MAESTRO_OMP_DIR=${q(ompDir)} HOME=${q(os.homedir())} PATH=${q(process.env.PATH)}${process.env.MAESTRO_NEXUS_BIN ? " MAESTRO_NEXUS_BIN=" + q(process.env.MAESTRO_NEXUS_BIN) : ""}\ncd ${q(project)}\nexec node ${q(path.resolve(__dirname, "../bin/maestro-cli.js"))}\n`, { mode: 0o700 });
  const session = "maestro-real-" + process.pid;
  execFileSync("tmux", ["new-session", "-d", "-s", session, "-x", "150", "-y", "50", script]);
  const screen = () => { try { return execFileSync("tmux", ["capture-pane", "-t", session, "-p"], { encoding: "utf8" }); } catch { return ""; } };
  const key = k => execFileSync("tmux", ["send-keys", "-t", session, k]);
  const type = text => { execFileSync("tmux", ["send-keys", "-t", session, "-l", text]); execFileSync("sleep", ["1"]); key("Enter"); }; // text and Enter in one burst count as a paste
  const waitFor = async (pattern, ms = 240000) => { const end = Date.now() + ms; while (Date.now() < end) { const s = screen(); if (pattern.test(s)) { await sleep(400); return s; } if (/│ ✖/.test(s)) break; await sleep(300); }
    throw new Error("esperava " + pattern + "\n" + screen().split("\n").filter(l => l.trim()).slice(-14).join("\n")); };
  const report = { model, account: account ? "claude:<perfil>" : "login do harness", steps: [] };
  let since = Date.now(), decisions = 0;
  const step = (name, ok, detail) => { report.steps.push({ name, ok, seconds: Math.round((Date.now() - since) / 1000), decisions, ...(detail ? { detail } : {}) }); since = Date.now(); decisions = 0; if (!ok) throw new Error("falhou: " + name); };
  const enter = () => { decisions++; key("Enter"); };
  const applied = async (check) => { for (let i = 0; i < 40 && !check(); i++) await sleep(250); return check(); };
  const read = name => fs.readFileSync(file(name), "utf8");
  const run = name => { delete require.cache[file(name)]; return require(file(name)); };
  try {
    await waitFor(/Maestro · claude/, 60000); await sleep(4000); step("maestro abriu a TUI pronta para uso", true);
    type("em nome.js, formatar deve remover os espaços do começo e do fim");
    await waitFor(/nesta sessão\?/, 20000); enter();
    await waitFor(/●/); const progress = screen().match(/●[^\n]*/)?.[0];
    await waitFor(/Aplicar no projeto/); enter();
    step("1. tarefa aplicada", await applied(() => run("nome.js").formatar(" Ana ") === "Ana"), progress?.trim());
    type("agora também troque vários espaços seguidos por um só");
    await waitFor(/Aplicar no projeto/); enter();
    step("2. ajuste no mesmo arquivo continua do que foi aplicado", await applied(() => run("nome.js").formatar("  Ana   Lia ") === "Ana Lia"));
    const before = git("status", "--porcelain") + read("nome.js") + read("cadastro.js");
    type("onde a função formatar é usada?");
    const answer = await waitFor(/cadastro\.js/);
    step("3. pergunta respondida sem alterar nada", git("status", "--porcelain") + read("nome.js") + read("cadastro.js") === before, answer.split("\n").filter(l => /cadastro\.js/.test(l)).slice(-2).map(l => l.replace(/[│\s]+/g, " ").trim()));
    // "da" stays lower case: a rule the request leaves out and the encoded data hides, so only the failure output shows it.
    const encoded = Buffer.from(JSON.stringify(["maria da silva", "Maria da Silva"])).toString("base64");
    fs.appendFileSync(file("test/nome.test.js"), "const [entrada, esperado] = JSON.parse(Buffer.from('" + encoded + "', 'base64').toString());\ntest('nomes compostos', () => assert.equal(formatar(entrada), esperado));\n");
    type("em nome.js, formatar também deve deixar maiúscula a primeira letra de cada palavra");
    const outcome = await waitFor(/Tentar corrigir|Aplicar no projeto/);
    const failed = /Tentar corrigir/.test(outcome);
    if (failed) { enter(); await waitFor(/testes do projeto passaram/); }
    enter();
    step("4. falha nos testes corrigida e aplicada", await applied(() => { try { return run("nome.js").formatar("maria da silva") === "Maria da Silva"; } catch { return false; } }), failed ? "falhou primeiro e corrigiu" : "acertou de primeira");
    const store = fs.readFileSync(file(".orquestrador/runtime/runs.json"), "utf8");
    const runs = JSON.parse(store).runs;
    step("modelo confirmado em todas as chamadas, sem e-mail no registro, sem commit e sem sobras", runs.every(r => r.metadata?.modelLock?.verified) && !/[\w.+-]+@(?!localhost)[\w-]+\.[a-z]{2,}/i.test(store.replace(/t@example\.invalid/g, "")) &&
      git("log", "--oneline", "HEAD").trim().split("\n").length === 1 && !git("branch", "--list", "maestro-*").trim(), runs.length + " chamadas");
    report.ok = true;
  } catch (error) { report.ok = false; report.error = error.message.slice(0, 1800); }
  finally { try { execFileSync("tmux", ["kill-session", "-t", session]); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})();
