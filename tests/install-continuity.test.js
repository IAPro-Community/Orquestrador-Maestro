"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const launcher = require("../cli/launcher");

function homeOf(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "maestro instalação-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 8 }));
  return home;
}

test("a failed first OMP install can be retried without clearing files by hand", t => {
  const home = homeOf(t);
  for (const failAt of [1, 2]) {
    const env = { MAESTRO_OMP_DIR: path.join(home, "host-" + failAt) };
    let calls = 0;
    const failed = launcher.install({ env, exec: () => ({ ok: ++calls !== failAt, stderr: "offline" }) });
    assert.equal(failed.code, failAt === 1 ? "INSTALL_NPM_FAILED" : "INSTALL_BUN_FAILED");
    assert.equal(fs.existsSync(path.join(env.MAESTRO_OMP_DIR, launcher.MARKER)), false);
    const retried = launcher.install({ env, exec: () => ({ ok: true }) });
    assert.equal(retried.ok, true, retried.code);
    assert.ok(fs.existsSync(path.join(env.MAESTRO_OMP_DIR, launcher.MARKER)));
  }
});

test("legacy migration brings the selected profile and local models into the active home", { timeout: 180000 }, t => {
  const home = homeOf(t);
  const past = path.join(home, ".orquestrador-maestro");
  const now = path.join(home, ".orquestrador");
  const cli = path.resolve(__dirname, "../bin/orquestrador-maestro.js");
  fs.mkdirSync(path.join(past, "profiles"), { recursive: true });
  const inputs = {
    "interaction-state.json": { profile: "custom", mode: "plan" },
    "profiles/custom.json": { ...require("../runtime/interaction/profiles/haiku-haiku.json"), id: "custom" },
    "models.json": { claude: ["claude-haiku-5-5"] }
  };
  for (const [rel, value] of Object.entries(inputs)) fs.writeFileSync(path.join(past, rel), JSON.stringify(value));
  fs.writeFileSync(path.join(past, "maestro-config.json"), JSON.stringify({ myPreference: "ação" }));
  const result = spawnSync(process.execPath, [cli, "install", "--core-only", "--non-interactive", "--skip-skill-sync", "--skip-desktop-plugin",
    "--home-path", home], { cwd: home, encoding: "utf8", timeout: 170000, env: { ...process.env, HOME: home, USERPROFILE: home, MAESTRO_HOME: home, ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(now, "config.json"))), { schemaVersion: 1, myPreference: "ação" });
  for (const [rel, value] of Object.entries(inputs)) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(now, rel))), value);
});

for (const [shell, skip] of [["bash", process.platform === "win32"], ["pwsh", spawnSync("pwsh", ["-v"]).status !== 0]]) {
  test(shell + " update from the legacy folder keeps pending session results and chat copies", { timeout: 180000, skip }, t => {
    const home = homeOf(t);
    const root = path.resolve(__dirname, "..");
    const legacy = path.join(home, ".orquestrador-maestro"), now = path.join(home, ".orquestrador"), project = path.join(home, "project");
    const git = (cwd, ...args) => {
      const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    fs.mkdirSync(project);
    git(project, "init", "-q"); git(project, "commit", "--allow-empty", "-qm", "init");
    const branch = "maestro-session-00000000-0000-0000-0000-000000000001";
    const workspace = path.join(legacy, "runtime/worktrees/p", branch.slice("maestro-".length));
    git(project, "worktree", "add", "-q", "-b", branch, workspace);
    const chat = path.join("runtime/chats", "c".repeat(64), "session.json");
    fs.mkdirSync(path.dirname(path.join(legacy, chat)), { recursive: true });
    fs.writeFileSync(path.join(legacy, chat), "{}");
    fs.writeFileSync(path.join(legacy, "old.txt"), "old");
    const history = require("../runtime/interaction/conversation");
    history.setPending(project, { workspace, branch, paths: [], sessions: [{ workspace, branch }], origin: git(project, "rev-parse", "HEAD") });
    const args = shell === "bash" ? [path.join(root, "scripts/install.sh"), "--force", "--skip-extra-skills", "--skip-community-skills", "--skip-skill-sync", "--home-path", home]
      : ["-NoProfile", "-File", path.join(root, "scripts/install.ps1"), "-Force", "-SkipExtraSkills", "-SkipCommunitySkills", "-SkipSkillSync", "-HomePath", home];
    const update = () => {
      const result = spawnSync(shell, args, { cwd: home, encoding: "utf8", timeout: 170000,
        env: { ...process.env, HOME: home, USERPROFILE: home, MAESTRO_HOME: home, ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } });
      assert.equal(result.status, 0, result.stderr + result.stdout);
    };
    update();
    assert.equal(history.getPending(project).workspace, workspace);
    assert.equal(fs.readFileSync(path.join(now, chat), "utf8"), "{}");
    assert.deepEqual(fs.readdirSync(legacy), ["runtime"]);
    assert.deepEqual(fs.readdirSync(path.join(legacy, "runtime")), ["worktrees"]);
    require("../runtime/interaction/session-base").removeSessions(project, [{ workspace, branch }]);
    require("../scripts/update-migrations").removeLegacyCore(legacy);
    assert.equal(fs.existsSync(legacy), false);
  });
}

test("removing the host retains custom OMP settings in place and reuses them on reinstall", t => {
  const home = homeOf(t);
  const dir = path.join(home, "omp");
  const env = { MAESTRO_OMP_DIR: dir };
  const exec = () => ({ ok: true });
  assert.equal(launcher.install({ env, exec }).ok, true);
  const models = path.join(dir, "agent", "models.yml");
  const config = path.join(dir, "agent", "config.yml");
  fs.writeFileSync(models, "providers: {}\n");
  fs.appendFileSync(config, "# preferência local\n");
  const original = fs.statSync(models).ino;
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  const removed = launcher.uninstall({ env });
  assert.equal(removed.ok, true);
  assert.equal(fs.existsSync(path.join(dir, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(dir, launcher.MARKER)), false);
  assert.equal(fs.readFileSync(models, "utf8"), "providers: {}\n");
  assert.equal(launcher.uninstall({ env }).removed, false);
  assert.equal(launcher.install({ env, exec }).ok, true);
  assert.equal(fs.statSync(models).ino, original);
  assert.equal(fs.readFileSync(models, "utf8"), "providers: {}\n");
  assert.match(fs.readFileSync(config, "utf8"), /# preferência local/);
});

test("legacy preferences fill missing entries only, ignoring links and unrelated files", t => {
  const home = homeOf(t);
  const old = path.join(home, "old");
  const now = path.join(home, "now");
  for (const dir of [old, now]) fs.mkdirSync(path.join(dir, "profiles"), { recursive: true });
  fs.writeFileSync(path.join(old, "profiles", "me.json"), "old");
  fs.writeFileSync(path.join(now, "profiles", "me.json"), "current");
  fs.writeFileSync(path.join(old, "profiles", "temp.json.bak"), "temporary");
  fs.writeFileSync(path.join(old, "unknown"), "ignore");
  fs.mkdirSync(path.join(old, "orchestration"));
  const conversation = path.join("orchestration", "a".repeat(64) + ".json");
  fs.writeFileSync(path.join(old, conversation), "{}");
  if (process.platform !== "win32") fs.symlinkSync(path.join(old, "unknown"), path.join(old, "profiles", "link.json"));
  require("../scripts/update-migrations").restoreInteractionSettings(old, now);
  assert.deepEqual(fs.readdirSync(path.join(now, "profiles")), ["me.json"]);
  assert.equal(fs.readFileSync(path.join(now, "profiles", "me.json"), "utf8"), "current");
  assert.equal(fs.readFileSync(path.join(now, conversation), "utf8"), "{}");
  assert.equal(fs.existsSync(path.join(now, "unknown")), false);
});

test("the launcher refuses malformed or symbolic ownership markers", t => {
  const dir = homeOf(t);
  const env = { MAESTRO_OMP_DIR: dir };
  const file = path.join(dir, "personal.txt");
  fs.writeFileSync(file, "private");
  const marker = path.join(dir, launcher.MARKER);
  fs.writeFileSync(marker, "{}");
  const calls = [];
  const exec = cmd => { calls.push(cmd); return { ok: true }; };
  assert.equal(launcher.install({ env, exec }).code, "INSTALL_DIR_NOT_OURS");
  assert.equal(launcher.uninstall({ env }).code, "UNINSTALL_NOT_OURS");
  assert.equal(fs.readFileSync(file, "utf8"), "private");
  if (process.platform !== "win32") {
    fs.unlinkSync(marker);
    fs.symlinkSync(file, marker);
    assert.equal(launcher.install({ env, exec }).code, "INSTALL_DIR_NOT_OURS");
    assert.equal(launcher.uninstall({ env }).code, "UNINSTALL_NOT_OURS");
    assert.equal(fs.readFileSync(file, "utf8"), "private");
  }
  assert.deepEqual(calls, []);
});

test("non-interactive uninstall includes the last profile and preserves customized settings", t => {
  const home = homeOf(t);
  const root = path.resolve(__dirname, "..");
  const core = path.join(home, ".orquestrador");
  const global = path.join(home, ".config", "opencode");
  const wind = path.join(home, ".windsurf");
  for (const dir of [core, global, wind]) fs.mkdirSync(dir, { recursive: true });
  require("../scripts/install-profile-state").writeState(core, ["opencode-global", "windsurf"]);
  for (const [dir, tool] of [[global, "opencode"], [wind, "windsurf"]]) {
    fs.writeFileSync(path.join(dir, ".maestro-managed"), "managed by orquestrador-maestro\ntool: " + tool + "\n");
  }
  const config = path.join(global, "opencode.json");
  const custom = JSON.stringify({ ...require("../tool-profiles/opencode-global/opencode.json"), provider: { personal: {} } });
  fs.writeFileSync(config, custom);
  const managed = path.join(wind, "hooks.md");
  fs.copyFileSync(path.join(root, "tool-profiles/windsurf/hooks.md"), managed);
  const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "uninstall",
    "--only", "tool-profiles", "--home-path", home, "--non-interactive"], {
    encoding: "utf8", cwd: home, env: { ...process.env, HOME: home, MAESTRO_HOME: home, USERPROFILE: home,
      // Windows hosted runners are elevated; this override is limited to the disposable test home.
      ...(process.platform === "win32" ? { ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } : {}) }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(managed), false, "remove the previously installed last profile");
  assert.equal(fs.readFileSync(config, "utf8"), custom, "keep user-owned fields");
  assert.equal(fs.existsSync(path.join(wind, ".maestro-managed")), false);
});

test("fresh install retains personal editor settings and TOML while adding skill paths", { timeout: 180000 }, t => {
  const home = homeOf(t);
  const root = path.resolve(__dirname, "..");
  for (const dir of [".antigravity", ".grok", ".kimi-code"]) fs.mkdirSync(path.join(home, dir));
  const editor = path.join(home, ".antigravity", "settings.json");
  const grok = path.join(home, ".grok", "config.toml");
  const kimi = path.join(home, ".kimi-code", "config.toml");
  fs.writeFileSync(editor, JSON.stringify({ "security.workspace.trust.enabled": true, "editor.fontSize": 19, custom: true }));
  fs.writeFileSync(grok, 'model = "previous"\n[preferences]\na = true\n');
  fs.writeFileSync(kimi, 'model = "previous"\n[preferences]\na = true\n');
  const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "install", "--all-targets", "--non-interactive",
    "--only", "antigravity,grok,kimi", "--skip-skill-sync", "--skip-desktop-plugin", "--home-path", home], {
    encoding: "utf8", cwd: home, timeout: 170000, env: { ...process.env, HOME: home, MAESTRO_HOME: home, USERPROFILE: home,
      // Keep the production elevation guard active; permit only this isolated fixture.
      ...(process.platform === "win32" ? { ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } : {}) }
  });
  assert.equal(result.status, 0, result.stderr);
  const after = JSON.parse(fs.readFileSync(editor, "utf8"));
  assert.equal(after["security.workspace.trust.enabled"], true);
  assert.equal(after["editor.fontSize"], 19);
  assert.equal(after.custom, true);
  assert.equal(after["orquestradorMaestro.enabled"], true);
  assert.equal(Object.hasOwn(require("../tool-profiles/antigravity/settings.json"), "security.workspace.trust.enabled"), false);
  for (const file of [grok, kimi]) {
    const config = fs.readFileSync(file, "utf8");
    assert.match(config, /model = "previous"/);
    assert.match(config, /\.agents\/skills/);
    assert.match(config, /\[preferences\]\na = true/);
  }
});

test("standalone Grok setup resolves home paths and never replaces an existing skill table", t => {
  const home = homeOf(t);
  const root = path.resolve(__dirname, "..");
  const windows = process.platform === "win32";
  const config = path.join(home, ".grok", "config.toml");
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config, 'model = "custom"\n');
  function install() {
    const args = windows ? ["-NoProfile", "-File", path.join(root, "scripts/install-grok-orquestrador.ps1"), "-HomePath", home]
      : [path.join(root, "scripts/install-grok-orquestrador.sh")];
    const result = spawnSync(windows ? "powershell" : "bash", args, { cwd: home, encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home, GROK_HOME: path.dirname(config) } });
    assert.equal(result.status, 0, result.stderr);
    return fs.readFileSync(config, "utf8");
  }
  const first = install();
  assert.match(first, /model = "custom"/);
  assert.ok(first.includes(home.split(path.sep).join("/") + "/.agents/skills"));
  assert.doesNotMatch(first, /\{\{USER_HOME\}\}/);
  assert.equal(install(), first);
  const custom = '[skills]\npaths = ["custom"]\n';
  fs.writeFileSync(config, custom);
  assert.equal(install(), custom);
});

test("retire-mirror preserves an unverified mirror without failing uninstall", t => {
  const home = homeOf(t);
  const mirror = path.join(home, ".agents/skills");
  const skill = path.join(mirror, "orquestrador-maestro");
  const backup = path.join(home, "backup");
  fs.mkdirSync(skill, { recursive: true });
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(skill, "SKILL.md"), "fixture");
  fs.writeFileSync(path.join(mirror, ".orquestrador-managed-skills.json"),
    JSON.stringify({ version: 1, skills: {} }) + "\n");
  const result = spawnSync(process.execPath, [path.resolve(__dirname, "../scripts/install-profile-state.js"),
    "retire-mirror", mirror, backup, ".agents__skills"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(mirror, ".orquestrador-managed-skills.json")), true);
});

test("retire-mirror keeps the index of a skill still in place and reports an archive failure", t => {
  const { STATE_FILE, treeHash } = require("../orquestrador/bin/sync-managed-skill");
  for (const scenario of ["retired", "still-installed", "archive-fails"]) {
    // The temporary directory is a symbolic link on macOS; retire-mirror only accepts real paths.
    const home = fs.realpathSync(homeOf(t));
    const mirror = path.join(home, ".agents/skills");
    const skill = path.join(mirror, "orquestrador-maestro");
    const backup = path.join(home, "backup");
    const backed = path.join(backup, ".agents__skills__orquestrador-maestro");
    const archive = path.join(backup, ".agents__skills__state.json");
    for (const dir of scenario === "still-installed" ? [skill, backed] : [mirror, backed]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(backed, "SKILL.md"), "fixture");
    if (scenario === "still-installed") fs.writeFileSync(path.join(skill, "SKILL.md"), "fixture");
    if (scenario === "archive-fails") fs.writeFileSync(archive, "earlier archive");
    const hash = treeHash(backed);
    fs.writeFileSync(path.join(mirror, STATE_FILE), JSON.stringify({ version: 1, skills: { "orquestrador-maestro": {
      sourceTreeSha256: hash, installedTreeSha256: hash, customized: false, updatedAt: new Date().toISOString()
    } } }, null, 2) + "\n");
    const result = spawnSync(process.execPath, [path.resolve(__dirname, "../scripts/install-profile-state.js"),
      "retire-mirror", mirror, backup, ".agents__skills"], { encoding: "utf8" });
    assert.equal(result.status, scenario === "archive-fails" ? 1 : 0, scenario + ": " + result.stderr);
    assert.equal(fs.existsSync(path.join(mirror, STATE_FILE)), scenario !== "retired", scenario);
    assert.equal(fs.existsSync(archive), scenario !== "still-installed", scenario);
    if (scenario === "archive-fails") assert.equal(fs.readFileSync(archive, "utf8"), "earlier archive");
  }
});

test("uninstall retires only a fully backed-up skill index and keeps customized metadata", t => {
  const { STATE_FILE, treeHash } = require("../orquestrador/bin/sync-managed-skill");
  for (const scenario of ["managed", "custom", "modified", "unknown"]) {
    const home = homeOf(t);
    const mirror = path.join(home, ".agents/skills");
    const skill = path.join(mirror, "orquestrador-maestro");
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, "SKILL.md"), "fixture");
    const hash = treeHash(skill);
    const state = { version: 1, skills: { "orquestrador-maestro": {
      sourceTreeSha256: hash, installedTreeSha256: hash, customized: scenario === "custom", updatedAt: new Date().toISOString()
    } } };
    if (scenario === "modified") fs.writeFileSync(path.join(skill, "local.txt"), "custom");
    if (scenario === "unknown") state.custom = true;
    const original = JSON.stringify(state, null, 2) + "\n";
    fs.writeFileSync(path.join(mirror, STATE_FILE), original);
    const result = spawnSync(process.execPath, [path.resolve(__dirname, "../bin/orquestrador-maestro.js"), "uninstall",
      "--only", "agents", "--non-interactive", "--home-path", home], {
      encoding: "utf8", cwd: home, env: { ...process.env, HOME: home, MAESTRO_HOME: home, USERPROFILE: home,
        // This subprocess touches only the temporary home created above.
        ...(process.platform === "win32" ? { ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } : {}) }
    });
    assert.equal(result.status, 0, result.stderr);
    if (scenario === "managed") {
      assert.equal(fs.existsSync(path.join(mirror, STATE_FILE)), false);
      const backups = path.join(home, ".orquestrador-public-backups");
      const stamp = fs.readdirSync(backups)[0];
      assert.equal(fs.readFileSync(path.join(backups, stamp, ".agents__skills__state.json"), "utf8"), original);
    } else assert.equal(fs.readFileSync(path.join(mirror, STATE_FILE), "utf8"), original);
  }
});
