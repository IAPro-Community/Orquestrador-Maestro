"use strict";

// Findings of the independent review of the 1.5.0 release candidate.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const temp = (t) => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-rc0-")));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
};

const SAMPLES = [
  "Authorization: Bearer FAKE_CRED_1",
  "Authorization: Basic RkFLRV9DUkVEXzE=",
  "authorization: basic RkFLRV9DUkVEXzE=",
  "Proxy-Authorization: Digest username=\"x\", response=\"FAKE_CRED_1\"",
  "curl -H 'Authorization: Token FAKE_CRED_1' https://example.com",
  "{\"password\":\"FAKE_CRED_1\"}",
  "{\"password\":\"FAKE VALUE 1234\"}",
  "{\\\"client_secret\\\":\\\"FAKE_CRED_1\\\"}",
  "DB_PASSWORD=\"FAKE VALUE 1234\"",
  "DB_PASSWORD='FAKE VALUE 1234'",
  "api_key=FAKE_CRED_1"
];
const LEAK = /FAKE_CRED|FAKE VALUE|VALUE 1234|RkFLRV9DUkVEXzE/;

test("memory and diagnostics hide the whole credential, not just its first word", () => {
  const memory = Object.create(require("../orquestrador/bin/memory").Memory.prototype);
  const { sanitizeDiagnostic } = require("../runtime/telemetry/diagnostic-sanitizer");
  for (const sample of SAMPLES) {
    assert.doesNotMatch(memory.redactContent(sample), LEAK, `memory: ${sample}`);
    assert.doesNotMatch(sanitizeDiagnostic(sample), LEAK, `diagnostic: ${sample}`);
    const once = memory.redactContent(sample);
    assert.equal(memory.redactContent(once), once, `memory is stable: ${sample}`);
  }
  assert.doesNotMatch(sanitizeDiagnostic("deploy --password \"FAKE VALUE 1234\" --color"), LEAK);
  for (const text of ["Basic usage of the parser", "the bearer authentication flow", "tokens: 5000 of 8000", "basic validation in form.js"]) {
    assert.equal(memory.redactContent(text), text);
  }
  assert.equal(sanitizeDiagnostic("Basic usage failed with exit code 1"), "Basic usage failed with exit code 1");
  assert.deepEqual(memory.redactValue({ tool: "x", nested: { accessToken: "plain", password: "plain", files: ["a.js"] } }),
    { tool: "x", nested: { accessToken: "[REDACTED]", password: "[REDACTED]", files: ["a.js"] } });
});

test("credential redaction stays fast on long hostile input", () => {
  const memory = Object.create(require("../orquestrador/bin/memory").Memory.prototype);
  const { sanitizeDiagnostic } = require("../runtime/telemetry/diagnostic-sanitizer");
  const { isDeniedCommand } = require("../runtime/governance/policy-enforcer");
  for (const unit of ["password=\"", "basic aaaaaaa", "authorization: ", "secret\\\"", "bearer a"]) {
    const text = unit.repeat(Math.ceil(100000 / unit.length));
    const started = Date.now();
    memory.redactContent(text);
    sanitizeDiagnostic(text);
    assert.ok(Date.now() - started < 5000, unit);
  }
  for (const unit of [" -c", " -x", " -C a", " --git-dir -c"]) {
    const started = Date.now();
    isDeniedCommand("git" + unit.repeat(20000));
    assert.ok(Date.now() - started < 5000, unit);
  }
});

test("git push and commit are refused in every way of writing them", () => {
  const { isDeniedCommand, isDeniedArgv } = require("../runtime/governance/policy-enforcer");
  for (const verb of ["push", "commit"]) {
    for (const command of [`git ${verb}`, `git.exe ${verb}`, `/usr/bin/git ${verb}`, `C:\\Git\\bin\\git.exe ${verb}`, `git -C dir ${verb}`,
      `git -C "my dir" ${verb}`, `git -c user.name=x -c a=b ${verb}`, `git --git-dir=.git --no-pager ${verb}`, `git --git-dir .git ${verb}`, `true && git -C . ${verb} -m x`]) {
      assert.equal(isDeniedCommand(command)?.rule, `deny:git-${verb}`, command);
    }
    for (const [command, args] of [["git", ["-C", "my dir", verb]], ["/usr/bin/git", [verb]], ["C:\\Git\\git.EXE", ["--no-pager", verb]]]) {
      assert.equal(isDeniedArgv(command, args)?.rule, `deny:git-${verb}`, [command, ...args].join(" "));
    }
  }
  for (const command of ["git -C dir status", "git -C dir log --oneline", "git --no-pager diff", "git -c color.ui=never log -1", "node git-push.js", "cat docs/git/push.md"]) {
    assert.equal(isDeniedCommand(command), null, command);
  }
  assert.equal(isDeniedArgv("git", ["log", "--grep=manual git commit"]), null);
});

test("the edit hook keeps the declared project as its limit after the session changes folder", (t) => {
  const base = temp(t);
  const a = path.join(base, "a"), b = path.join(base, "b"), home = path.join(base, "home");
  for (const directory of [a, b, home]) fs.mkdirSync(directory);
  const { preToolResponse } = require("../runtime/integrations/harness/pre-tool-guard");
  const decide = (cwd, file) => preToolResponse({ hook_event_name: "PreToolUse", tool_name: "Write", cwd, tool_input: { file_path: file } },
    { projectDir: a, home }).hookSpecificOutput?.permissionDecision;
  assert.equal(decide(b, path.join(b, "x.js")), "deny");
  assert.equal(decide(b, "x.js"), "deny");
  assert.equal(decide(b, path.join(a, "x.js")), undefined);
  assert.equal(decide(a, "x.js"), undefined);
  assert.equal(fs.existsSync(path.join(b, ".orquestrador")), false);
});

test("the stored context names its sources without copying project content", () => {
  const { persistedContextContract, normalizeContextContract } = require("../runtime/planner/context-contract");
  const context = { items: [{ key: "rules", kind: "FACT", value: "api_key=FAKE_CRED_1", sources: ["AGENTS.md"] }] };
  const stored = persistedContextContract(context);
  assert.doesNotMatch(JSON.stringify(stored), LEAK);
  assert.deepEqual(stored.selected[0].sources, ["AGENTS.md"]);
  assert.match(stored.selected[0].valueSha256, /^[0-9a-f]{64}$/);
  assert.equal(normalizeContextContract(context).selected[0].value, "api_key=FAKE_CRED_1");
});

test("tests pytest collects by name are protected like the others", (t) => {
  const project = temp(t);
  execFileSync("git", ["init", "-q"], { cwd: project });
  for (const file of ["test_orders.py", "src/test_orders.py", "src/latest_orders.py"]) {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), "x = 1\n");
  }
  execFileSync("git", ["add", "-A"], { cwd: project });
  const { isTestPath } = require("../runtime/verification/input-integrity");
  assert.equal(isTestPath("test_orders.py"), true);
  assert.equal(isTestPath("src/test_orders.py"), true);
  assert.equal(isTestPath("src/latest_orders.py"), false);
});

test("a session without a content record is kept when any file changed", (t) => {
  const project = temp(t);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: project, encoding: "utf8" });
  git("init", "-q");
  fs.writeFileSync(path.join(project, "a.txt"), "a\n");
  git("add", "-A"); git("commit", "-qm", "base");
  const { editedSince } = require("../runtime/interaction/session-base");
  assert.equal(editedSince({ workspace: project }), false);
  fs.writeFileSync(path.join(project, "mine.txt"), "mine\n");
  assert.equal(editedSince({ workspace: project }), true);
});

const windows = process.platform === "win32";
const install = (home, ...args) => {
  const [command, prefix] = windows
    ? ["powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts/install.ps1"), "-HomePath", home]]
    : ["bash", [path.join(root, "scripts/install.sh"), "--home-path", home]];
  const result = spawnSync(command, [...prefix, ...args], { cwd: root, encoding: "utf8", timeout: 240000, env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
};

test("uninstall without an installation removes nothing of the user's", (t) => {
  const home = temp(t);
  fs.copyFileSync(path.join(root, "home/AGENTS.md"), path.join(home, "AGENTS.md"));
  fs.cpSync(path.join(root, "codex/skills/plan"), path.join(home, ".agents/skills/plan"), { recursive: true });
  install(home, windows ? "-Uninstall" : "--uninstall");
  assert.ok(fs.existsSync(path.join(home, "AGENTS.md")));
  assert.ok(fs.existsSync(path.join(home, ".agents/skills/plan")));
});

test("rollback brings back the skills an uninstall removed and keeps a newer AGENTS.md", (t) => {
  const home = temp(t);
  const backup = path.join(home, ".orquestrador-public-backups", "20260101-000000-1");
  fs.mkdirSync(path.join(backup, ".orquestrador"), { recursive: true });
  fs.writeFileSync(path.join(backup, ".orquestrador", "config.json"), "{}\n");
  fs.writeFileSync(path.join(backup, "AGENTS.md"), "installed\n");
  for (const name of ["plan", "review"]) {
    fs.mkdirSync(path.join(backup, `.agents__skills__${name}`));
    fs.writeFileSync(path.join(backup, `.agents__skills__${name}`, "SKILL.md"), "backup\n");
  }
  fs.writeFileSync(path.join(home, "AGENTS.md"), "mine\n");
  fs.mkdirSync(path.join(home, ".agents/skills/review"), { recursive: true });
  fs.writeFileSync(path.join(home, ".agents/skills/review/SKILL.md"), "mine\n");
  const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "rollback", "--home-path", home], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Skills restauradas: 1/);
  const read = (file) => fs.readFileSync(path.join(home, file), "utf8");
  assert.equal(read(".agents/skills/plan/SKILL.md"), "backup\n");
  assert.equal(read(".agents/skills/review/SKILL.md"), "mine\n");
  assert.equal(read("AGENTS.md"), "installed\n");
  const kept = path.join(backup, "update-artifacts/rollback-preserved");
  assert.deepEqual(fs.readdirSync(kept).filter((name) => name.startsWith("AGENTS.md")).map((name) => fs.readFileSync(path.join(kept, name), "utf8")), ["mine\n"]);
});

test("the Unix installer gives each run its own staging folder", () => {
  const script = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8");
  assert.match(script, /install-\$STAMP-\$\$"/);
  assert.match(script, /previous-\$STAMP-\$\$"/);
});

const session = (t) => {
  const base = temp(t), project = path.join(base, "project"), workspace = path.join(base, "copy");
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();
  fs.mkdirSync(project);
  git(project, "init", "-q");
  const write = (rootPath, file, text) => { fs.mkdirSync(path.dirname(path.join(rootPath, file)), { recursive: true }); fs.writeFileSync(path.join(rootPath, file), text); };
  const long = (word) => Array.from({ length: 12 }, (_, index) => `${word} ${index}`).join("\n") + "\n";
  write(project, "a/one.txt", long("one")); write(project, "b/two.txt", long("two"));
  git(project, "add", "-A"); git(project, "commit", "-qm", "base");
  const origin = git(project, "rev-parse", "HEAD");
  git(project, "worktree", "add", "-q", "-b", "copy", workspace);
  write(workspace, "a/one.txt", long("one").replace("one 5", "agent")); write(workspace, "b/two.txt", long("two").replace("two 5", "agent")); write(workspace, "new/three.txt", "agent\n");
  git(workspace, "add", "-A"); git(workspace, "commit", "-qm", "result");
  const read = (file) => fs.existsSync(path.join(project, file)) ? fs.readFileSync(path.join(project, file), "utf8") : null;
  const snapshot = () => ["a/one.txt", "b/two.txt", "new/three.txt"].map(read);
  return { project, workspace, origin, git, snapshot };
};
// Root ignores folder permissions and Windows has none of this kind.
const noPermissions = windows || process.getuid?.() === 0;

for (const folder of ["a", "b"]) {
  test(`applying or undoing into a folder that refuses writes (${folder}) leaves the project as it was`, { skip: noPermissions }, (t) => {
    const { applyChange, undoLastApply } = require("../runtime/interaction/apply-result");
    const s = session(t);
    const locked = path.join(s.project, folder);
    const denied = (action) => { fs.chmodSync(locked, 0o555); try { action(); } finally { fs.chmodSync(locked, 0o755); } };
    const start = s.snapshot();
    denied(() => assert.throws(() => applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin }), { code: "APPLY_FAILED" }));
    assert.deepEqual(s.snapshot(), start);
    assert.equal(fs.existsSync(path.join(s.project, "new")), false);
    assert.throws(() => undoLastApply(s.project), { code: "UNDO_NOTHING" });
    applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin });
    const applied = s.snapshot();
    assert.notDeepEqual(applied, start);
    denied(() => assert.throws(() => undoLastApply(s.project), { code: "UNDO_FAILED" }));
    assert.deepEqual(s.snapshot(), applied);
    undoLastApply(s.project);
    assert.deepEqual(s.snapshot(), start);
  });
}

test("the user's Git settings do not change how a result is applied or copied", async (t) => {
  const { applyChange } = require("../runtime/interaction/apply-result");
  const s = session(t);
  s.git(s.project, "config", "diff.context", "0");
  s.git(s.project, "config", "color.ui", "always");
  applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin });
  assert.match(s.snapshot()[0], /agent/);
  const { WorkspaceManager } = require("../runtime/workspaces/manager");
  const target = path.join(path.dirname(s.project), "second");
  s.git(s.project, "worktree", "add", "-q", "--detach", target);
  await WorkspaceManager.prototype.copyWorkingTreeState.call({}, s.project, target);
  assert.match(fs.readFileSync(path.join(target, "a/one.txt"), "utf8"), /agent/);
});

const alive = (pid) => { try { process.kill(pid, 0); return !/^\d+ \(.*\) Z/.test(fs.existsSync(`/proc/${pid}/stat`) ? fs.readFileSync(`/proc/${pid}/stat`, "utf8") : ""); } catch { return false; } };
const until = async (check, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (check()) return true; await new Promise((done) => setTimeout(done, 50)); } return check(); };

test("a provider does not outlive the CLI that started it", { skip: windows }, async (t) => {
  const directory = temp(t);
  const tool = path.join(directory, "agent");
  fs.writeFileSync(tool, "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
  const child = spawnSync(process.execPath, ["-e", `
    const { startProcess } = require(${JSON.stringify(path.join(root, "runtime/providers/process-execution"))});
    const run = startProcess({ executable: ${JSON.stringify(tool)}, args: [], providerId: "codex", request: { prompt: "x", description: "x", workspacePath: ${JSON.stringify(directory)} } });
    console.log("PID=" + run.pid);
    setTimeout(() => process.exit(0), 300);`], { encoding: "utf8", timeout: 20000 });
  const pid = Number(/PID=(\d+)/.exec(child.stdout)?.[1]);
  assert.ok(pid > 0, child.stdout + child.stderr);
  assert.ok(await until(() => !alive(pid)), "the provider is still running");
});

const hasScript = process.platform === "linux" && spawnSync("script", ["--version"]).status === 0;
test("Ctrl+C typed in a terminal cancels go and stops its agent", { skip: !hasScript }, async (t) => {
  const { spawn } = require("node:child_process");
  const directory = temp(t);
  const project = path.join(directory, "project"), tool = path.join(directory, "agent"), pidFile = path.join(directory, "pid"), entry = path.join(directory, "go.js");
  fs.mkdirSync(project);
  fs.writeFileSync(tool, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 60\n`, { mode: 0o755 });
  const at = (file) => JSON.stringify(path.join(root, file));
  fs.writeFileSync(entry, `
    const shared = require(${at("cli/shared-context")});
    const { AiInterviewer } = require(${at("runtime/planner/ai-interviewer")});
    const { SemanticPlanner } = require(${at("runtime/planner/semantic-planner")});
    const { startProcess } = require(${at("runtime/providers/process-execution")});
    AiInterviewer.prototype.runBatch = async () => ({ status: "READY", answers: {} });
    const plan = SemanticPlanner.prototype.plan;
    const offline = new SemanticPlanner({ application: { providers: { get: () => null } }, plannerTarget: { providerId: "opencode", model: "default", local: true } });
    SemanticPlanner.prototype.plan = async (input) => ({ ...await plan.call(offline, input), planningMode: "local-ai" });
    const original = shared.createRuntimeApplication;
    let app;
    shared.createRuntimeApplication = async (rootPath) => {
      app = await original(rootPath);
      const codex = app.providers.get("codex");
      codex.detect = async () => ({ id: "codex", installed: true });
      app.executeTaskWithHandoff = async ({ signal }) => {
        const run = startProcess({ executable: ${JSON.stringify(tool)}, args: [], providerId: "codex", request: { prompt: "x", description: "x", workspacePath: process.cwd() } });
        signal.addEventListener("abort", () => run.cancel());
        await run.result;
        throw new Error("stopped");
      };
      return app;
    };
    require(${at("cli/commands/go")}).handleGoCommand(["--auto", "--provider", "codex", "--project-path", process.cwd(), "corrigir label do formulário"])
      .then(async (code) => { console.log("CODE=" + code + ";MISSION=" + (await app.store.listMissions()).map((row) => row.status).join()); process.exitCode = code; })
      .catch((error) => { console.log("ERROR=" + error.stack); process.exit(1); });`);
  const child = spawn("script", ["-qfec", `'${process.execPath}' '${entry}'`, "/dev/null"], { cwd: project, stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, MAESTRO_HOME: path.join(directory, "maestro"), HOME: directory } });
  t.after(() => child.kill("SIGKILL"));
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  const closed = new Promise((done) => child.once("close", done));
  assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8").trim(), 40000), output.slice(-1500));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  await new Promise((done) => setTimeout(done, 300));
  child.stdin.write("\x03");
  await Promise.race([closed, new Promise((done) => setTimeout(done, 20000))]);
  assert.match(output, /CODE=130;MISSION=cancelled/, output.slice(-1500));
  assert.ok(await until(() => !alive(pid)), "the agent is still running");
});
