"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { runSkillSync } = require("./test-helpers.js");

const ROOT = path.resolve(__dirname, "..");

test("targets sync uses the bundled core when .orquestrador only contains target state", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-target-sync-fallback-")));
  try {
    const partialCore = path.join(home, ".orquestrador");
    fs.mkdirSync(partialCore, { recursive: true });
    fs.writeFileSync(path.join(partialCore, "INSTALL_STATE.json"), "{}\n", "utf8");

    const shellSync = path.join(ROOT, "orquestrador", "sync-skills.sh");
    const result = runSkillSync(shellSync, home, { only: "codex" });
    assert.equal(result.status, 0, `native sync failed:\n${result.stderr}\n${result.stdout}`);
    assert.ok(fs.existsSync(path.join(home, ".codex", "skills", "orquestrador-maestro", "SKILL.md")));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("mandatory skills listed in the target policy have only one rollback entry per destination", t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-sync-report-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const shell = path.join(ROOT, "orquestrador", "sync-skills.sh");
  const artifacts = path.join(home, "backup", "update-artifacts", "native-skills");
  const options = { only: "codex" };
  const install = runSkillSync(shell, home, options);
  assert.equal(install.status, 0, install.stderr);
  const skill = path.join(home, ".codex", "skills", "orquestrador-maestro", "SKILL.md");
  fs.appendFileSync(skill, "\nLocal note\n");
  const update = runSkillSync(shell, home, { ...options, env: { ORQUESTRADOR_UPDATE_ARTIFACTS: artifacts } });
  assert.equal(update.status, 0, update.stderr);
  const { operations } = JSON.parse(fs.readFileSync(path.join(artifacts, "native-skills-report.json"), "utf8"));
  const keys = operations.map(op => (op.targetRoot + "/" + op.skill).toLowerCase());
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(operations.filter(op => op.skill === "orquestrador-maestro").length, 1);
  assert.match(fs.readFileSync(skill, "utf8"), /Local note/);
});
