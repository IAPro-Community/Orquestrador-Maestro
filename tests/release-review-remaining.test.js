"use strict";
// Regressions for the last findings of the 1.5.0 review.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");
const { fixture } = require("./fixtures/interactive-session/setup");
const { openUi } = require("./fixtures/omp-ui");

const root = path.resolve(__dirname, "..");
const POSIX = { skip: process.platform === "win32", timeout: 120000 };
const claude = { provider: "claude", model: "claude-haiku-5-5" };
const opencode = { provider: "opencode", model: "opencode/deepseek-v4.1-flash" };
const temp = t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-remaining-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8 }));
  return dir;
};
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };

// ---- pending result and independent review
test("a pending result cannot be applied once the project starts to require an independent review", async t => {
  const f = fixture(); t.after(f.cleanup);
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  const branch = "maestro-session-00000000-0000-0000-0000-000000000001";
  const workspace = path.join(f.tmp, branch.slice("maestro-".length));
  f.git("worktree", "add", "-q", "-b", branch, workspace);
  fs.writeFileSync(path.join(workspace, "form.js"), "exports.validName = name => name.trim() !== '';\n");
  const last = { workspace, branch, origin: f.git("rev-parse", "HEAD"), paths: ["form.js"], risk: { changeClass: "security", highRisk: true } };
  const save = reviewed => recordPending(f.root, { last: { ...last, ...(reviewed ? { review: { verdict: "approve" } } : {}) }, state: last, task: "ajuste", extra: { verified: true } });
  const policy = enabled => write(path.join(f.root, ".orquestrador/config.json"), JSON.stringify({ features: { independentReview: enabled } }));
  const seen = [];
  const settle = pending => settleResult(f.root, pending, view => { seen.push(view.reviewMissing); return "apply"; });

  policy(true);
  assert.equal((await settle(save(false))).code, "APPLY_REVIEW_REQUIRED");
  assert.match(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), /return true/);
  assert.ok(fs.existsSync(workspace), "the result is kept");
  // The rule may also appear while the question is open.
  policy(false);
  const pending = save(false);
  const changed = await settleResult(f.root, pending, () => { policy(true); return "apply"; });
  assert.equal(changed.code, "APPLY_REVIEW_REQUIRED");
  assert.equal((await settle(save(true))).ok, true, "a reviewed result is unaffected");
  assert.deepEqual(seen, [true, false]);
});

test("a result without a required review offers no way to apply it", POSIX, async t => {
  const s = await openUi(t);
  await s.say("corrigir a autenticação do cadastro", "Sim", "Executar", undefined);
  write(path.join(s.f.root, ".orquestrador/config.json"), JSON.stringify({ features: { independentReview: true } }));
  await s.say("", "Resultado pendente", undefined);
  const decision = s.dialogs.find(dialog => /exige revisão independente/.test(dialog.title));
  assert.ok(decision, s.dialogs.map(dialog => dialog.title).join("\n---\n"));
  assert.ok(!decision.options.some(option => option.startsWith("Aplicar")), decision.options.join(" | "));
});

// ---- menu, roles and cancellation
test("a deleted active profile still opens the menu that offers another one", POSIX, async t => {
  const s = await openUi(t, { profile: { version: 2, id: "meu", planner: claude, executor: claude } });
  fs.rmSync(path.join(s.f.home, ".orquestrador/profiles/meu.json"));
  await s.say("corrigir cadastro");
  assert.equal(s.calls().filter(Boolean).length, 0, "nothing runs without a profile");
  assert.match(JSON.stringify(s.notes), /Escolha outro em \/maestro/);
  await s.say("", "Modelos", "Econômico");
  await s.say("corrigir cadastro", "Sim", "Aplicar");
  assert.match(s.read("form.js"), /trim\(\)/);
});

test("OpenCode as planner or reviewer is refused before any call", async () => {
  const { executeTaskSession, loadProfileV2 } = require("../runtime/interaction/task-session");
  let detected = 0;
  const provider = { detect: async () => { detected++; return { installed: true, version: "2.4.6" }; }, supportsExplicitModelLock: () => true, observeModelLock() {} };
  const app = { providers: new Map([["claude", provider], ["opencode", provider]]) };
  for (const roles of [{ planner: opencode, executor: claude }, { planner: claude, executor: claude, reviewer: opencode, review: "always" }]) {
    await assert.rejects(executeTaskSession({ app, projectPath: root, profile: loadProfileV2({ version: 2, id: "x", ...roles }), task: "a", approvedPlannerUse: true }),
      { code: "PROVIDER_ROLE_UNSUPPORTED" });
  }
  assert.equal(detected, 0);
});

test("cancelling during the account check ends the session at once and creates no copy", { timeout: 8000 }, async t => {
  const f = fixture(); t.after(f.cleanup);
  const { executeTaskSession, loadProfileV2 } = require("../runtime/interaction/task-session");
  const provider = { detect: async () => ({ installed: true, version: "2.0.0" }), supportsExplicitModelLock: () => true, observeModelLock() {} };
  const controller = new AbortController();
  let received;
  const accounts = { resolve: (_ref, options) => { received = options.signal; setTimeout(() => controller.abort(), 50); return new Promise(() => {}); } };
  const role = { ...claude, account: "claude:um" };
  let copies = 0;
  const started = Date.now();
  const alive = setTimeout(() => {}, 15000); // a regression must fail this test, not end the whole file
  t.after(() => clearTimeout(alive));
  await assert.rejects(executeTaskSession({ app: { providers: new Map([["claude", provider]]) }, projectPath: f.root, task: "a", approvedPlannerUse: true,
    profile: loadProfileV2({ version: 2, id: "x", planner: role, executor: role }), accounts, signal: controller.signal,
    manager: { createSessionWorktree: () => { copies++; } } }), { code: "SESSION_CANCELLED" });
  assert.ok(Date.now() - started < 5000);
  assert.equal(copies, 0);
  assert.equal(received, controller.signal, "the program being asked is stopped too");
});

test("cancelling the Nexus query stops its process", POSIX, async t => {
  const dir = temp(t), bin = path.join(dir, "nexus"), pid = path.join(dir, "pid");
  write(bin, "#!/usr/bin/env node\nrequire('node:fs').writeFileSync(" + JSON.stringify(pid) + ", String(process.pid)); setTimeout(() => {}, 20000);\n", 0o700);
  const controller = new AbortController();
  const query = require("../runtime/accounts/nexus").createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: bin } }).resolve("claude:um", { signal: controller.signal });
  while (!fs.existsSync(pid) || !fs.readFileSync(pid, "utf8")) await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort();
  const asked = Date.now();
  await assert.rejects(query);
  assert.ok(Date.now() - asked < 5000, "the cancellation waited for the program");
  // A busy machine may take a moment to end it; left alone, the program would go on for 20 seconds.
  const alive = () => { try { return process.kill(Number(fs.readFileSync(pid, "utf8")), 0); } catch (error) { assert.equal(error.code, "ESRCH"); return false; } };
  while (alive() && Date.now() - asked < 5000) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(alive(), false);
});

test("without isolation, project scripts run only after the plan is confirmed", POSIX, async t => {
  const dir = temp(t), stub = path.join(dir, "no-isolation.js");
  write(stub, "require(" + JSON.stringify(path.join(root, "runtime/verification/session-command.js")) + ").isolationTool = () => null;\n");
  const s = await openUi(t, { confirmPlans: false, env: { NODE_OPTIONS: "--require " + stub } });
  await s.say("corrigir cadastro", "Sim", "Cancelar");
  assert.ok(s.calls().every(call => call !== "implement"), "refusing the plan runs nothing else");
});

test("isolated checks do not see the folders where credentials are kept", { skip: !require("../runtime/verification/session-command").isolationTool() && "bubblewrap" }, t => {
  const { hidePrivateHome, sessionCommand } = require("../runtime/verification/session-command");
  const home = temp(t);
  write(path.join(home, ".ssh/id"), "synthetic"); write(path.join(home, ".netrc"), "synthetic"); write(path.join(home, "notes.txt"), "visible");
  assert.deepEqual(hidePrivateHome([home]), ["--tmpfs", path.join(home, ".ssh"), "--ro-bind", "/dev/null", path.join(home, ".netrc")]);
  const tree = path.join(home, "tree");
  fs.mkdirSync(tree); execFileSync("git", ["init", "-q"], { cwd: tree });
  const saved = process.env.NEXUS_REAL_HOME;
  process.env.NEXUS_REAL_HOME = home;
  t.after(() => { if (saved === undefined) delete process.env.NEXUS_REAL_HOME; else process.env.NEXUS_REAL_HOME = saved; });
  const c = sessionCommand("/bin/sh", ["-c", "cat ../notes.txt; cat ../.netrc; cat ../.ssh/id 2>/dev/null; true"], tree, process.env);
  assert.equal(spawnSync(c.command, c.args, { env: c.env, encoding: "utf8" }).stdout, "visible");
});

// ---- classic interview
test("cancelling the offline interview is a cancellation; skipping is not", async t => {
  const prompts = require("@clack/prompts");
  const file = require.resolve("@clack/prompts"), original = require.cache[file].exports;
  t.after(() => { require.cache[file].exports = original; });
  const { DynamicInterviewer } = require("../runtime/planner/dynamic-interviewer");
  const answer = value => { require.cache[file].exports = { ...prompts, note() {}, text: async () => value, select: async () => value, isCancel: v => typeof v === "symbol" }; };
  answer(Symbol("cancel"));
  assert.equal((await new DynamicInterviewer({ resolvedSkills: [], preflightFacts: {}, skillsRoot: root }).runInteractive()).status, "CANCELLED");
  answer("skip");
  assert.equal((await new DynamicInterviewer({ resolvedSkills: [], preflightFacts: {}, skillsRoot: root }).runInteractive()).status, undefined);
});

test("OpenCode plans the classic commands read-only and never writes to the project", POSIX, async t => {
  const { OpenCodeAdapter } = require("../runtime/providers");
  const { planningScope } = require("../runtime/planner/intent-refiner");
  for (const version of ["1.9.0", "2.4.6"]) {
    const dir = temp(t), project = path.join(dir, "project"), log = path.join(dir, "log.json"), bin = path.join(dir, "opencode");
    write(path.join(project, "a.txt"), "a");
    write(bin, `#!/usr/bin/env node
      if (process.argv.includes("--version")) { console.log("opencode v${version}"); process.exit(0); }
      const fs = require("node:fs"), file = ".opencode/opencode.json";
      fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), env: process.env.OPENCODE_CONFIG_CONTENT,
        policy: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null, prompt: process.argv.at(-1) }));
      console.log("ok");\n`, 0o700);
    const handle = await new OpenCodeAdapter({ executable: bin }).execute({ prompt: "PERGUNTA", model: "default", ...planningScope("opencode", project) });
    assert.equal((await handle.result).exitCode, 0);
    const seen = JSON.parse(fs.readFileSync(log, "utf8"));
    assert.deepEqual(fs.readdirSync(project), ["a.txt"]);
    if (version.startsWith("1")) {
      const { permission } = JSON.parse(seen.env);
      assert.deepEqual([permission["*"], permission.edit, permission.bash, permission.read], ["deny", "deny", "deny", "allow"]);
      assert.equal(seen.cwd, project);
    } else {
      const last = action => seen.policy.permissions.filter(rule => rule.action === action).at(-1).effect;
      assert.deepEqual(["*", "edit", "shell", "read"].map(last), ["deny", "deny", "deny", "allow"]);
      assert.notEqual(seen.cwd, project);
      assert.match(seen.prompt, /read-only[\s\S]*PERGUNTA$/);
      assert.equal(fs.existsSync(seen.cwd), false, "the private folder is removed");
    }
  }
});

// ---- worktree links
test("a session copy keeps versioned links to the project itself and drops every other link", POSIX, async t => {
  const f = fixture(); t.after(f.cleanup);
  const link = (target, name) => { fs.mkdirSync(path.dirname(path.join(f.root, name)), { recursive: true }); fs.symlinkSync(target, path.join(f.root, name)); };
  fs.writeFileSync(path.join(f.root, ".env"), "SYNTHETIC=1\n");
  link("form.js", "alias.js"); link("../test", "src/tests"); link("alias.js", "chain.js");
  link(".env", "secret.txt"); link(".git", "meta"); link("missing", "dangling"); link(path.join(f.root, "form.js"), "absolute.js"); link("../home", "outside"); link(".", "self");
  f.git("add", "-A", "-f"); f.git("commit", "-qm", "links");
  const { WorkspaceManager } = require("../runtime/workspaces");
  const w = await new WorkspaceManager({ sessionRootDirectory: path.join(f.tmp, "sessions") })
    .createSessionWorktree({ repositoryPath: f.root, projectId: "p", sessionId: "s", includeWorkingTree: false });
  const kept = ["alias.js", "src/tests", "chain.js", "secret.txt", "meta", "dangling", "absolute.js", "outside", "self"]
    .filter(name => fs.lstatSync(path.join(w.path, name), { throwIfNoEntry: false }));
  assert.deepEqual(kept, ["alias.js", "src/tests", "chain.js"]);
  assert.match(fs.readFileSync(path.join(w.path, "chain.js"), "utf8"), /validName/);
});

// ---- installer
test("a comment or value that mentions skills does not stop the TOML paths from being added", t => {
  const run = (profile, before) => {
    const dir = temp(t), destination = path.join(dir, "config.toml");
    fs.writeFileSync(destination, before);
    const result = spawnSync(process.execPath, [path.join(root, "scripts/install-profile-file.js"), "install",
      path.join(root, "tool-profiles", profile, "config.toml"), destination, path.join(dir, "backup"), dir], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return fs.readFileSync(destination, "utf8");
  };
  const profiles = Object.fromEntries(["grok", "kimi"].map(name => [name, fs.readdirSync(path.join(root, "tool-profiles")).find(dir => dir.includes(name))]));
  assert.match(run(profiles.grok, 'model = "skills-model"\n# minhas skills\n'), /^\[skills\]$/m);
  assert.match(run(profiles.kimi, "# extra_skill_dirs fica para depois\nmodel = 'x'\n"), /^extra_skill_dirs\s*=/m);
  for (const own of ["[skills]\na = 1\n", "[ skills ]\na = 1\n", '["skills"]\na = 1\n', "skills.a = 1\n", "[skills.extra]\na = 1\n", "[[skills]]\na = 1\n", "skills = {}\n"]) {
    assert.equal(run(profiles.grok, own), own);
  }
  assert.equal(run(profiles.kimi, "extra_skill_dirs = []\n"), "extra_skill_dirs = []\n");
});

test("enabled integrations survive the move from the legacy folder; a broken record does not", t => {
  const { restoreInteractionSettings } = require("../scripts/update-migrations");
  const state = JSON.stringify({ schemaVersion: 1, targets: { codex: { enabled: true } } });
  const move = (legacyText, currentText) => {
    const dir = temp(t), legacy = path.join(dir, "old"), staged = path.join(dir, "new"), file = path.join(staged, "install-state.json");
    write(path.join(legacy, "install-state.json"), legacyText); fs.mkdirSync(staged);
    if (currentText) fs.writeFileSync(file, currentText);
    restoreInteractionSettings(legacy, staged);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  };
  assert.equal(move(state), state);
  assert.equal(move(state, "current"), "current", "the active record wins");
  assert.equal(move("{broken"), null);
});

test("uninstall leaves customized, edited and unknown skills in place", t => {
  const { STATE_FILE, treeHash } = require("../orquestrador/bin/sync-managed-skill");
  const { mirrorsToKeep } = require("../scripts/install-profile-state");
  const home = temp(t), mirror = path.join(home, ".agents/skills");
  const names = ["managed", "custom", "edited", "unknown"];
  for (const name of names) write(path.join(mirror, name, "SKILL.md"), name);
  const shipped = "orquestrador-maestro";
  const source = ["orquestrador/skills", "codex/skills", "skill-library/community-skills"].map(dir => path.join(root, dir, shipped)).find(dir => fs.existsSync(dir));
  fs.cpSync(source, path.join(mirror, shipped), { recursive: true });
  const skills = Object.fromEntries(["managed", "custom", "edited"].map(name => { const hash = treeHash(path.join(mirror, name));
    return [name, { sourceTreeSha256: hash, installedTreeSha256: hash, customized: name === "custom", updatedAt: new Date().toISOString() }]; }));
  fs.writeFileSync(path.join(mirror, STATE_FILE), JSON.stringify({ version: 1, skills }, null, 2) + "\n");
  fs.appendFileSync(path.join(mirror, "edited/SKILL.md"), " minha edição");
  assert.deepEqual(mirrorsToKeep(mirror, root, [...names, shipped]), ["custom", "edited", "unknown"]);
});

test("the real uninstall keeps a customized skill and its dry run says so", { timeout: 180000 }, t => {
  const { STATE_FILE } = require("../orquestrador/bin/sync-managed-skill");
  const home = temp(t), mirror = path.join(home, ".agents/skills"), skill = path.join(mirror, "orquestrador-maestro/SKILL.md");
  write(skill, "minha versão");
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "uninstall", "--only", "agents", "--non-interactive", "--home-path", home, ...args],
      { encoding: "utf8", cwd: home, env: { ...process.env, HOME: home, MAESTRO_HOME: home, USERPROFILE: home, ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.equal(fs.existsSync(path.join(mirror, STATE_FILE)), false);
  const plan = cli("--dry-run");
  assert.match(plan, /Would keep skill[^\n]*orquestrador-maestro/);
  assert.doesNotMatch(plan, /Would remove synced mirror[^\n]*orquestrador-maestro/);
  cli();
  assert.equal(fs.readFileSync(skill, "utf8"), "minha versão");
});

test("the bootstrap changes nothing when its version is not on npm", POSIX, t => {
  const home = temp(t), bin = path.join(home, "bin"), log = path.join(home, "npm.log");
  write(path.join(bin, "npm"), "#!/bin/sh\necho \"$*\" >> " + JSON.stringify(log) + "\n[ \"$1\" = view ] && exit 1\nexit 0\n", 0o700);
  const result = spawnSync("bash", [path.join(root, "scripts/bootstrap-install.sh")],
    { encoding: "utf8", env: { ...process.env, HOME: home, SHELL: "/bin/bash", PATH: bin + path.delimiter + process.env.PATH } });
  if (process.getuid?.() === 0) return; // refused earlier for root
  assert.equal(result.status, 1);
  assert.match(result.stderr, /não está disponível no npm\. Nada foi alterado/);
  assert.match(fs.readFileSync(log, "utf8"), /^view [^\n]+\n$/, "no other npm command ran");
  assert.deepEqual(fs.readdirSync(home).sort(), ["bin", "npm.log"]);
});

test("the isolated OMP script does not occupy the launcher's own folder", POSIX, t => {
  const home = temp(t);
  const result = spawnSync("sh", [path.join(root, "scripts/omp-isolated-install.sh")], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /maestro-cli install/);
  assert.deepEqual(fs.readdirSync(home), []);
});

// ---- Windows npm shims (parsed the same way on any system)
test("an npm .cmd shim is started directly, without a shell", () => {
  const { resolveCommand } = require("../runtime/providers/windows-command");
  const head = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n";
  const shim = (program, script, flags = "") => head + "IF EXIST \"%dp0%\\" + program + ".exe\" (\r\n  SET \"_prog=%dp0%\\" + program + ".exe\"\r\n) ELSE (\r\n  SET \"_prog=" + program +
    "\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\" " + flags + " \"%dp0%\\" + script + "\" %*\r\n";
  const files = {
    "C:\\npm\\codex.cmd": shim("node", "node_modules\\@openai\\codex\\bin\\codex.js"),
    "C:\\npm\\omp.cmd": shim("bun", "node_modules\\omp\\cli.ts", "--smol"),
    "C:\\npm\\claude.cmd": head + "\"%dp0%\\node_modules\\claude\\claude.exe\"   %*\r\n",
    "C:\\npm\\custom.cmd": "@echo off\r\nset X=1 & something \"%1\"\r\n",
    "C:\\tools\\bun.exe": "", "C:\\tools\\git.exe": "", "C:\\tools\\codex.exe": ""
  };
  const options = { platform: "win32", env: { Path: "C:\\npm;\"C:\\tools\"" }, isFile: file => file in files, read: file => files[file] };
  const resolve = name => { const { command, prefix } = resolveCommand(name, options); return [command, ...prefix]; };
  assert.deepEqual(resolve("codex"), [process.execPath, "C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js"]);
  assert.deepEqual(resolve("omp"), ["C:\\tools\\bun.exe", "--smol", "C:\\npm\\node_modules\\omp\\cli.ts"]);
  assert.deepEqual(resolve("claude"), ["C:\\npm\\node_modules\\claude\\claude.exe"]);
  assert.deepEqual(resolve("git"), ["C:\\tools\\git.exe"]);
  assert.deepEqual(resolve("custom"), ["custom"], "an unknown batch file is never interpreted");
  assert.deepEqual(resolve("absent"), ["absent"]);
  assert.deepEqual(resolveCommand("codex", { ...options, platform: "linux" }), { command: "codex", prefix: [] });
});

test("on Windows, an npm-installed client is detected and receives its arguments intact", { skip: process.platform !== "win32" }, async t => {
  const dir = temp(t);
  write(path.join(dir, "node_modules/fake/cli.js"), "console.log(process.argv.includes('--version') ? '1.2.3' : JSON.stringify(process.argv.slice(2)))");
  write(path.join(dir, "fakeclient.cmd"), "@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nSET \"_prog=node\"\r\n\"%_prog%\"  \"%dp0%\\node_modules\\fake\\cli.js\" %*\r\n");
  const saved = process.env.PATH;
  process.env.PATH = dir + ";" + saved;
  t.after(() => { process.env.PATH = saved; });
  const { detectExecutable, startProcess } = require("../runtime/providers/process-execution");
  assert.equal((await detectExecutable({ executable: "fakeclient", providerId: "codex" })).version, "1.2.3");
  const prompt = 'a "b" & echo %PATH% ^ | c';
  const result = await startProcess({ executable: "fakeclient", args: ["run"], providerId: "codex", request: { prompt, workspacePath: dir } }).result;
  assert.deepEqual(JSON.parse(result.stdout), ["run", prompt]);
});

// ---- memory
test("imported memory is redacted on import and again when an old record reaches a briefing", t => {
  const { Memory } = require("../orquestrador/bin/memory.js");
  const { buildBrief } = require("../orquestrador/bin/context-brief.js");
  const { resolveGitContext } = require("../orquestrador/lib/git-context.js");
  const f = fixture(); t.after(f.cleanup);
  const memory = new Memory({ baseDir: path.join(f.tmp, "memory") });
  const id = resolveGitContext(f.root).repositoryId;
  const secret = "synthetic" + "-value-1234";
  const row = { schemaVersion: 1, id: "obs_00000000000000a1", timestamp: new Date().toISOString(), type: "discovery", summary: "cadastro usa password=" + secret,
    details: "password=" + secret, files: [], tags: ["cadastro"], source: { note: "password=" + secret }, scope: { level: "repository", repositoryId: id }, capturePolicy: "KEEP" };
  const result = memory.importData(id, [row]);
  assert.equal(result.imported, 1, JSON.stringify(result.rejected));
  const file = memory.getObservationsFile(id);
  assert.ok(!fs.readFileSync(file, "utf8").includes(secret));
  // A record imported by an earlier version.
  fs.writeFileSync(file, JSON.stringify({ ...row, project: id, verified: false, verifier: "", verifiedAt: null }) + "\n");
  const brief = buildBrief({ projectPath: f.root, task: "investigate cadastro performance", maxChars: 8000, memory });
  const text = typeof brief === "string" ? brief : JSON.stringify(brief);
  assert.match(text, /cadastro usa/);
  assert.ok(!text.includes(secret));
});

// ---- certification
test("refused requests alone never certify a provider", () => {
  const { certificationVerdict } = require("./fixtures/certification-verdict");
  const both = { requested: ["codex", "claude"], available: ["codex", "claude"] };
  const ran = providerId => ({ providerId, status: "PASS", runStatus: "completed" });
  const refused = { providerId: "codex", status: "PASS", rejectedAtSubmit: "X" };
  assert.equal(certificationVerdict({ ...both, cases: [refused] }), "NOT_EXECUTED");
  assert.equal(certificationVerdict({ ...both, cases: [ran("codex"), refused] }), "PARTIAL");
  assert.equal(certificationVerdict({ ...both, cases: [ran("codex"), ran("claude"), refused] }), "PASS");
  assert.equal(certificationVerdict({ ...both, cases: [ran("codex"), ran("claude"), { ...refused, status: "FAIL" }] }), "PARTIAL");
});
