"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { fixture } = require("./fixtures/interactive-session/setup");

const cli = path.join(__dirname, "../bin/orquestrador-maestro.js");
const request = ["--profile", "haiku-haiku", "Validar nome em @form.js"];
const shim = { skip: process.platform === "win32" }; // fixture executables use POSIX shebangs

function run(f, args, input, exit = 0) {
  const result = spawnSync(process.execPath, [cli, "orchestrate", ...args], {
    cwd: f.root, env: f.env, encoding: "utf8", timeout: 90000, input: input || ""
  });
  assert.ifError(result.error);
  assert.equal(result.status, exit, result.stdout + result.stderr);
  return result.stdout;
}

function configureOpenCode(f) {
  const dir = path.join(f.home, ".orquestrador");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "models.json"), JSON.stringify({ opencode: ["opencode/deepseek-v4.1-flash"] }));
  return dir;
}

test("orchestrate discovers without saving or exposing accounts and never spends on refusal", shim, t => {
  const f = fixture();
  t.after(f.cleanup);
  const dir = configureOpenCode(f);
  const args = ["--preference", "deep", "Validar nome em @form.js"];
  const output = run(f, ["--discover", "--json", ...args]);
  assert.doesNotMatch(output, /person@|spare|secret-account-id|claude:work/);
  const { profile } = JSON.parse(output);
  assert.equal(profile.planner.provider, "claude");
  assert.equal(profile.executor.provider, "claude");
  assert.deepEqual(fs.readdirSync(dir), ["models.json"]);
  assert.match(run(f, args, "não\n", 1), /@claude:work[\s\S]*MODEL_USE_NOT_APPROVED/);
  assert.equal(fs.existsSync(path.join(f.root, ".orquestrador")), false);
  assert.match(run(f, ["--json", ...request], "", 1), /incompatíveis/);
  assert.match(run(f, ["--preference", "deep", ...request], "", 1), /incompatíveis/);
});

test("orchestrate answers a question in read-only mode and releases the session", shim, t => {
  const f = fixture();
  t.after(f.cleanup);
  const output = run(f, ["--profile-file", require.resolve("../runtime/interaction/profiles/haiku-haiku.json")], "Onde fica a validação?\nsim\n");
  assert.match(output, /validName.*form.js/);
  assert.doesNotMatch(output, /Esclarecimento •|Aprova o plano|Decisão \[aplicar/);
  assert.equal(fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8"), "plan\n");
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
  assert.equal(f.git("diff", "--", "form.js"), "");
});

test("orchestrate clarifies once, asks again after a failed test and only applies after the diff", shim, t => {
  const f = fixture("claude-fail-first");
  t.after(f.cleanup);
  const output = run(f, [...request, "caso ambíguo"], "sim\nRecusar somente espaços\nsim\nsim\nsim\naplicar\n");
  assert.equal(output.match(/Esclarecimento • Qual tratamento/g).length, 1);
  assert.match(output, /VERIFICATION_FAILED.*replanejar/);
  assert.equal(output.match(/Aprova o plano/g).length, 2);
  assert.match(output, /PASS.*5 chamada[\s\S]*diff --git a\/form.js[\s\S]*Aplicado ao projeto/);
  assert.equal(fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8"), "plan\nplan\nimplement\nplan\nimplement\n");
  assert.match(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), /name\.trim/);
  assert.match(fs.readFileSync(path.join(f.root, "view.html"), "utf8"), /local uncommitted/);
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
});

test("orchestrate cannot apply or retry a failure without replan consent", shim, t => {
  const f = fixture("claude-fail-first");
  t.after(f.cleanup);
  const output = run(f, request, "sim\nsim\nnão\naplicar\n", 1);
  assert.match(output, /CONTINUATION_NOT_APPROVED/);
  assert.doesNotMatch(output, /Esclarecimento •|Decisão \[aplicar/);
  assert.equal(fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8"), "plan\nimplement\n");
  assert.equal(f.git("diff", "--", "form.js"), "");
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
});

test("orchestrate respects a rejected plan and does not spend executor quota", shim, t => {
  const f = fixture();
  t.after(f.cleanup);
  assert.match(run(f, request, "sim\nnão\n", 1), /PLAN_NOT_APPROVED/);
  assert.equal(fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8"), "plan\n");
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
  assert.equal(f.git("diff", "--", "form.js"), "");
});

test("orchestrate preserves pending work across EOF and review never calls a model", shim, t => {
  const f = fixture();
  t.after(f.cleanup);
  configureOpenCode(f);
  // This machine only has an AGY planner and an OpenCode worker.
  for (const bin of ["claude", "codex"]) fs.writeFileSync(path.join(f.tmp, "bin", bin), "#!/usr/bin/env node\nprocess.exit(1);\n");
  const output = run(f, ["Validar nome em @form.js"], "sim\nsim\n");
  assert.match(output, /Planejar → agy\/[\s\S]*Executar → opencode\/[\s\S]*APPLY_PENDING/);
  assert.equal(f.git("diff", "--", "form.js"), "");
  assert.match(run(f, request, "sim\n", 1), /pendente.*--review/);
  assert.match(run(f, ["--review"], "descartar\n"), /diff --git[\s\S]*descartado/);
  assert.equal(f.git("diff", "--", "form.js"), "");
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
  assert.equal(fs.existsSync(path.join(f.home, "claude-calls.log")), false);
});

test("orchestrate confirms a discovered Nexus account and pins it through replanning", shim, t => {
  const f = fixture("claude-fail-first");
  t.after(f.cleanup);
  const output = run(f, ["Validar cadastro"], "sim\nsim\nsim\nsim\ndescartar\n");
  assert.match(output, /@claude:work[\s\S]*Autoriza o planejamento[\s\S]*PASS/);
  assert.doesNotMatch(output, /person@|spare|secret-account-id/);
  assert.deepEqual(fs.readFileSync(path.join(f.home, "claude-profiles.log"), "utf8").trim().split("\n"), Array(4).fill("claude:work"));
  assert.equal(f.git("diff", "--", "form.js"), "");
});

test("orchestrate lets the user apply both the original edit and the missing file after repair", shim, t => {
  const f = fixture("claude-omits-helper");
  t.after(f.cleanup);
  const output = run(f, [...request, "e criar helper"], "sim\nsim\nsim\nsim\naplicar\n");
  assert.match(output, /Diagnóstico[\s\S]*lib\/helper\.js[\s\S]*SESSION_INCOMPLETE/);
  assert.equal(output.match(/Aprova o plano/g).length, 2);
  assert.equal(output.match(/Decisão \[aplicar/g).length, 1);
  assert.match(output, /PASS[\s\S]*diff --git a\/form.js[\s\S]*diff --git a\/lib\/helper.js/);
  assert.match(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), /name\.trim/);
  assert.match(fs.readFileSync(path.join(f.root, "lib/helper.js"), "utf8"), /exports\.helper/);
  assert.doesNotMatch(f.git("worktree", "list"), /maestro-session-/);
});

test("explicit profile in a configured conversation uses the selected account for roles without one", shim, t => {
  const f = fixture("claude-fail-first");
  t.after(f.cleanup);
  const accountChoice = run(f, ["--conversation", "cadastro", "--configure"], "6\n1\n1\n");
  assert.match(accountChoice, /Conta · claude:work[\s\S]*Configuração salva/);
  const runResult = run(f, ["--conversation", "cadastro", "--profile", "haiku-haiku", "Validar cadastro"], "sim\nsim\nsim\nsim\ndescartar\n");
  assert.match(runResult, /@claude:work/);
  assert.deepEqual(fs.readFileSync(path.join(f.home, "claude-profiles.log"), "utf8").trim().split("\n"), Array(4).fill("claude:work"));
});

test("named terminal conversations remember role choices and isolate pending work from each other", shim, t => {
  const f = fixture();
  t.after(f.cleanup);
  const chat = ["--conversation", "cadastro"];
  const other = ["--conversation", "ajustes"];
  const task = "Validar nome";
  const preview = run(f, [...chat, "--configure"], "7\nMigrar autenticação\n1\n\n");
  assert.match(preview, /Prévia[\s\S]*autenticação[\s\S]*opus[\s\S]*haiku[\s\S]*Configuração mantida/);
  // Planner -> Claude -> Opus, save. No inference or edits in configuration.
  const output = run(f, [...chat, "--configure"], "3\n2\n3\n1\n");
  assert.match(output, /Configuração salva.*[\s\S]*claude-opus-5-5/);
  assert.equal(fs.existsSync(path.join(f.home, "claude-calls.log")), false);
  const describe = args => JSON.parse(run(f, [...args, "--discover", "--json", task]));
  assert.equal(describe(chat).profile.planner.model, "claude-opus-5-5");
  assert.equal(describe(other).profile.planner.model, "claude-sonnet-5-5");
  assert.equal(describe([...chat, "--preference", "economy"]).profile.planner.model, "claude-haiku-5-5");
  assert.match(run(f, [...chat, task], "sim\nsim\n"), /APPLY_PENDING.*--conversation cadastro/);
  assert.match(run(f, [...other, "--review"]), /Nenhum resultado/);
  assert.match(run(f, [...chat, "--review"], "descartar\n"), /descartado/);
  assert.match(run(f, ["--conversation", "../bad", "--configure"], "", 1), /incompatíveis/);
  assert.equal(fs.existsSync(path.join(f.home, ".orquestrador", "interaction-state.json")), false);
});
