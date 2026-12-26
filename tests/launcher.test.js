"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const launcher = require("../cli/launcher");
const { doctor, format } = require("../cli/launcher/doctor");

const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-launcher-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const makeIsolated = (dir, { marker = true } = {}) => {
  fs.mkdirSync(path.join(dir, "node_modules/.bin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules/@oh-my-pi/pi-coding-agent/src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules/.bin", process.platform === "win32" ? "bun.exe" : "bun"), "");
  fs.writeFileSync(path.join(dir, "node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"), "");
  if (marker) fs.writeFileSync(path.join(dir, launcher.MARKER), JSON.stringify({
    omp: launcher.compat.omp.tested, bun: launcher.compat.bun.install, installedAt: new Date().toISOString()
  }));
};
// exec stub keyed by "<binary basename> <args without cli.ts>"
const fakeExec = table => (command, args) => {
  const key = [path.basename(command).replace(/\.(?:cmd|exe)$/i, ""), ...args.filter(arg => !arg.endsWith("cli.ts"))].join(" ");
  return key in table ? { ok: true, status: 0, stdout: table[key], stderr: "" } : { ok: false, status: 127, stdout: "", stderr: "" };
};

test("version window: tested 19.8.2 up to (excluding) 19.9.0; older/newer refused", () => {
  const cases = { "19.8.2": true, "19.8.9": true, "19.9.0": false, "19.8.1": false, "18.13.3": false, "20.0.0": false, "omp/19.8.3": true, "": false, "x": false };
  for (const [version, expected] of Object.entries(cases)) assert.equal(launcher.satisfies(version, launcher.compat.omp), expected, version);
  assert.equal(launcher.satisfies("1.4.4", { min: launcher.compat.bun.min }), true);
  assert.equal(launcher.satisfies("1.3.9", { min: launcher.compat.bun.min }), false);
});

test("OMP detection: incompatible PATH omp is reported but never used; the isolated install wins", t => {
  const dir = tmp(t);
  const env = { MAESTRO_OMP_DIR: path.join(dir, "iso"), MAESTRO_HOME: dir };
  const old = launcher.detectOmp({ env, exec: fakeExec({ "omp --version": "omp/18.13.3" }) });
  assert.equal(old.compatible, false);
  assert.deepEqual(old.tried.map(entry => [entry.kind, entry.version, entry.compatible]), [["path", "18.13.3", false]]);
  makeIsolated(path.join(dir, "iso"));
  const both = launcher.detectOmp({ env, exec: fakeExec({ "omp --version": "omp/18.13.3", "bun --version": "omp/19.8.2" }) });
  assert.equal(both.compatible, true);
  assert.equal(both.kind, "isolated");
  assert.equal(both.agentDir, path.join(dir, "iso", "agent"));
  const args = launcher.launchArgs(both, ["--model", "x"]);
  assert.deepEqual(args.slice(-6), ["-e", launcher.extensionFile, "-e", launcher.hostModelFile, "--model", "x"]);
  assert.ok(!launcher.launchArgs({ kind: "path", prefix: [] }).includes(launcher.hostModelFile), "an OMP the user set up gets no stand-in model");
  assert.ok(!args.includes("--no-extensions"), "the user's other OMP extensions are not disabled");
  const unmarked = path.join(dir, "other"); makeIsolated(unmarked, { marker: false });
  assert.equal(launcher.detectOmp({ env: { MAESTRO_OMP_DIR: unmarked }, exec: fakeExec({}) }).found, false, "a directory not created by the launcher is not trusted");
  const override = launcher.detectOmp({ env: { MAESTRO_OMP_DIR: path.join(dir, "none"), MAESTRO_OMP_BIN: "/opt/custom-omp" }, exec: (command) => command === "/opt/custom-omp" ? { ok: true, stdout: "omp/19.8.4", stderr: "" } : { ok: false, stdout: "", stderr: "" } });
  assert.deepEqual([override.kind, override.version], ["override", "19.8.4"]);
});

test("install: dry-run changes nothing, refuses a foreign non-empty directory; uninstall only removes what it created", t => {
  const dir = tmp(t);
  const env = { MAESTRO_OMP_DIR: path.join(dir, "iso") };
  const dry = launcher.install({ env, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.match(JSON.stringify(dry.steps), /@oh-my-pi\/pi-coding-agent@19\.8\.2/);
  assert.match(JSON.stringify(dry.steps), /bun@1\.4\.5/);
  assert.equal(fs.existsSync(env.MAESTRO_OMP_DIR), false);
  fs.mkdirSync(env.MAESTRO_OMP_DIR); fs.writeFileSync(path.join(env.MAESTRO_OMP_DIR, "precious.txt"), "mine");
  assert.equal(launcher.install({ env, exec: () => { throw new Error("must not run"); } }).code, "INSTALL_DIR_NOT_OURS");
  assert.equal(launcher.uninstall({ env }).code, "UNINSTALL_NOT_OURS");
  assert.equal(fs.readFileSync(path.join(env.MAESTRO_OMP_DIR, "precious.txt"), "utf8"), "mine");
  fs.rmSync(path.join(env.MAESTRO_OMP_DIR, "precious.txt"));
  const calls = [];
  const done = launcher.install({ env, exec: (command, args) => { calls.push(path.basename(command) + " " + args.join(" ")); return { ok: true, stdout: "", stderr: "" }; } });
  assert.equal(done.ok, true);
  assert.ok(fs.existsSync(path.join(env.MAESTRO_OMP_DIR, launcher.MARKER)));
  assert.match(fs.readFileSync(path.join(env.MAESTRO_OMP_DIR, "agent", "config.yml"), "utf8"), /^setupVersion: 3\nstartup:\n[\s\S]*\ncomposer:\n[\s\S]*\nstatusLine:\n/);
  // Windows cannot start npm.cmd directly: it goes through cmd.exe.
  assert.match(calls[0], process.platform === "win32" ? /^cmd\.exe \/d \/s \/c npm\.cmd install /i : /^npm install /);
  assert.deepEqual(launcher.uninstall({ env }), { ok: true, removed: true, dir: env.MAESTRO_OMP_DIR });
  assert.equal(fs.existsSync(env.MAESTRO_OMP_DIR), false);
  assert.equal(launcher.uninstall({ env }).removed, false);
  const failing = launcher.install({ env, exec: () => ({ ok: false, stderr: "E404 not found\nnpm ERR!", stdout: "" }) });
  assert.equal(failing.code, "INSTALL_NPM_FAILED");
  assert.equal(fs.existsSync(path.join(env.MAESTRO_OMP_DIR, launcher.MARKER)), false, "a failed install is not marked as installed");
});

test("doctor: warns (not fails) about optional pieces, fails on a broken core, always gives an action", t => {
  const dir = tmp(t);
  const env = { MAESTRO_HOME: dir, MAESTRO_OMP_DIR: path.join(dir, "iso"), MAESTRO_NEXUS_BIN: "nexus" };
  const exec = fakeExec({ "git --version": "git version 2.50", "claude --version": "2.1.0 (Claude Code)", "omp --version": "omp/18.13.3", "bun --version": "1.3.9" });
  const report = doctor({ env, exec });
  const byId = Object.fromEntries(report.checks.map(check => [check.id, check]));
  assert.equal(report.ok, true);
  assert.equal(byId.omp.status, "warn");
  assert.match(byId.omp.message, /incompatível: path 18\.13\.3/);
  assert.equal(byId.bun.status, "warn");
  assert.equal(byId.nexus.status, "warn");
  assert.equal(byId["harness-codex"].status, "warn");
  assert.equal(byId.harnesses.status, "ok");
  for (const check of report.checks.filter(check => check.status !== "ok")) assert.ok(check.action, check.id + " has no action");
  assert.ok(!fs.existsSync(path.join(dir, ".orquestrador")), "doctor must not create state");
  const none = doctor({ env, exec: fakeExec({}) });
  assert.equal(none.ok, false);
  assert.equal(none.checks.find(check => check.id === "git").status, "fail");
  assert.match(format(none), /✖ git não encontrado\n\s+→ /);
});

test("bin/maestro-cli.js: help, doctor --json and a dry-run install work without OMP; orquestrador-maestro is untouched", t => {
  const dir = tmp(t);
  const env = { ...process.env, MAESTRO_HOME: dir, MAESTRO_OMP_DIR: path.join(dir, "iso"), PATH: process.env.PATH };
  const bin = path.resolve(__dirname, "../bin/maestro-cli.js");
  const help = spawnSync(process.execPath, [bin, "help"], { env, encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /maestro-cli doctor/);
  const report = JSON.parse(spawnSync(process.execPath, [bin, "doctor", "--json"], { env, encoding: "utf8", timeout: 60000 }).stdout);
  assert.ok(Array.isArray(report.checks) && report.checks.some(check => check.id === "extension" && check.status === "ok"));
  const dry = spawnSync(process.execPath, [bin, "install", "--dry-run"], { env, encoding: "utf8" });
  assert.match(dry.stdout, /Plano \(nada foi executado\)/);
  const pkg = require("../package.json");
  assert.equal(pkg.bin["orquestrador-maestro"], "bin/orquestrador-maestro.js");
  assert.equal(pkg.bin["maestro-cli"], "bin/maestro-cli.js");
  assert.equal(spawnSync(process.execPath, [path.resolve(__dirname, "../bin/orquestrador-maestro.js"), "--help"], { env, encoding: "utf8" }).status, 0);
});

test("maestro-cli help for install, update and uninstall never performs the action", t => {
  const dir = tmp(t);
  const iso = path.join(dir, "iso");
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, MAESTRO_HOME: dir, MAESTRO_OMP_DIR: iso, NEXUS_REAL_HOME: "", PATH: "" };
  const bin = path.resolve(__dirname, "../bin/maestro-cli.js");

  for (const command of ["install", "update"]) {
    for (const flag of ["--help", "-h"]) {
      const result = spawnSync(process.execPath, [bin, command, flag], { env, encoding: "utf8", timeout: 15000 });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /maestro-cli — ambiente de desenvolvimento/);
      assert.equal(fs.existsSync(iso), false, `${command} ${flag} must not create the isolated runtime`);
    }
  }

  makeIsolated(iso);
  for (const flag of ["--help", "-h"]) {
    const result = spawnSync(process.execPath, [bin, "uninstall", flag], { env, encoding: "utf8", timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /maestro-cli — ambiente de desenvolvimento/);
    assert.equal(fs.existsSync(path.join(iso, launcher.MARKER)), true, `uninstall ${flag} must preserve the isolated runtime`);
  }
  const dry = spawnSync(process.execPath, [bin, "uninstall", "--dry-run"], { env, encoding: "utf8", timeout: 15000 });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /nada foi executado/);
  assert.equal(fs.existsSync(path.join(iso, launcher.MARKER)), true, "uninstall --dry-run must preserve the isolated runtime");
});

test("without a compatible OMP the launcher falls back to the classic session", async t => {
  const calls = [];
  const fake = (command, args, options) => { calls.push({ command, args, stdio: options.stdio }); const { EventEmitter } = require("node:events"); const child = new EventEmitter(); setImmediate(() => child.emit("close", 0)); return child; };
  assert.equal(await launcher.fallback(["--project-path", "/x"], fake), 0);
  assert.deepEqual(calls[0].args.slice(1), ["session", "--project-path", "/x"]);
  assert.match(calls[0].args[0], /orquestrador-maestro\.js$/);
});

test("doctor: first launch says the profile will be chosen; a saved profile whose harness is missing fails with a fix", t => {
  const dir = tmp(t);
  const env = { MAESTRO_HOME: dir, MAESTRO_OMP_DIR: path.join(dir, "iso"), MAESTRO_NEXUS_BIN: "nexus" };
  const exec = fakeExec({ "git --version": "git version 2.50", "claude --version": "2.1.0 (Claude Code)" });
  const fresh = Object.fromEntries(doctor({ env, exec, cwd: dir }).checks.map(check => [check.id, check]));
  assert.match(fresh.profile.message, /automaticamente/);
  assert.equal(fresh["profile-harnesses"], undefined);
  fs.mkdirSync(path.join(dir, ".orquestrador"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".orquestrador/interaction-state.json"), JSON.stringify({ profile: "claude-opencode", mode: "maestro" }));
  const saved = doctor({ env, exec, cwd: dir });
  const check = saved.checks.find(item => item.id === "profile-harnesses");
  assert.equal(saved.ok, false);
  assert.match(check.message, /opencode/);
  assert.match(check.action, /\/maestro → Modelos/);
});

test("doctor: outside a Git project, and in a project without tests, it explains what happens", t => {
  const dir = tmp(t);
  const env = { MAESTRO_HOME: dir, MAESTRO_OMP_DIR: path.join(dir, "iso") };
  const outside = doctor({ env, exec: fakeExec({ "git --version": "git version 2.50", "claude --version": "2.1" }), cwd: dir });
  assert.match(outside.checks.find(check => check.id === "project").action, /cd/);
  const inside = doctor({ env, exec: fakeExec({ "git --version": "git version 2.50", "claude --version": "2.1", "git rev-parse --show-toplevel": dir }), cwd: dir });
  const project = inside.checks.find(check => check.id === "project");
  assert.equal(project.status, "warn");
  assert.match(project.message, /sem testes/);
  assert.match(project.action, /revisa o diff/);
});

test("one OMP install serves every Nexus account: the account's XDG directory is not used", { skip: process.platform === "win32" }, () => {
  assert.equal(launcher.dataDir({ NEXUS_REAL_HOME: "/srv/me", XDG_DATA_HOME: "/srv/me/profiles/a/.local/share" }), "/srv/me/.local/share/maestro/omp");
  assert.equal(launcher.dataDir({ XDG_DATA_HOME: "/data" }), "/data/maestro/omp");
  assert.equal(launcher.dataDir({ NEXUS_REAL_HOME: "/srv/me", MAESTRO_OMP_DIR: "/x" }), "/x");
});

test("host settings are added once and the user's own startup section is kept", t => {
  const dir = tmp(t), file = path.join(dir, "config.yml");
  fs.writeFileSync(file, "setupVersion: 3\ntheme: dark\n");
  launcher.seedHost(dir); launcher.seedHost(dir);
  assert.equal(fs.readFileSync(file, "utf8"), "setupVersion: 3\ntheme: dark\nstartup:\n  checkUpdate: false\n  quiet: true\ncomposer:\n  shape: claude\n" +
    "statusLine:\n  preset: custom\n  separator: slash\n  leftSegments: [path, git]\n  rightSegments: []\n  transparent: true\n");
  assert.ok(fs.existsSync(path.join(dir, "foreign-config-reviewed")));
  const edited = "startup:\n  quiet: false\ncomposer:\n  shape: box\nstatusLine:\n  preset: full\n", keys = path.join(dir, "keybindings.yml");
  fs.writeFileSync(file, edited); fs.writeFileSync(keys, "app.thinking.cycle: ctrl+t\n");
  launcher.seedHost(dir);
  assert.equal(fs.readFileSync(file, "utf8"), edited, "the user's own look is kept");
  assert.equal(fs.readFileSync(keys, "utf8"), "app.thinking.cycle: ctrl+t\n");
});

test("maestro-cli orchestrate is available without OMP and bypasses the installer", t => {
  const home = tmp(t);
  const result = spawnSync(process.execPath, [path.resolve(__dirname, "../bin/maestro-cli.js"), "orchestrate", "--help"],
    { encoding: "utf8", env: { HOME: home, PATH: "" }, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--discover/);
  assert.match(result.stdout, /--review/);
  assert.equal(result.stderr, "");
});

test("maestro-cli reports the package version without starting OMP, installing or opening the classic session", t => {
  const dir = tmp(t);
  const tool = path.resolve(__dirname,"../bin/maestro-cli.js");
  const child = spawnSync(process.execPath,[tool,"--version"],{cwd:dir,timeout:15000,
    env:{HOME:dir,USERPROFILE:dir,MAESTRO_HOME:dir,MAESTRO_OMP_DIR:dir,PATH:dir},encoding:"utf8"});
  assert.equal(child.status,0);
  assert.equal(child.stdout.trim(),require("../package.json").version);
  assert.equal(child.stderr,"");
  assert.deepEqual(fs.readdirSync(dir),[]);
});

test("on Windows npm runs through cmd.exe, and a failure without output still says why", t => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => Object.defineProperty(process, "platform", platform));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-launcher-win-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  const calls = [];
  const result = launcher.install({ env: { MAESTRO_OMP_DIR: path.join(dir, "omp") },
    exec: (command, args) => { calls.push([command, args]); return { ok: false, stdout: "", stderr: "", error: { code: "EINVAL" } }; } });
  assert.match(calls[0][0], /cmd\.exe$/i);
  assert.deepEqual(calls[0][1].slice(0, 5), ["/d", "/s", "/c", "npm.cmd", "install"]);
  assert.deepEqual([result.code, result.message], ["INSTALL_NPM_FAILED", "EINVAL"]);
});
