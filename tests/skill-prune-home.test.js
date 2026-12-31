"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findPowerShell, makeTempDir, writeFile } = require("./test-helpers");

// Run a disposable copy even on failure. A regression would move the fixture
// into the bundle itself, so never point the synchronizer at the checkout.
const shells = process.platform === "win32" ? [] : ["bash"];
const powershell = findPowerShell();
if (powershell) shells.push(powershell);
if (!shells.length) throw new Error("A native skill synchronizer is required");

for (const shell of shells) {
  test(`${shell} keeps pruned skills in the selected home when only the bundled core exists`, t => {
    const dir = makeTempDir("maestro-prune-");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bundle = path.join(dir, "package", "orquestrador");
    const home = path.join(dir, "home");
    const filename = shell === "bash" ? "sync-skills.sh" : "sync-skills.ps1";
    const script = path.join(bundle, filename);
    for (const file of [filename, "bin/sync-managed-skill.js", "SKILL_INSTALL_POLICY.json"]) {
      fs.cpSync(path.resolve(__dirname, "../orquestrador", file), path.join(bundle, file));
    }
    writeFile(bundle, "SKILLS_MANIFEST.json", JSON.stringify({skills: {}}));
    // npm includes codex/skills, but not the duplicate orquestrador/skill-library.
    writeFile(dir, "package/skill-library/PUBLIC_SKILLS_MANIFEST.json", JSON.stringify({skills: []}));
    writeFile(dir, "package/codex/skills/orquestrador-maestro/SKILL.md", "bundled");
    writeFile(dir, "package/codex/skills/plan/SKILL.md", "plan");
    writeFile(home, ".orquestrador/INSTALL_STATE.json", "{}");
    const original = writeFile(home, ".codex/skills/local-example/SKILL.md", "local-only");
    const args = shell === "bash"
      ? [script, "--home-path", home, "--only", "codex", "--apply", "--prune"]
      : ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-HomePath", home, "-Only", "codex", "-Apply", "-Prune"];
    const run = spawnSync(shell, args, {
      encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex") }
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(fs.existsSync(original), false);
    assert.equal(fs.existsSync(path.join(bundle, "skill-library/disabled-native")), false, "bundle must remain read-only");
    const backup = path.join(home, ".orquestrador/skill-library/disabled-native/codex");
    const stamps = fs.readdirSync(backup);
    assert.equal(stamps.length, 1);
    assert.equal(fs.readFileSync(path.join(backup, stamps[0], "local-example/SKILL.md"), "utf8"), "local-only");
    for (const [id, body] of [["orquestrador-maestro", "bundled"], ["plan", "plan"]]) {
      assert.equal(fs.readFileSync(path.join(home, ".codex", "skills", id, "SKILL.md"), "utf8"), body);
    }
  });
}
