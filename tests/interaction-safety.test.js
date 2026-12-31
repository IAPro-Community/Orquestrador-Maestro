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
  git(root, "config", "core.autocrlf", "false");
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

test("goal chain rejects cyclic ancestor links without silently truncating", async () => {
  const { goalChain } = require("../runtime/runs/goal-loop-driver");
  const rows = new Map();
  const row = (id, parentId) => ({ id, correction: parentId ? { parentSubmissionId: parentId } : undefined });
  rows.set("b", row("b", "a"));
  rows.set("a", row("a", "b"));
  const store = { getRunSubmission: async id => rows.get(id) };
  await assert.rejects(() => goalChain(store, rows.get("b")), { code: "RUN_STORE_CORRUPTED" });
});

test("goal chain rejects a depth beyond the allowed bound", async () => {
  const { goalChain } = require("../runtime/runs/goal-loop-driver");
  const rows = new Map();
  const root = { id: "root" };
  rows.set("root", root);
  let parent = root;
  for (let i = 1; i <= 7; i++) {
    const row = { id: "row-" + i, correction: { parentSubmissionId: parent.id } };
    rows.set(row.id, row);
    parent = row;
  }
  await assert.rejects(() => goalChain({ getRunSubmission: async id => rows.get(id) }, parent), { code: "RUN_STORE_CORRUPTED" });
});

test("goal chain accepts the maximum allowed correction depth", async () => {
  const { goalChain } = require("../runtime/runs/goal-loop-driver");
  const rows = new Map();
  const root = { id: "root" };
  rows.set("root", root);
  let parent = root;
  for (let i = 1; i <= 6; i++) {
    const row = { id: "row-" + i, correction: { parentSubmissionId: parent.id } };
    rows.set(row.id, row);
    parent = row;
  }
  const chain = await goalChain({ getRunSubmission: async id => rows.get(id) }, parent);
  assert.equal(chain.length, 7);
  assert.equal(chain[0].id, "root");
});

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
  const applied = applyChange({ workspacePath: workspace, projectPath: r.root, origin: r.git(r.root, "rev-parse", "HEAD").trim() });
  assert.equal(applied.undoAvailable, true);
  assert.deepEqual(fs.readFileSync(path.join(r.root, "latin.txt")), latin1);
  undoLastApply(r.root);
  assert.equal(fs.existsSync(path.join(r.root, "latin.txt")), false);
});

test("apply keeps files exact even when git is configured to fix whitespace at apply time", t => {
  const r = repo(t);
  const { applyChange, undoLastApply } = require("../runtime/interaction/apply-result");
  r.git(r.root, "config", "apply.whitespace", "fix");
  const { workspace } = r.worktree("1");
  fs.writeFileSync(path.join(workspace, "a.txt"), "um  \n");
  r.git(workspace, "commit", "-qam", "trailing spaces");
  const origin = r.git(workspace, "rev-parse", "HEAD~1").trim();
  applyChange({ workspacePath: workspace, projectPath: r.root, origin });
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "um  \n");
  assert.equal(r.git(r.root, "config", "--get", "apply.whitespace").trim(), "fix");
  undoLastApply(r.root);
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "um\n");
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

test("apply/undo are bound to the conversation that created the last result", t => {
  const r = repo(t);
  const { applyChange, undoLastApply, lastApplied } = require("../runtime/interaction/apply-result");
  const a = r.worktree("1");
  fs.writeFileSync(path.join(a.workspace, "a.txt"), "conversa-a\n");
  applyChange({ workspacePath: a.workspace, projectPath: r.root, conversationKey: "conv-a" });
  const shown = lastApplied(r.root, "conv-a");
  assert.deepEqual(shown.files, ["a.txt"]);
  assert.throws(() => lastApplied(r.root, "conv-b"), { code: "UNDO_NOTHING" });
  assert.throws(() => undoLastApply(r.root, "conv-b"), { code: "UNDO_CONFLICT" });
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "conversa-a\n");
  // Another session applies something else while the confirmation is open: nothing is undone.
  const b = r.worktree("2");
  fs.writeFileSync(path.join(b.workspace, "b.txt"), "outra\n");
  r.git(b.workspace, "add", "-N", "b.txt");
  applyChange({ workspacePath: b.workspace, projectPath: r.root, conversationKey: "conv-a" });
  assert.throws(() => undoLastApply(r.root, "conv-a", shown.id), { code: "UNDO_CONFLICT" });
  assert.equal(fs.readFileSync(path.join(r.root, "b.txt"), "utf8"), "outra\n");
  assert.deepEqual(undoLastApply(r.root, "conv-a", lastApplied(r.root, "conv-a").id).files, ["b.txt"]);
  assert.equal(fs.existsSync(path.join(r.root, "b.txt")), false);
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "conversa-a\n");
});

test("malformed undo records fail closed instead of throwing raw state errors", t => {
  const r = repo(t);
  const { undoLastApply, lastApplied } = require("../runtime/interaction/apply-result");
  const file = path.join(r.root, ".orquestrador", "runtime", "last-apply.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ patch: 123, files: "a.txt" }));
  assert.throws(() => undoLastApply(r.root), { code: "UNDO_NOTHING" });
  assert.throws(() => lastApplied(r.root), { code: "UNDO_NOTHING" });
  fs.writeFileSync(file, "null");
  assert.throws(() => undoLastApply(r.root), { code: "UNDO_NOTHING" });
  assert.throws(() => lastApplied(r.root), { code: "UNDO_NOTHING" });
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
  const applied = applyChange({ workspacePath: second.workspace, projectPath: r.root });
  assert.equal(applied.undoAvailable, false);
  assert.throws(() => undoLastApply(r.root), { code: "UNDO_NOTHING" });
});

test("settleResult reports unavailable automatic undo after applying", async t => {
  const r = repo(t);
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  const last = { ...r.worktree("13"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace, "a.txt"), "applied\n");
  const pending = recordPending(r.root, { last, state: last, task: "a" });
  const write = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", (file, ...rest) => {
    if (String(file).includes("last-apply")) throw new Error("ENOSPC");
    return write(file, ...rest);
  });
  const result = await settleResult(r.root, pending, () => "apply");
  assert.equal(result.ok, true);
  assert.equal(result.undoAvailable, false);
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "applied\n");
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

test("an approval authorizes exactly the displayed diff even if the workspace is committed again", async t => {
  const r = repo(t);
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  const last = { ...r.worktree("8"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace, "a.txt"), "reviewed\n");
  const pending = recordPending(r.root, { last, state: last, task: "a" });
  const result = await settleResult(r.root, pending, view => {
    assert.match(view.patch, /reviewed/);
    fs.writeFileSync(path.join(last.workspace, "a.txt"), "different\n");
    r.git(last.workspace, "commit", "-qam", "concurrent change");
    return "apply";
  });
  assert.equal(result.code, "APPLY_STALE");
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "um\n");
  assert.ok(fs.existsSync(last.workspace));
});

test("applying or discarding keeps a worktree the user edited after the result was recorded", async t => {
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  const edits = { tracked: "a.txt", created: "note.txt" };
  for (const action of ["apply", "discard"]) for (const edited of [null, "tracked", "created", "legacy"]) {
    const r = repo(t), label = action + "/" + edited;
    const last = { ...r.worktree("12"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
    fs.writeFileSync(path.join(last.workspace, "a.txt"), "result\n");
    fs.writeFileSync(path.join(last.workspace, "coverage.out"), "left by the tests\n");
    const pending = recordPending(r.root, { last, state: last, task: "a" });
    // Records written before 1.5.0 final carry no content id.
    if (edited === "legacy") for (const session of pending.sessions) delete session.content;
    const file = path.join(last.workspace, edits[edited] || "a.txt");
    if (edited) fs.writeFileSync(file, "mine\n");
    const result = await settleResult(r.root, pending, () => action);
    assert.equal(result.ok, action === "apply", label);
    assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), action === "apply" ? "result\n" : "um\n", label);
    assert.equal(fs.existsSync(last.workspace), Boolean(edited), label);
    assert.deepEqual(result.kept, edited ? [last.workspace] : undefined, label);
    if (edited) assert.equal(fs.readFileSync(file, "utf8"), "mine\n", label);
  }
});

test("resuming a pending proposal after a branch switch does not write to a different branch", async t => {
  const r = repo(t);
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  const last = { ...r.worktree("9"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace, "a.txt"), "reviewed\n");
  const pending = recordPending(r.root, { last, state: last, task: "a" });
  r.git(r.root, "switch", "-qc", "other");
  const result = await settleResult(r.root, pending, () => "apply");
  assert.equal(result.code, "APPLY_STALE");
  assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "um\n");
  assert.ok(fs.existsSync(last.workspace));
});

test("session copies cannot follow a tracked link or expose the committed contents of a sensitive file", {skip:process.platform === "win32"}, async t => {
  const r = repo(t);
  const { WorkspaceManager } = require("../runtime/workspaces");
  const outside = path.join(r.tmp,"sentinel");
  fs.writeFileSync(outside, "synthetic sentinel");
  fs.writeFileSync(path.join(r.root,".env"),"SYNTHETIC=sentinel\n");
  fs.symlinkSync(outside, path.join(r.root,"external.txt"));
  r.git(r.root,"add",".env","external.txt");
  r.git(r.root,"commit","-qm","synthetic fixture");
  const m = new WorkspaceManager({sessionRootDirectory:path.join(r.tmp,"sessions")});
  const w = await m.createSessionWorktree({repositoryPath:r.root,projectId:"p",sessionId:"s"});
  assert.equal(fs.existsSync(path.join(w.path,".env")),false);
  assert.equal(fs.existsSync(path.join(w.path,"external.txt")),false);
  assert.equal(fs.readFileSync(outside,"utf8"),"synthetic sentinel");
});

test("a failed result cannot be applied even if a client sends an apply decision", async t => {
  const r = repo(t);
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  const last = { ...r.worktree("10"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace,"a.txt"),"failed\n");
  const pending = recordPending(r.root,{ last, state:last, task:"a", extra:{repair:"failed check",verified:false} });
  const result = await settleResult(r.root,pending,()=>"apply");
  assert.equal(result.code,"APPLY_VERIFICATION_FAILED");
  assert.equal(fs.readFileSync(path.join(r.root,"a.txt"),"utf8"),"um\n");
});

test("a retained proposal is tied to a registered session of the same repository", t => {
  const r = repo(t), other = repo(t);
  const { setPending, getPending } = require("../runtime/interaction/conversation");
  const pending = { ...other.worktree("11"), origin: other.git(other.root, "rev-parse", "HEAD").trim(), paths: ["a.txt"] };
  for (const workspace of [r.root, pending.workspace]) {
    setPending(r.root, { ...pending, workspace });
    assert.throws(() => getPending(r.root), { code: "SESSION_INVALID_PENDING" });
  }
});

test("a broken pending record cannot be silently overwritten by a new session", t => {
  const r = repo(t);
  const { setPending, getPending } = require("../runtime/interaction/conversation");
  setPending(r.root, { workspace: r.root });
  fs.writeFileSync(path.join(r.root, ".orquestrador/runtime/pending.json"), "{");
  assert.throws(() => getPending(r.root), { code: "SESSION_INVALID_PENDING" });
});

test("metadata symlinks cannot redirect the project lock, pending state or undo record", {skip:process.platform === "win32"}, t => {
  const r = repo(t);
  const { lockProject } = require("../runtime/interaction/result-lifecycle");
  const { setPending } = require("../runtime/interaction/conversation");
  const outside = path.join(r.tmp, "outside");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(r.root, ".orquestrador"));
  assert.throws(() => lockProject(r.root), { code: "SESSION_STATE_UNSAFE" });
  assert.throws(() => setPending(r.root, {workspace: r.root}), { code: "SESSION_STATE_UNSAFE" });
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("checking tests or explicitly forbidding edits is not consent to change verification", t => {
  const { asksForTests, parsePlannerReply } = require("../runtime/interaction/task-session");
  const r = repo(t);
  for (const task of ["Não altere os testes", "corrija o bug sem tocar em testes", "rode os testes", "o teste falha", "do not edit tests", "run tests", "corrija o produto e execute os testes", "preservar os testes", "create source.js without changing tests"]) {
    assert.equal(asksForTests(task), false, task);
    assert.throws(() => parsePlannerReply(JSON.stringify({objective: "editar", create:["tests/new.test.js"]}), r.root, { task, orchestrated:true }), {code:"PLAN_INVALID"});
  }
  for (const task of ["adicione um teste", "criar testes de integração", "atualizar os testes", "write a test", "add unit tests", "inclua testes"]) {
    assert.equal(asksForTests(task), true, task);
  }
});

test("project discovery lists checks and mentioned paths without executing scripts or including secrets", t => {
  const { inspectProject } = require("../runtime/interaction/project-brief");
  const r = repo(t);
  fs.writeFileSync(path.join(r.root, "package.json"), JSON.stringify({scripts:{test:"node check.js",preinstall:"bad"},dependencies:{react:"*"}}));
  fs.writeFileSync(path.join(r.root, "check.js"), "throw Error('must not run')");
  fs.writeFileSync(path.join(r.root, ".env"), "SYNTHETIC=fixture");
  const info = inspectProject(r.root, "Ver @check.js @absent.js @.env");
  assert.deepEqual(info.frameworks, ["react"]);
  assert.deepEqual(info.languages, ["JavaScript"]);
  assert.deepEqual(info.targets, [{file:"check.js",listed:true},{file:"absent.js",listed:false}]);
  assert.deepEqual(info.checks, ["npm run test"]);
  assert.doesNotMatch(JSON.stringify(info), /env|SYNTHETIC|preinstall|bad/);
});

test("project discovery announces no check that the isolated session cannot run", t => {
  const { inspectProject } = require("../runtime/interaction/project-brief");
  const r = repo(t);
  fs.rmSync(path.join(r.root, "package.json"), { force: true });
  fs.writeFileSync(path.join(r.root, "go.mod"), "module x\n");
  assert.deepEqual(inspectProject(r.root).checks, []);
});

test("the interactive verifier cannot modify an external or original file on the isolated Linux path", {
  skip: process.env.MAESTRO_CHAT_E2E !== "1" ? "requires Linux bubblewrap, set MAESTRO_CHAT_E2E=1" : false
}, async t => {
  const f = await session(t, "success");
  const sentinels = [path.join(f.root, "original.txt"), path.join(f.tmp, "outside.txt")];
  for (const file of sentinels) fs.writeFileSync(file, "original");
  fs.appendFileSync(path.join(f.root, "test/form.test.js"),
    "\nfor (const file of " + JSON.stringify(sentinels) + ") { try { require('node:fs').writeFileSync(file, 'unexpected'); } catch {} }\n");
  f.git("add","test/form.test.js"); f.git("commit", "-qm","isolamento de verificação");
  const { state, error } = await attempt(f);
  assert.equal(error,null,error?.code);
  assert.equal(state.implement.verification.status,"passed");
  for (const file of sentinels) assert.equal(fs.readFileSync(file,"utf8"),"original");
});

test("the verifier cannot change a source file after a successful check and deliver the changed bytes", SKIP, async t => {
  const f = await session(t, "success");
  fs.appendFileSync(path.join(f.root, "test/form.test.js"),
    "\nrequire('node:fs').appendFileSync('form.js', '// unexpected edit after check');\n");
  f.git("commit","-qam","verificador que altera a entrada");
  const {error} = await attempt(f);
  assert.equal(error?.code,"SESSION_VERIFIED_EDIT_CHANGED");
  assert.doesNotMatch(fs.readFileSync(path.join(f.root,"form.js"),"utf8"),/unexpected/);
});

test("a redirected Git index blocks interactive work before the first write", t => {
  const r = repo(t);
  const { lockProject } = require("../runtime/interaction/result-lifecycle");
  const before = process.env.GIT_INDEX_FILE;
  process.env.GIT_INDEX_FILE = path.join(r.tmp, "synthetic-index");
  t.after(() => { if (before === undefined) delete process.env.GIT_INDEX_FILE; else process.env.GIT_INDEX_FILE = before; });
  assert.throws(() => lockProject(r.root), { code: "SESSION_GIT_ENV" });
  assert.equal(fs.existsSync(path.join(r.root,".orquestrador")),false);
});

test("retained adjustments do not save credential-like fields from the original task", t => {
  const r = repo(t);
  const { recordPending } = require("../runtime/interaction/result-lifecycle");
  const last = { ...r.worktree("12"), paths: ["a.txt"], origin: r.git(r.root,"rev-parse","HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace,"a.txt"),"a\n");
  recordPending(r.root, { last, state: last, task: "Ajuste o valor API_KEY=synthetic_value_12345" });
  const stored = fs.readFileSync(path.join(r.root,".orquestrador/runtime/pending.json"),"utf8");
  assert.doesNotMatch(stored,/synthetic_value_12345/);
});

test("a partial or binary review cannot authorize the entire proposal", async t => {
  const { recordPending, settleResult } = require("../runtime/interaction/result-lifecycle");
  for (const contents of ["x".repeat(401000), Buffer.from([0, 1, 2]), Buffer.from([0xe9, 0x20])]) {
    const r = repo(t);
    const last = { ...r.worktree("14"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
    fs.writeFileSync(path.join(last.workspace, "a.txt"), contents);
    const pending = recordPending(r.root, { last, state: last, task: "edit" });
    let partial;
    const result = await settleResult(r.root, pending, view => { partial = view.patchTruncated; return "apply"; });
    assert.equal(result.code, "APPLY_INCOMPLETE_DIFF");
    assert.equal(partial, true);
    assert.equal(fs.readFileSync(path.join(r.root, "a.txt"), "utf8"), "um\n");
    assert.equal((await settleResult(r.root, pending, () => "discard")).code, "APPLY_DECLINED");
    assert.equal(fs.existsSync(last.workspace), false);
  }
});

test("the result cannot silently include a new staged path outside the approved list", t => {
  const { recordPending } = require("../runtime/interaction/result-lifecycle");
  const r = repo(t);
  const last = { ...r.worktree("15"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace, "a.txt"), "ok\n");
  fs.writeFileSync(path.join(last.workspace, "other.txt"), "unexpected\n");
  r.git(last.workspace, "add", "other.txt");
  assert.throws(() => recordPending(r.root, { last, state: last, task: "edit" }), {code:"SESSION_SCOPE_VIOLATION"});
  assert.equal(r.git(last.workspace, "rev-parse", "HEAD").trim(), last.origin);
  assert.equal(fs.existsSync(path.join(r.root, "other.txt")), false);
});

test("a changed retained worktree cannot become the base for an adjustment", t => {
  const { recordPending } = require("../runtime/interaction/result-lifecycle");
  const { getPending } = require("../runtime/interaction/conversation");
  const r = repo(t);
  const last = { ...r.worktree("16"), paths: ["a.txt"], origin: r.git(r.root, "rev-parse", "HEAD").trim() };
  fs.writeFileSync(path.join(last.workspace, "a.txt"), "ok\n");
  recordPending(r.root, {last,state:last,task:"edit"});
  fs.writeFileSync(path.join(last.workspace, "a.txt"), "changed\n");
  r.git(last.workspace, "-c", "core.hooksPath=/dev/null", "commit", "-qam", "later");
  assert.throws(() => getPending(r.root), {code:"SESSION_INVALID_PENDING"});
  assert.equal(fs.existsSync(last.workspace), true);
});

test("an abandoned lock is taken over by one session only, and release never deletes another owner's lock", SKIP, async t => {
  const r = repo(t);
  const { spawn } = require("node:child_process");
  const { lockFile } = require("../runtime/interaction/result-lifecycle");
  const file = path.join(r.tmp, "race.lock");
  const wins = path.join(r.tmp, "wins");
  const code = `const { lockFile } = require(${JSON.stringify(require.resolve("../runtime/interaction/result-lifecycle"))});
    while (Date.now() < Number(process.argv[1]));
    try { lockFile(${JSON.stringify(file)}); require("node:fs").appendFileSync(${JSON.stringify(wins)}, "x"); setTimeout(() => {}, 1500); }
    catch (error) { if (error.code !== "SESSION_BUSY") { console.error(error); process.exitCode = 1; } }`;
  for (let round = 0; round < 3; round++) {
    fs.writeFileSync(file, "999999999");
    fs.rmSync(wins, { force: true });
    const start = String(Date.now() + 1000);
    const codes = await Promise.all(Array.from({ length: 6 }, () => new Promise(resolve =>
      spawn(process.execPath, ["-e", code, start], { stdio: "inherit" }).once("close", resolve))));
    assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
    assert.equal(fs.readFileSync(wins, "utf8"), "x");
  }
  const release = lockFile(file);
  fs.writeFileSync(file, String(process.ppid));
  release();
  assert.equal(fs.readFileSync(file, "utf8"), String(process.ppid));
  // Created but not filled yet: another session is starting. The same file left by a crash does not block forever.
  fs.writeFileSync(file, "");
  assert.throws(() => lockFile(file), { code: "SESSION_BUSY" });
  fs.utimesSync(file, new Date(0), new Date(0));
  lockFile(file)();
  assert.equal(fs.existsSync(file), false);
});

test("source files whose name merely ends in test, or inside src/tools, can be edited", () => {
  const { isTestPath, isVerifierPath } = require("../runtime/verification/input-integrity");
  for (const file of ["src/latest.js", "src/contest.ts", "src/tools/a.js", "packages/web/src/scripts/b.ts", "lib/tools/c.js"]) {
    assert.equal(isTestPath(file), false, file);
    assert.equal(isVerifierPath(file), false, file);
  }
  for (const file of ["test.js", "src/form.test.js", "src/form-test.js", "src/form_test.go", "src/FormTest.java", "src/FormTests.cs",
    "src/a.spec.ts", "test/helper.js", "src/__tests__/a.js", "packages/web/e2e/a.ts"]) assert.equal(isTestPath(file), true, file);
  for (const file of ["scripts/check.js", "tools/x.py", "packages/web/scripts/check.js", "frontend/tools/x.js", "src/package.json"])
    assert.equal(isVerifierPath(file), true, file);
});

test("a checker inside src that package.json runs is still guarded against changes", t => {
  const r = repo(t);
  const { verifierConfigSnapshot } = require("../runtime/verification/input-integrity");
  fs.mkdirSync(path.join(r.root, "src/tools"), { recursive: true });
  fs.writeFileSync(path.join(r.root, "package.json"), JSON.stringify({ scripts: { test: "node src/tools/check.js" } }));
  fs.writeFileSync(path.join(r.root, "src/tools/check.js"), "process.exit(1)");
  const before = verifierConfigSnapshot(r.root);
  assert.equal(before.unsafe, false);
  fs.writeFileSync(path.join(r.root, "src/tools/check.js"), "process.exit(0)");
  assert.notEqual(verifierConfigSnapshot(r.root).digest, before.digest);
});

test("a test named by the test script is guarded without a separator in its name; product files there are not", t => {
  const { verifierConfigSnapshot } = require("../runtime/verification/input-integrity");
  for (const [file, script, guarded] of [["src/integrationtest.js", "node ./src/integrationtest.js", true],
    ["src/checkout.js", "node src/checkout.js", false], ["src/inspector.js", "node src/inspector.js", false], ["src/latest.js", "node --test", false]]) {
    const r = repo(t);
    fs.mkdirSync(path.join(r.root, "src"));
    fs.writeFileSync(path.join(r.root, "package.json"), JSON.stringify({ scripts: { test: script } }));
    fs.writeFileSync(path.join(r.root, file), "process.exit(1)");
    r.git(r.root, "add", "-A"); r.git(r.root, "commit", "-qm", "x");
    const before = verifierConfigSnapshot(r.root);
    assert.equal(before.unsafe, false, file);
    fs.writeFileSync(path.join(r.root, file), "process.exit(0)");
    assert.equal(verifierConfigSnapshot(r.root).digest !== before.digest, guarded, file);
  }
});

const isolated = require("../runtime/verification/session-command").isolationTool();
for (const installed of [true, false]) {
  test("checks " + (installed ? "use the project's installed packages without changing them" : "report a missing program apart from failed tests"),
    { ...SKIP, skip: SKIP.skip || (installed && !isolated && "requires bubblewrap") }, async t => {
      const f = await session(t, "success");
      fs.writeFileSync(path.join(f.root, ".gitignore"), ".orquestrador/\nnode_modules/\n");
      fs.writeFileSync(path.join(f.root, "package.json"), JSON.stringify({ private: true, scripts: { test: "maestro-fake-runner" } }));
      f.git("add", ".gitignore", "package.json"); f.git("commit", "-qm", "runner");
      const cache = path.join(f.root, "node_modules/.cache");
      if (installed) {
        fs.mkdirSync(path.join(f.root, "node_modules/.bin"), { recursive: true });
        fs.writeFileSync(path.join(f.root, "node_modules/.bin/maestro-fake-runner"), "#!/bin/sh\nmkdir node_modules/.cache 2>/dev/null\nexit 0\n", { mode: 0o755 });
      }
      const { state, error } = await attempt(f);
      assert.equal(error?.code, installed ? undefined : "VERIFICATION_DEPENDENCIES_MISSING", error?.stack);
      if (installed) assert.equal(state.implement.verification.status, "passed");
      assert.equal(fs.existsSync(cache), false);
    });
}
