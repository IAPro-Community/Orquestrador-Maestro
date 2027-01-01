"use strict";

// Windows PowerShell 5.1 started from PowerShell 7 inherits its PSModulePath
// and does not find Get-FileHash. The scripts must hash files without it.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { findPowerShell, makeTempDir, runInstaller } = require("./test-helpers");

const root = path.resolve(__dirname, "..");
const preferred = findPowerShell();
const shells = [...new Set([preferred, process.platform === "win32" ? "powershell.exe" : null].filter(Boolean))];
const quote = value => `'${value.replaceAll("'", "''")}'`;

test("no PowerShell script depends on Get-FileHash", () => {
  const list = spawnSync("git", ["ls-files", "-z", "*.ps1", "*.psm1"], { cwd: root, encoding: "utf8" });
  assert.equal(list.status, 0, list.stderr);
  const files = list.stdout.split("\0").filter(Boolean);
  assert.ok(files.includes("orquestrador/doctor.ps1"));
  const offenders = files.filter(file => fs.readFileSync(path.join(root, file), "utf8")
    .split(/\r?\n/).some(line => !line.trim().startsWith("#") && /Get-FileHash/i.test(line)));
  assert.deepEqual(offenders, []);
});

test("doctor and sync-skills compare files when Get-FileHash is unavailable", { skip: shells.length ? false : "PowerShell not available" }, t => {
  const dir = makeTempDir("maestro-hash-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, "h");
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex") };
  const install = runInstaller(home, { directory: ".", env });
  assert.equal(install.status, 0, install.stderr);

  const run = (shell, script, args) => {
    const file = path.join(home, ".orquestrador", script);
    const command = `function global:Get-FileHash { throw 'Get-FileHash unavailable' }; & ${quote(file)} -HomePath ${quote(home)} ${args}; exit $LASTEXITCODE`;
    return spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { encoding: "utf8", env });
  };
  const mirrored = path.join(home, ".agents", "skills", "skill-adr", "SKILL.md");
  const original = fs.readFileSync(mirrored);

  for (const shell of shells) {
    const healthy = run(shell, "doctor.ps1", "-Strict");
    assert.equal(healthy.status, 0, `${shell}: ${healthy.stderr}`);
    const clean = run(shell, "sync-skills.ps1", "-Check");
    assert.equal(clean.status, 0, `${shell}: ${clean.stderr}`);
    assert.match(clean.stdout, /^agents\s+canonical\s+skill-adr\s+ok\b/m, `${shell}: ${clean.stdout}`);

    // Same length, so only the content comparison can notice it.
    const changed = Buffer.from(original);
    changed[changed.length - 2] ^= 1;
    fs.writeFileSync(mirrored, changed);
    assert.equal(run(shell, "doctor.ps1", "-Strict").status, 1, `${shell}: doctor must notice the changed file`);
    const drift = run(shell, "sync-skills.ps1", "-Check");
    // A crash would also change the output: require the report and its action.
    assert.equal(drift.status, 0, `${shell}: ${drift.stderr}`);
    assert.match(drift.stdout, /^agents\s+canonical\s+skill-adr\s+update\b/m, `${shell}: ${drift.stdout}`);
    fs.writeFileSync(mirrored, original);
  }
});
