"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
function fixture(scenario = "success") {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-interactive-"));
  const root = path.join(tmp, "project");
  const home = path.join(tmp, "home");
  const bin = path.join(tmp, "bin");
  for (const dir of [root, home, bin, path.join(root, "test")]) fs.mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe", encoding: "utf8" }).trim();
  fs.writeFileSync(path.join(root, "form.js"), "exports.validName = function(name) { return true; };\n");
  fs.writeFileSync(path.join(root, "view.html"), "<label>Nome</label><input name='nome'>\n");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ private: true, scripts: { test: "node --test test/form.test.js" } }));
  fs.writeFileSync(path.join(root, ".gitignore"), ".orquestrador/\n");
  fs.writeFileSync(path.join(root, "test/form.test.js"), `
const test = require("node:test");
const assert = require("node:assert/strict");
const { validName } = require("../form");
test("nome vazio", () => assert.equal(validName(""), false));
test("somente espaços", () => assert.equal(validName("   "), false));
test("Matemática", () => assert.equal(validName("Matemática"), true));
test("interface preservada", () => assert.ok(require("node:fs").readFileSync("view.html", "utf8").startsWith("<label>Nome</label><input name='nome'>\\n")));
`);
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
  git("add", "."); git("commit", "-qm", "fixture");
  // Preserve a real local modification as an isolation regression.
  fs.appendFileSync(path.join(root, "view.html"), "<!-- local uncommitted -->\n");
  const shim = path.join(__dirname, "provider-shim.js");
  for (const kind of ["agy", "opencode", "claude", "codex"]) {
    fs.writeFileSync(path.join(bin, kind), "#!/usr/bin/env node\nprocess.argv.splice(2, 0, " + JSON.stringify(kind) +
      "); require(" + JSON.stringify(shim) + ");\n", { mode: 0o700 });
  }
  fs.writeFileSync(path.join(bin, "nexus"), "#!/usr/bin/env node\nrequire(" + JSON.stringify(path.join(__dirname, "nexus-shim.js")) + ");\n", { mode: 0o700 });
  // Maestro state must never reach the developer's real home, even when the suite itself runs under a Nexus profile
  // (NEXUS_REAL_HOME would otherwise redirect it there).
  const env = { ...process.env, HOME: home, USERPROFILE: home, MAESTRO_HOME: home, PATH: bin + path.delimiter + process.env.PATH,
    MAESTRO_SESSION_CASE: scenario };
  delete env.NEXUS_REAL_HOME;
  return { tmp, root, home, env, git, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) };
}
module.exports = { fixture };
