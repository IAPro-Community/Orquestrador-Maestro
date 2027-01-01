"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// A disposable copy of the demo project with scripted agents first in PATH.
function demo(scenario = "full", change = config => config) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-readiness-"));
  const root = path.join(tmp, "project"), home = path.join(tmp, "home"), bin = path.join(tmp, "bin");
  for (const dir of [home, bin]) fs.mkdirSync(dir);
  fs.cpSync(path.join(__dirname, "project"), root, { recursive: true });
  fs.renameSync(path.join(root, "gitignore.txt"), path.join(root, ".gitignore"));
  // Kept under another name so this repository's own suite does not collect it.
  fs.renameSync(path.join(root, "test/cart.test.js.txt"), path.join(root, "test/cart.test.js"));
  const config = JSON.parse(fs.readFileSync(path.join(root, "readiness.json"), "utf8"));
  fs.rmSync(path.join(root, "readiness.json"));
  fs.mkdirSync(path.join(root, ".orquestrador"));
  // Machines without bubblewrap run the demo's own scripts, which this repository ships.
  const write = value => fs.writeFileSync(path.join(root, ".orquestrador/production-readiness.json"), JSON.stringify(value));
  const settings = change({ ...config, security: { allowUnsandboxedChecks: true } });
  write(settings);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
  git("add", "."); git("commit", "-qm", "loja com defeitos");
  fs.writeFileSync(path.join(bin, "claude"), "#!/usr/bin/env node\nrequire(" + JSON.stringify(path.join(__dirname, "provider-shim.js")) + ");\n", { mode: 0o700 });
  const role = model => ({ provider: "claude", model });
  const profile = path.join(tmp, "profile.json");
  fs.writeFileSync(profile, JSON.stringify({ version: 2, id: "demo", planner: role("claude-opus-5-6"), executor: role("claude-haiku-5-5"), reviewer: role("claude-sonnet-5-6"), review: "always",
    limits: { planMaxTurns: 8, implementMaxTurns: 16, timeoutMs: 600000 } }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, MAESTRO_HOME: home, PATH: bin + path.delimiter + process.env.PATH, READINESS_CASE: scenario };
  delete env.NEXUS_REAL_HOME;
  return { tmp, root, home, env, git, profile, settings, write, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) };
}
module.exports = { demo };
