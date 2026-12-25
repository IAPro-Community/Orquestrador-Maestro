"use strict";
// Rollback must consume what the real installer writes, not only hand-built fixtures.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const cli = path.join(__dirname, "..", "bin", "orquestrador-maestro.js");

function installed(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-rollback-real-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, "home");
  const project = path.join(base, "project");
  fs.mkdirSync(home); fs.mkdirSync(project);
  const env = { ...process.env, HOME: home, USERPROFILE: home,
    ORQUESTRADOR_MAESTRO_SKIP_CLI_UPDATE: "1", ORQUESTRADOR_MAESTRO_SKIP_DESKTOP_PLUGIN: "1", ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, "--home-path", home], { cwd: project, env, input: "", encoding: "utf8", timeout: 300000 });
  for (const args of [["install"], ["update", "--non-interactive"]]) {
    const done = run(...args);
    assert.equal(done.status, 0, args.join(" ") + ": " + done.stdout.slice(-2000) + done.stderr.slice(-2000));
  }
  const stamp = run("rollback", "--list").stdout.trim().split("\n").at(-1);
  const reportPath = path.join(home, ".orquestrador-public-backups", stamp, "update-artifacts", "native-skills", "native-skills-report.json");
  return { home, run, stamp, reportPath, report: JSON.parse(fs.readFileSync(reportPath, "utf8")) };
}
const key = operation => (operation.targetRoot + "/" + operation.skill).toLowerCase();

test("the installer's own backup can be restored", { timeout: 600000 }, t => {
  const { run, stamp, report } = installed(t);
  assert.ok(report.operations.length > 0);
  assert.equal(new Set(report.operations.map(key)).size, report.operations.length, "each skill is synchronised once per root");
  const back = run("rollback", "--to", stamp);
  assert.equal(back.status, 0, back.stderr);
});

test("backups written with a repeated no-op entry stay restorable; a conflicting one is refused", { timeout: 600000 }, t => {
  const { run, stamp, report, reportPath } = installed(t);
  const first = report.operations[0];
  const write = extra => fs.writeFileSync(reportPath, JSON.stringify({ ...report, operations: [...report.operations, extra] }));
  write({ ...first, action: "unchanged", installedTreeSha256: "0".repeat(64) });
  const refused = run("rollback", "--to", stamp);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /skill duplicada/);
  write({ ...first, action: "unchanged" }); // what releases up to 1.3.1 left behind
  const back = run("rollback", "--to", stamp);
  assert.equal(back.status, 0, back.stderr);
});
