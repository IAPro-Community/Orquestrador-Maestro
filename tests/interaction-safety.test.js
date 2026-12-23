"use strict";
// Regressions for the ways a session could lose or corrupt the user's work.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { fixture } = require("./fixtures/interactive-session/setup");

const SKIP = { skip: process.platform === "win32", timeout: 90000 };
const claude = { provider: "claude", model: "claude-haiku-5-5" };

function repo(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-safety-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "project");
  fs.mkdirSync(root);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@localhost");
  git(root, "config", "user.name", "t");
  fs.writeFileSync(path.join(root, ".gitignore"), ".orquestrador/\n");
  fs.writeFileSync(path.join(root, "a.txt"), "um\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  const worktree = name => {
    const branch = "maestro-session-00000000-0000-0000-0000-" + name.padStart(12, "0");
    const workspace = path.join(tmp, branch.slice("maestro-".length));
    git(root, "worktree", "add", "-q", "-b", branch, workspace);
    return { workspace, branch };
  };
  return { tmp, root, git, worktree };
}

async function session(t, scenario, profile, extra = {}) {
  const f = fixture(scenario); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  return f;
}

async function attempt(f, profile, extra = {}) {
  const { loadTaskProfile, executeTaskSession } = require("../runtime/interaction/task-session");
  const { createRuntimeApplication } = require("../cli/shared-context");
  const file = path.join(f.tmp, "profile.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "safe", planner: claude, executor: claude, ...profile }));
  const state = {};
  let error = null;
  try {
    await executeTaskSession({ app: await createRuntimeApplication(f.root), projectPath: f.root, profile: loadTaskProfile(file),
      task: "Validar nome do cadastro", approvedPlannerUse: true, approvePlan: async () => true, state, ...extra });
  } catch (e) { error = e; }
  return { state, error };
}

test("a run that changes nothing never removes the pending result's worktree", t => {
  const r = repo(t);
  const { dropRun } = require("../runtime/interaction/result-lifecycle");
  const pending = r.worktree("1"), answer = r.worktree("2");
  dropRun(r.root, { workspace: answer.workspace, branch: answer.branch });
  assert.equal(fs.existsSync(pending.workspace), true);
  assert.equal(fs.existsSync(answer.workspace), false);
});

test("apply and undo keep non UTF-8 bytes intact", t => {
  const r = repo(t);
  const { applyChange, undoLastApply } = require("../runtime/interaction/apply-result");
  const { workspace } = r.worktree("1");
  const latin1 = Buffer.from("ol\xe1 a\xe7\xe3o\n", "latin1");
  fs.writeFileSync(path.join(workspace, "latin.txt"), latin1);
  r.git(workspace, "add", "latin.txt");
  r.git(workspace, "commit", "-qm", "x");
  applyChange({ workspacePath: workspace, projectPath: r.root, origin: r.git(r.root, "rev-parse", "HEAD").trim() });
  assert.deepEqual(fs.readFileSync(path.join(r.root, "latin.txt")), latin1);
  undoLastApply(r.root);
  assert.equal(fs.existsSync(path.join(r.root, "latin.txt")), false);
});

test("apply works when the user's git config drops the diff prefixes", t => {
  const r = repo(t);
  const { applyChange } = require("../runtime/interaction/apply-result");
  r.git(r.root, "config", "diff.noprefix", "true");
  const { workspace } = r.worktree("1");
  fs.writeFileSync(path.join(workspace, "a.txt"), "dois\n");
  applyChange({ workspacePath: workspace, projectPath: r.root });
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "dois\n");
});

test("if the undo record cannot be written, undo never reverts an older change instead", t => {
  const r = repo(t);
  const { applyChange, undoLastApply } = require("../runtime/interaction/apply-result");
  const first = r.worktree("1");
  fs.writeFileSync(path.join(first.workspace, "a.txt"), "dois\n");
  applyChange({ workspacePath: first.workspace, projectPath: r.root });
  r.git(r.root, "commit", "-qam", "primeiro");
  const second = r.worktree("2");
  fs.writeFileSync(path.join(second.workspace, "a.txt"), "tres\n");
  const write = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", (file, ...rest) => {
    if (String(file).includes("last-apply")) throw new Error("ENOSPC");
    return write(file, ...rest);
  });
  applyChange({ workspacePath: second.workspace, projectPath: r.root });
  assert.throws(() => undoLastApply(r.root), { code: "UNDO_NOTHING" });
});

test("a staged .env never reaches the agent's copy", async t => {
  const r = repo(t);
  const { WorkspaceManager } = require("../runtime/workspaces");
  fs.writeFileSync(path.join(r.root, ".env"), "TOKEN=x\n");
  fs.writeFileSync(path.join(r.root, "a.txt"), "editado\n");
  r.git(r.root, "add", "-A");
  const manager = new WorkspaceManager({ sessionRootDirectory: path.join(r.tmp, "sessions") });
  const workspace = await manager.createSessionWorktree({ repositoryPath: r.root, projectId: "p", sessionId: "s" });
  assert.equal(fs.existsSync(path.join(workspace.path, ".env")), false);
  assert.equal(fs.readFileSync(path.join(workspace.path, "a.txt"), "utf8"), "editado\n");
});

test("only one session at a time per project; a dead owner does not block", t => {
  const r = repo(t);
  const { lockProject } = require("../runtime/interaction/result-lifecycle");
  const release = lockProject(r.root);
  assert.throws(() => lockProject(r.root), { code: "SESSION_BUSY" });
  release();
  lockProject(r.root)();
  fs.writeFileSync(path.join(r.root, ".orquestrador", "runtime", "session.lock"), "999999999");
  lockProject(r.root)();
});

test("cancelling stops the verification command", { skip: process.platform === "win32", timeout: 20000 }, async t => {
  const r = repo(t);
  const { VerificationEngine } = require("../runtime/verification/engine");
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 500);
  const started = Date.now();
  const result = await new VerificationEngine().verify({ id: "v", runId: "r", cwd: r.root, signal: controller.signal,
    commands: [{ name: "slow", command: "node -e \"setTimeout(()=>{},15000)\"" }, { name: "next", command: "node -e \"0\"" }] });
  assert.ok(Date.now() - started < 8000);
  assert.equal(result.status, "failed");
  assert.equal(result.checks.length, 1, "nothing else starts after cancelling");
});

test("files generated by the tests do not fail the next step or the reviewer", SKIP, async t => {
  const f = await session(t, "success");
  const pkg = JSON.parse(fs.readFileSync(path.join(f.root, "package.json"), "utf8"));
  pkg.scripts.test = "node -e \"require('fs').writeFileSync('junk.log','x')\" && " + pkg.scripts.test;
  fs.writeFileSync(path.join(f.root, "package.json"), JSON.stringify(pkg));
  f.git("commit", "-qam", "testes geram arquivo");
  const steps = await attempt(f, { reviewer: claude, review: "always" }, { flexible: true, task: "Validar nome em passos" });
  assert.equal(steps.error, null, steps.error?.code);
  assert.equal(steps.state.review.verdict, "approve");
});

test("the call budget counts the reviewer", SKIP, async t => {
  const f = await session(t, "success");
  const short = await attempt(f, { reviewer: claude, review: "always", budget: { maxCalls: 2 } });
  assert.equal(short.error?.code, "CALL_BUDGET_EXHAUSTED");
  const enough = await attempt(f, { reviewer: claude, review: "always", budget: { maxCalls: 3 } });
  assert.equal(enough.error, null, enough.error?.code);
  assert.equal(enough.state.calls, 3);
});

test("the shipped reviewer profile can afford a five step plan", () => {
  const { loadTaskProfile } = require("../runtime/interaction/task-session");
  const profile = loadTaskProfile(path.join(__dirname, "..", "runtime", "interaction", "profiles", "strong-cheap-reviewer.json"));
  assert.ok(profile.budget.maxCalls >= 8);
});
