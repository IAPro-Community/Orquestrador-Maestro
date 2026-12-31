#!/usr/bin/env node
"use strict";
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { fixture } = require("./setup");
if (process.platform === "win32") {
  console.error("Demo com shims POSIX: use WSL/Linux/macOS.");
  process.exit(1);
}
const scenario = process.argv[2] || "success";
const allowed = ["success", "mismatch-planner", "execution-error", "test-fail", "tamper", "unverified-executor", "export-model"];
if (!allowed.includes(scenario)) throw new Error("Cenário inválido: " + allowed.join(", "));
const f = fixture(scenario);
console.log("SIMULAÇÃO: nenhuma IA real será chamada. A fixture executa testes Node reais.");
console.log("Projeto fictício (preservado após a sessão): " + f.root);
const result = spawnSync(process.execPath, [path.resolve(__dirname, "../../../bin/orquestrador-maestro.js"), "session", "--project-path", f.root],
  { cwd: f.root, env: f.env, stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
