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
  "api_key=FAKE_CRED_1",
  "{\"password\":\"abc\\\"FAKE_CRED_1\"}",
  "{\\\"password\\\":\\\"abc\\\\\\\"FAKE_CRED_1\\\"}",
  "Authorization: OAuth FAKE_CRED_1",
  "Authorization: AWS4-HMAC-SHA256 Credential=x/y, SignedHeaders=host, Signature=FAKE_CRED_1",
  "Authorization: AWS4-HMAC-SHA256 Credential=x/y, SignedHeaders=host;x-amz-date, Signature=FAKE_CRED_1",
  "Authorization: Digest username=\"dom\\\\user\", response=\"FAKE_CRED_1\"",
  "{\\\"h\\\":\\\"Authorization: Digest username=\\\"dom\\\\user\\\", response=\\\"FAKE_CRED_1\\\"",
  "Authorization: Basic dTpwYQ==;password=FAKE_CRED_1",
  "Authorization: AWS4-HMAC-SHA256 Credential = x/y, SignedHeaders = host;x-amz-date, Signature = FAKE_CRED_1",
  JSON.stringify({ h: "Authorization: Digest username=\"a\\\"b\", response=\"FAKE_CRED_1\"" }),
  JSON.stringify(JSON.stringify({ h: "Authorization: Digest username=\"a\\\"b\", response=\"FAKE_CRED_1\"" })),
  "token=FAKE_CRED_1",
  "tool --password \"FAKE VALUE 1234\"",
  "password=\"" + "x y ".repeat(600) + "FAKE_CRED_1\"",
  "-----BEGIN " + "PRIVATE KEY-----\nFAKE_CRED_1\n-----END PRIVATE KEY-----",
  "-----BEGIN " + "RSA PRIVATE KEY-----\nFAKE_CRED_1"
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
  // user:pass has no digit and no "=": only decoding it tells it from a word.
  for (const redact of [(text) => memory.redactContent(text), sanitizeDiagnostic]) {
    assert.doesNotMatch(redact("sent Basic dXNlcjpwYXNz to the server"), /dXNlcjpwYXNz/);
    assert.match(redact("basic validation failed"), /^basic validation failed$/);
    const mixed = redact('{"authorization":"Digest username=\\"u\\", response=\\"abc\\"","error":"status 429"}');
    assert.match(mixed, /"error":"status 429"/);
    assert.doesNotMatch(mixed, /response/);
  }
  assert.equal(sanitizeDiagnostic("Basic usage failed with exit code 1"), "Basic usage failed with exit code 1");
  assert.deepEqual(memory.redactValue({ tool: "x", nested: { accessToken: "plain", password: "plain", files: ["a.js"] } }),
    { tool: "x", nested: { accessToken: "[REDACTED]", password: "[REDACTED]", files: ["a.js"] } });
});

test("no combination of header, separator, quoting and JSON level shows a credential", () => {
  const memory = Object.create(require("../orquestrador/bin/memory").Memory.prototype);
  const { sanitizeDiagnostic } = require("../runtime/telemetry/diagnostic-sanitizer");
  const headers = ["Bearer FAKE_CRED_1", "Basic dTpwYQ==", "Token FAKE_CRED_1", "OAuth FAKE_CRED_1", "FAKE_CRED_1",
    ...["=", " = "].flatMap((eq) => [
      `AWS4-HMAC-SHA256 Credential${eq}x/y, SignedHeaders${eq}host;x-amz-date, Signature${eq}FAKE_CRED_1`,
      `AWS4-HMAC-SHA256 Credential${eq}x/y, Signature${eq}FAKE_CRED_1, SignedHeaders${eq}host;x-amz-date`,
      `Digest username${eq}"u", response${eq}"FAKE_CRED_1"`, `Digest username${eq}"a\\"b", response${eq}"FAKE_CRED_1"`,
      `Digest username${eq}"d\\\\u", response${eq}FAKE_CRED_1`, `OAuth oauth_token${eq}"FAKE_CRED_1", oauth_signature${eq}"FAKE_CRED_1"`])];
  const after = ["", ";password=FAKE_CRED_1", "; password = FAKE_CRED_1", ", token=FAKE_CRED_1", " secret: FAKE_CRED_1", ";api_key=\"FAKE VALUE 1234\"", " --token FAKE_CRED_1"];
  const levels = [(text) => text, (text) => `curl -H '${text}'`, (text) => JSON.stringify({ log: text }), (text) => JSON.stringify(JSON.stringify({ log: text })), (text) => JSON.stringify({ list: [text], n: 1 })];
  const leaks = [];
  for (const header of headers) for (const tail of after) for (const level of levels) for (const name of ["Authorization: ", "authorization=", "Proxy-Authorization : "]) {
    const text = level(name + header + tail);
    if (LEAK.test(memory.redactContent(text))) leaks.push("memory: " + text);
    if (LEAK.test(sanitizeDiagnostic(text))) leaks.push("diagnostic: " + text);
  }
  assert.deepEqual(leaks, []);
});

test("credential redaction stays fast on long hostile input", () => {
  const memory = Object.create(require("../orquestrador/bin/memory").Memory.prototype);
  const { sanitizeDiagnostic } = require("../runtime/telemetry/diagnostic-sanitizer");
  const { isDeniedCommand } = require("../runtime/governance/policy-enforcer");
  for (const unit of ["password=\"", "basic aaaaaaa", "authorization: ", "secret\\\"", "bearer a", "-----BEGIN " + "PRIVATE KEY-----", "password=\"\\\\", "Authorization: a=b, "]) {
    const text = unit.repeat(Math.ceil(100000 / unit.length));
    const started = Date.now();
    memory.redactContent(text);
    sanitizeDiagnostic(text);
    assert.ok(Date.now() - started < 5000, unit);
  }
  for (const unit of [" -C \\\"", "\\\"", " -c", " -x", " -C a", " --git-dir -c"]) {
    const started = Date.now();
    isDeniedCommand("git" + unit.repeat(20000));
    assert.ok(Date.now() - started < 5000, unit);
  }
});

test("git push and commit are refused in every way of writing them", () => {
  const { isDeniedCommand, isDeniedArgv } = require("../runtime/governance/policy-enforcer");
  for (const verb of ["push", "commit"]) {
    for (const command of [`git ${verb}`, `git.exe ${verb}`, `/usr/bin/git ${verb}`, `C:\\Git\\bin\\git.exe ${verb}`, `git -C dir ${verb}`,
      `git -C "my dir" ${verb}`, `git -c user.name=x -c a=b ${verb}`, `git --git-dir=.git --no-pager ${verb}`, `git --git-dir .git ${verb}`, `true && git -C . ${verb} -m x`,
      `git "${verb}" origin`, `"/usr/bin/git" ${verb}`, `git ${verb.slice(0, 2)}"${verb.slice(2)}"`, `sh -c "git ${verb}"`, `(git ${verb})`,
      `git -c user.name="John Smith" ${verb} -m x`, `git --work-tree="my project" ${verb}`, `git -c "user.name=John Smith" ${verb}`,
      `git -C O\\'Brien ${verb}`, `git -c user.name=O\\'Brien ${verb} -m docs`, `git -C C:\\dir\\ ${verb}`,
      `git -C C:\\"Meu Projeto" ${verb}`]) {
      assert.equal(isDeniedCommand(command)?.rule, `deny:git-${verb}`, command);
    }
    for (const [command, args] of [["git", ["-C", "my dir", verb]], ["/usr/bin/git", [verb]], ["C:\\Git\\git.EXE", ["--no-pager", verb]]]) {
      assert.equal(isDeniedArgv(command, args)?.rule, `deny:git-${verb}`, [command, ...args].join(" "));
    }
  }
  for (const command of ["git -C dir status", "git -C dir log --oneline", "git --no-pager diff", "git -c color.ui=never log -1", "node git-push.js", "git -C . commit-graph verify", "cat docs/git/push.md"]) {
    assert.equal(isDeniedCommand(command), null, command);
  }
  assert.equal(isDeniedArgv("git", ["log", "--grep=manual git commit"]), null);
  assert.equal(isDeniedArgv("git", ["-C", ".", "log", "--grep=manual git commit"]), null);
  assert.ok(isDeniedArgv("git", ["-c", "core.pager=git push", "log"]));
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
  const result = spawnSync(command, [...prefix, ...args], { cwd: root, encoding: "utf8", timeout: 240000,
    // CI runs as administrator on Windows; the target is always a temporary home.
    env: { ...process.env, HOME: home, USERPROFILE: home, ORQUESTRADOR_ALLOW_ROOT_INSTALL: "1" } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
};

test("uninstall without an installation removes nothing of the user's", (t) => {
  const home = temp(t);
  fs.copyFileSync(path.join(root, "home/AGENTS.md"), path.join(home, "AGENTS.md"));
  fs.cpSync(path.join(root, "codex/skills/plan"), path.join(home, ".agents/skills/plan"), { recursive: true });
  // An empty core folder proves nothing, and an agent with a name Maestro also uses may be the user's own.
  fs.mkdirSync(path.join(home, ".orquestrador"));
  const agent = fs.readdirSync(path.join(root, "codex/agents")).find((name) => name.endsWith(".toml"));
  fs.mkdirSync(path.join(home, ".codex/agents"), { recursive: true });
  fs.writeFileSync(path.join(home, ".codex/agents", agent), "mine\n");
  install(home, windows ? "-Uninstall" : "--uninstall");
  assert.equal(fs.readFileSync(path.join(home, ".codex/agents", agent), "utf8"), "mine\n");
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

test("rollback accepts a backup that only has skills, .system included", (t) => {
  const home = temp(t);
  const backup = path.join(home, ".orquestrador-public-backups", "20260101-000000-1");
  for (const name of ["plan", ".system"]) {
    fs.mkdirSync(path.join(backup, `.codex__skills__${name}`), { recursive: true });
    fs.writeFileSync(path.join(backup, `.codex__skills__${name}`, "SKILL.md"), "backup\n");
  }
  const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "rollback", "--home-path", home], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const name of ["plan", ".system"]) assert.equal(fs.readFileSync(path.join(home, ".codex/skills", name, "SKILL.md"), "utf8"), "backup\n");
});

test("rollback never replaces a skill that appeared while it was running", (t) => {
  const home = temp(t);
  const backup = path.join(home, ".orquestrador-public-backups", "20260101-000000-1", ".codex__skills__plan");
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(backup, "SKILL.md"), "backup\n");
  const preload = path.join(home, "preload.js");
  fs.writeFileSync(preload, `const fs = require("node:fs"), path = require("node:path"), copy = fs.cpSync;
fs.cpSync = (from, to, options) => { copy(from, to, options); if (to.includes("rollback-stage")) { const skill = to.split(".rollback-stage")[0]; fs.mkdirSync(skill, { recursive: true }); fs.writeFileSync(path.join(skill, "mine.txt"), "mine"); } };`);
  const result = spawnSync(process.execPath, ["--require", preload, path.join(root, "bin/orquestrador-maestro.js"), "rollback", "--home-path", home], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(path.join(home, ".codex/skills/plan/mine.txt"), "utf8"), "mine");
  assert.deepEqual(fs.readdirSync(path.join(home, ".codex/skills")), ["plan"]);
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

// Runs `action` with something happening right before Git writes the project.
const beforeGitApply = (happen, action) => {
  const childProcess = require("node:child_process"), original = childProcess.execFileSync;
  const file = require.resolve("../runtime/interaction/apply-result");
  let done = false;
  childProcess.execFileSync = (command, args, options) => {
    if (!done && args[0] === "apply" && !args.includes("--check")) { done = true; happen(); }
    return original(command, args, options);
  };
  delete require.cache[file];
  try { return action(require(file)); } finally { childProcess.execFileSync = original; delete require.cache[file]; }
};

test("a restore keeps a file the user created while the change was being undone", (t) => {
  const s = session(t);
  const { applyChange } = require("../runtime/interaction/apply-result");
  s.git(s.workspace, "rm", "-q", "b/two.txt"); s.git(s.workspace, "commit", "-qm", "remove");
  applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin });
  const mine = path.join(s.project, "b/two.txt");
  beforeGitApply(() => { fs.mkdirSync(path.dirname(mine), { recursive: true }); fs.writeFileSync(mine, "mine\n"); }, ({ undoLastApply }) =>
    assert.throws(() => undoLastApply(s.project), (error) => error.code === "UNDO_FAILED" && /Mantido como está.*b\/two\.txt/.test(error.message)));
  assert.equal(fs.readFileSync(mine, "utf8"), "mine\n");
  assert.match(s.snapshot()[0], /agent/);
});

test("a restore never overwrites an edit made while the change was being applied", (t) => {
  const s = session(t);
  const file = path.join(s.project, "a/one.txt"), start = fs.readFileSync(file, "utf8");
  beforeGitApply(() => fs.writeFileSync(file, "mine\n"), ({ applyChange }) =>
    assert.throws(() => applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin }), { code: "RESTORE_FAILED" }));
  assert.equal(fs.readFileSync(file, "utf8"), "mine\n");
  const runtime = path.join(s.project, ".orquestrador/runtime");
  const recovery = fs.readdirSync(runtime).find((name) => name.startsWith("recovery-"));
  assert.equal(fs.readFileSync(path.join(runtime, recovery, "a/one.txt"), "utf8"), start);
});

// Something else happens between reading a file and putting the original back.
const beforeRename = (happen, action) => {
  const original = fs.renameSync;
  let done = false;
  fs.renameSync = (from, to) => {
    if (!done && /\.maestro-/.test(to)) { done = true; happen(from); }
    return original(from, to);
  };
  try { return action(); } finally { fs.renameSync = original; }
};

test("a restore gives way to an edit made at the last moment", { skip: noPermissions }, (t) => {
  const { applyChange } = require("../runtime/interaction/apply-result");
  for (const viaLink of [false, true]) {
    const s = session(t), locked = path.join(s.project, "b"), file = path.join(s.project, "a/one.txt");
    const outside = path.join(path.dirname(s.project), "outside");
    fs.chmodSync(locked, 0o555);
    try {
      beforeRename((from) => {
        if (viaLink) {
          fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, path.basename(from)), "mine\n");
          fs.renameSync(path.dirname(from), path.join(s.project, "moved")); fs.symlinkSync(outside, path.dirname(from));
        } else fs.writeFileSync(from, "mine\n");
      }, () => assert.throws(() => applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin }), (error) => /_FAILED$/.test(error.code)));
    } finally { fs.chmodSync(locked, 0o755); }
    const mine = [s.project, path.join(s.project, "a"), path.join(s.project, "new"), outside].filter((dir) => fs.existsSync(dir))
      .flatMap((dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((item) => item.isFile()).map((item) => fs.readFileSync(path.join(dir, item.name), "utf8")));
    assert.ok(mine.includes("mine\n"), "the user's text survives; via link: " + viaLink);
  }
});

test("a restore follows the project's own Git settings and never leaves the project", { skip: noPermissions }, (t) => {
  const { applyChange, undoLastApply } = require("../runtime/interaction/apply-result");
  const s = session(t);
  s.git(s.project, "config", "core.symlinks", "false");
  s.git(s.workspace, "checkout", "-q", "--", ".");
  const hash = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: s.workspace, input: "one.txt", encoding: "utf8" }).trim();
  s.git(s.workspace, "update-index", "--add", "--cacheinfo", `120000,${hash},a/link`);
  s.git(s.workspace, "commit", "-qm", "link");
  const locked = path.join(s.project, "b");
  fs.chmodSync(locked, 0o555);
  try { assert.throws(() => applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin }), { code: "APPLY_FAILED" }); }
  finally { fs.chmodSync(locked, 0o755); }
  assert.equal(fs.existsSync(path.join(s.project, "a/link")), false);
  applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin });
  const { sessionFile } = require("../runtime/interaction/session-files");
  const record = sessionFile(s.project, "last-apply.json"), last = JSON.parse(fs.readFileSync(record, "utf8"));
  fs.writeFileSync(record, JSON.stringify({ ...last, files: ["../outside.txt", ...last.files] }));
  fs.chmodSync(locked, 0o555);
  try { assert.throws(() => undoLastApply(s.project)); } finally { fs.chmodSync(locked, 0o755); }
});

test("a restore understands the project's line endings and long file names", { skip: noPermissions }, (t) => {
  const { applyChange, undoLastApply } = require("../runtime/interaction/apply-result");
  const s = session(t), long = "n".repeat(230) + ".txt", locked = path.join(s.project, "b");
  s.git(s.project, "config", "core.autocrlf", "true");
  for (const dir of [s.project, s.workspace]) fs.writeFileSync(path.join(dir, ".gitattributes"), "* text eol=lf\n");
  fs.writeFileSync(path.join(s.workspace, "a", long), "agent\n");
  // The change itself may bring new attributes for the folder.
  fs.writeFileSync(path.join(s.workspace, "a/.gitattributes"), "*.txt text eol=lf\n");
  s.git(s.workspace, "add", "a"); s.git(s.workspace, "commit", "-qm", "long");
  const start = s.snapshot(), denied = (action) => { fs.chmodSync(locked, 0o555); try { action(); } finally { fs.chmodSync(locked, 0o755); } };
  denied(() => assert.throws(() => applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin }), { code: "APPLY_FAILED" }));
  assert.deepEqual(s.snapshot(), start);
  assert.equal(fs.existsSync(path.join(s.project, "a", long)), false);
  assert.equal(fs.existsSync(path.join(s.project, "a/.gitattributes")), false);
  applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin });
  const applied = s.snapshot();
  denied(() => assert.throws(() => undoLastApply(s.project), { code: "UNDO_FAILED" }));
  assert.deepEqual(s.snapshot(), applied);
});

test("a restore replaces a link, not the file it points to", { skip: noPermissions }, (t) => {
  const s = session(t);
  const { applyChange } = require("../runtime/interaction/apply-result");
  const personal = path.join(path.dirname(s.project), "personal.txt");
  fs.writeFileSync(personal, "personal\n");
  fs.rmSync(path.join(s.workspace, "a/one.txt")); fs.symlinkSync(personal, path.join(s.workspace, "a/one.txt"));
  s.git(s.workspace, "add", "-A"); s.git(s.workspace, "commit", "-qm", "link");
  const start = s.snapshot(), locked = path.join(s.project, "b");
  fs.chmodSync(locked, 0o555);
  try { assert.throws(() => applyChange({ workspacePath: s.workspace, projectPath: s.project, origin: s.origin }), { code: "APPLY_FAILED" }); }
  finally { fs.chmodSync(locked, 0o755); }
  assert.equal(fs.readFileSync(personal, "utf8"), "personal\n");
  assert.equal(fs.lstatSync(path.join(s.project, "a/one.txt")).isSymbolicLink(), false);
  assert.deepEqual(s.snapshot(), start);
});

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

test("benchmark commands read paths from the folder the user is in", (t) => {
  const folder = temp(t);
  fs.mkdirSync(path.join(folder, "evidence"));
  const report = (condition, driver, extra = {}) => ({ schemaVersion: 3, runId: condition, condition, scenarioId: "s", scenarioHash: "h", taskHash: "t", fixtureHash: "f",
    provider: "opencode", driver: { name: driver, version: "1" }, model: "m", status: "completed", results: { accepted: true, acceptanceRate: 1 }, tokens: { total: 10, source: "provider-reported" }, timing: { durationMs: 5 }, createdAt: "2026-01-01T00:00:00Z", ...extra });
  for (const [condition, driver] of [["vanilla", "opencode"], ["maestro", "maestro"]]) {
    fs.mkdirSync(path.join(folder, "evidence", condition));
    fs.writeFileSync(path.join(folder, "evidence", condition, "run-report.json"), JSON.stringify(report(condition, driver)));
  }
  const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "benchmark", "compare-arms", "--evidence", "evidence"], { cwd: folder, encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  // The driver differs by design; the scenario, the task and the model are what make the pair.
  assert.match(result.stdout, /Comparable: yes/);
});

test("a benchmark report pairs runs by scenario and pair id, and lists the unpaired ones", (t) => {
  const folder = temp(t);
  const save = (runId, condition, scenarioId, pairId, second) => {
    fs.mkdirSync(path.join(folder, "evidence", runId), { recursive: true });
    fs.writeFileSync(path.join(folder, "evidence", runId, "run-report.json"), JSON.stringify({ runId, condition, scenarioId, pairId, provider: "opencode", driver: { name: "d", version: "1" }, model: "m", fixtureHash: "f", status: "passed",
      results: { accepted: true, acceptanceRate: 1, criteria: [] }, tokens: { total: 10, source: "provider-reported" }, timing: { startMs: 0, endMs: 5, durationMs: 5 }, evidence: { agentOutput: "raw agent output" }, createdAt: "2026-01-01T00:00:0" + second + "Z" }));
  };
  // Folder order puts the arms of different scenarios side by side.
  save("a1", "vanilla", "s1", "p1", 1); save("a2", "vanilla", "s2", "p2", 2);
  save("b1", "maestro", "s2", "p2", 3); save("b2", "maestro", "s1", "p1", 4);
  save("c1", "maestro-adaptive", "s3", "p3", 5);
  save("d1", "vanilla", "s4", undefined, 6); save("d2", "maestro", "s4", undefined, 7);
  const result = spawnSync(process.execPath, [path.join(root, "bin/orquestrador-maestro.js"), "benchmark", "report", "--evidence", "evidence", "--output", "out", "--format", "all"], { cwd: folder, encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const json = fs.readFileSync(path.join(folder, "out.json"), "utf8");
  assert.doesNotMatch(json, /raw agent output/);
  const report = JSON.parse(json);
  assert.deepEqual(report.pairs.map((pair) => [pair.scenarioId, pair.vanilla.runId, pair.maestro.runId]).sort(), [["s1", "a1", "b2"], ["s2", "a2", "b1"]]);
  const csv = fs.readFileSync(path.join(folder, "out.csv"), "utf8");
  assert.equal(csv.trim().split("\n").length, 8);
  assert.match(csv, /c1/);
  assert.equal(report.rawEvidencePath, "evidence");
});

test("routing evidence reads reports and history snapshots alike", () => {
  const { sanitizeBenchmarkEvidence } = require("../runtime/interaction/routing-evidence");
  const base = { provider: "codex", model: "m", tokens: { total: 1, source: "provider-reported" } };
  const nested = sanitizeBenchmarkEvidence({ ...base, results: { accepted: true }, evidence: { publicClaimEligible: true }, timing: { durationMs: 5 } });
  const flat = sanitizeBenchmarkEvidence({ ...base, accepted: true, publicClaimEligible: true, durationMs: 5 });
  assert.deepEqual(flat, nested);
  assert.equal(sanitizeBenchmarkEvidence(base).results.accepted, false);
});

test("the Claude read-only trial sends the prompt and runs in the requested folder", async () => {
  const { runClaudeCodePoc, createChildProcessRunner } = require("../runtime/integrations/harness/claude-code-poc");
  const calls = [];
  await runClaudeCodePoc({ prompt: "leia o README", cwd: "/project" }, { maxCalls: 1, runner: async (argv, options) => { calls.push([argv, options]); return { ok: false, exitCode: 1, stdout: "", stderr: "" }; } });
  assert.equal(calls[0][0].at(-1), "leia o README");
  assert.equal(calls[0][1].cwd, "/project");
  const { EventEmitter } = require("node:events");
  let options;
  const run = createChildProcessRunner({ spawn: (command, argv, given) => { options = given; const child = new EventEmitter(); setImmediate(() => child.emit("close", 0)); return child; } });
  await run(["x"], { cwd: "/project" });
  assert.equal(options.cwd, "/project");
});

test("uninstalling the interface twice says there is nothing left to remove", (t) => {
  const home = temp(t);
  const directory = path.join(home, "omp");
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, ".maestro-omp-retained"), JSON.stringify({ omp: "1.0.0", bun: "1.0.0", installedAt: "2026-01-01T00:00:00Z" }));
  const result = spawnSync(process.execPath, [path.join(root, "bin/maestro-cli.js"), "uninstall", "--dry-run"], { env: { ...process.env, HOME: home, USERPROFILE: home, MAESTRO_OMP_DIR: directory }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Nada a remover/);
  assert.doesNotMatch(result.stdout, /removidos/);
});
