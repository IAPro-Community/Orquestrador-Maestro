"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { findPowerShell, makeTempDir } = require("./test-helpers");

const root = path.resolve(__dirname, "..");
const shells = process.platform === "win32" ? [] : ["bash"];
const powershell = findPowerShell();
if (powershell) shells.push(powershell);
if (!shells.length) throw new Error("Bash or PowerShell is required");

function run(shell, script, args, home) {
  const file = script + (shell === "bash" ? ".sh" : ".ps1");
  const options = shell === "bash" ? [file] : ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file];
  return spawnSync(shell, [...options, ...args], {
    cwd: home, encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex") }
  });
}

for (const shell of shells) {
  test(`${shell} initializes seven editor files and preserves custom instructions on repeat`, t => {
    const home = makeTempDir("maestro-workspace-");
    t.after(() => fs.rmSync(home, {recursive: true, force: true}));
    const workspace = path.join(home, "Projeto de integração");
    const init = () => run(shell, path.join(root, "scripts/init-project-dev"),
      [shell === "bash" ? "--project-path" : "-ProjectPath", workspace], home);
    const result = init();
    assert.equal(result.status, 0, result.stderr);
    const read = name => fs.readFileSync(path.join(workspace, name), "utf8").replace(/^\uFEFF/, "");
    for (const name of [".github/copilot-instructions.md", ".clinerules", ".windsurfrules",
      ".continue/rules/00-orquestrador-maestro.md", ".aiassistant/rules/orquestrador-maestro.md", ".aider.conf.yml"]) {
      assert.match(read(name), /DEV\/INDEX\.md/, name);
    }
    assert.match(read(".github/copilot-instructions.md"), /Projeto de integração/);
    assert.ok(JSON.parse(read(".vscode/extensions.json")).recommendations.includes("GitHub.copilot"));
    fs.writeFileSync(path.join(workspace, ".clinerules"), "custom");
    assert.equal(init().status, 0);
    assert.equal(read(".clinerules"), "custom");
  });

  test(`${shell} refuses a missing blueprint instead of creating an empty file`, t => {
    const home = makeTempDir("maestro-no-template-");
    t.after(() => fs.rmSync(home, {recursive: true, force: true}));
    const workspace = path.join(home, "demo");
    const basename = "init-project-dev" + (shell === "bash" ? ".sh" : ".ps1");
    fs.cpSync(path.join(root, "scripts", basename), path.join(home, "scripts", basename));
    const result = run(shell, path.join(home, "scripts/init-project-dev"),
      [shell === "bash" ? "--project-path" : "-ProjectPath", workspace], home);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /missing blueprint template/i);
    assert.equal(fs.existsSync(path.join(workspace, ".github/copilot-instructions.md")), false);
  });

  test(`${shell} maps each shared tool profile to the agents skills directory`, t => {
    const dir = makeTempDir("maestro-shared-");
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    for (const host of ["mimo", "kimi", "grok", "freebuff"]) {
      const home = path.join(dir, host);
      fs.mkdirSync(home);
      const args = shell === "bash" ? ["--apply", "--home-path", home, "--only", host]
        : ["-Apply", "-HomePath", home, "-Only", host];
      const result = run(shell, path.join(root, "orquestrador/sync-skills"), args, home);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(fs.existsSync(path.join(home, ".agents/skills/orquestrador-maestro/SKILL.md")), host);
      assert.equal(fs.existsSync(path.join(home, ".codex/skills")), false);
    }
  });
}
