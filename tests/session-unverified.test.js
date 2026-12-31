"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { loadTaskProfile, executeTaskSession } = require("../runtime/interaction/task-session");
const { runMode } = require("../runtime/interaction/session-modes");
const { applyChange, summarizeChange } = require("../runtime/interaction/apply-result");
const { createRuntimeApplication } = require("../cli/shared-context");

const SKIP = { skip: process.platform === "win32", timeout: 90000 };
const claude = { provider: "claude", model: "claude-haiku-5-5" };

// A project with no test/lint/build scripts, as a newcomer's repository usually is.
async function noTests(t) {
  const f = fixture("success"); t.after(f.cleanup);
  fs.writeFileSync(path.join(f.root, "package.json"), JSON.stringify({ private: true }));
  f.git("commit", "-qam", "sem testes");
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const file = path.join(f.tmp, "p.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "hh", planner: claude, executor: claude }));
  return { f, app: await createRuntimeApplication(f.root), profile: loadTaskProfile(file) };
}

test("a project without tests still runs, but the result is recorded as unverified, never passed", SKIP, async t => {
  const { f, app, profile } = await noTests(t);
  const state = {};
  let checks;
  await executeTaskSession({ app, projectPath: f.root, profile, task: "Validar nome do cadastro", state, approvedPlannerUse: true,
    approvePlan: async (_plan, commands) => { checks = commands; return true; } });
  assert.deepEqual(checks, [], "the approval dialog is told there is nothing to run");
  assert.equal(state.unverified, true);
  assert.equal(state.implement.run.status, "completed");
  assert.equal(state.implement.verification.status, "skipped");
  assert.equal(state.implement.verification.metadata.applicability, "not_applicable");
  assert.match(fs.readFileSync(path.join(state.workspace, "form.js"), "utf8"), /trim\(\)/);
  assert.match(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), /return true/, "nothing reaches the project before the user accepts it");
  const store = fs.readFileSync(path.join(f.root, ".orquestrador/runtime/runs.json"), "utf8");
  const outcome = JSON.parse(store).events.filter(e => e.type === "outcome.validated" && e.data?.taskId === state.implement.run.taskId);
  assert.equal(JSON.parse(store).runs.find(r => r.id === state.implement.run.id).metadata.resolution.outcome.state, "needs_attention", "an unverified change is never validated");
  assert.equal(outcome.length, 0);
  assert.doesNotMatch(JSON.stringify(JSON.parse(store).verifications.filter(v => v.runId === state.implement.run.id)), /"status":"passed"/);

  // Accepting moves exactly the session's change into the checkout and keeps the user's own local edits.
  assert.deepEqual(summarizeChange(state.workspace).map(file => file.path), ["form.js"]);
  applyChange({ workspacePath: state.workspace, projectPath: f.root });
  assert.match(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), /trim\(\)/);
  assert.match(fs.readFileSync(path.join(f.root, "view.html"), "utf8"), /local uncommitted/);
  assert.match(f.git("status", "--porcelain"), /M form\.js/);
  assert.equal(f.git("diff", "--cached", "--name-only"), "", "applied as a local change, never staged");
});

test("applying refuses to overwrite a file the user changed meanwhile", SKIP, async t => {
  const { f, app, profile } = await noTests(t);
  const state = {};
  await executeTaskSession({ app, projectPath: f.root, profile, task: "Validar nome do cadastro", state, approvedPlannerUse: true, approvePlan: async () => true });
  fs.appendFileSync(path.join(f.root, "form.js"), "// minha edição\n");
  assert.throws(() => applyChange({ workspacePath: state.workspace, projectPath: f.root }), { code: "APPLY_LOCAL_CHANGES" });
  assert.match(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), /minha edição/);
});

test("Plan mode never requires tests", SKIP, async t => {
  const { f, app, profile } = await noTests(t);
  const outcome = await runMode({ app, projectPath: f.root, profile, task: "Validar nome do cadastro", mode: "plan", approvedPlannerUse: true, approvePlan: async () => true });
  assert.deepEqual([...outcome.state.planArtifact.files], ["form.js"]);
});

test("Maestro's run records are hidden from git status locally, once, and only when the project does not ignore them", SKIP, t => {
  const { excludeMaestroState } = require("../runtime/interaction/session-scope");
  const f = fixture("success"); t.after(f.cleanup);
  const exclude = path.join(f.root, ".git/info/exclude");
  assert.equal(excludeMaestroState(f.root), false, "the fixture's .gitignore already covers it");
  assert.doesNotMatch(fs.existsSync(exclude) ? fs.readFileSync(exclude, "utf8") : "", /\.orquestrador/);
  fs.writeFileSync(path.join(f.root, ".gitignore"), "");
  f.git("commit", "-qam", "sem gitignore");
  fs.mkdirSync(path.join(f.root, ".orquestrador/runtime"), { recursive: true });
  fs.writeFileSync(path.join(f.root, ".orquestrador/runtime/runs.json"), "{}");
  assert.match(f.git("status", "--porcelain"), /\?\? \.orquestrador\//);
  assert.equal(excludeMaestroState(f.root), true);
  assert.equal(excludeMaestroState(f.root), false, "idempotent");
  assert.doesNotMatch(f.git("status", "--porcelain"), /\.orquestrador/);
  assert.equal(fs.readFileSync(exclude, "utf8").match(/^\.orquestrador\/$/gm).length, 1);
  assert.equal(f.git("status", "--porcelain", "--", ".gitignore"), "", "nothing versioned was changed");
});

test("Maestro's own folder is hidden from git status locally, once, without touching versioned files", SKIP, t => {
  const { excludeMaestroState } = require("../runtime/interaction/session-scope");
  const f = fixture(); t.after(f.cleanup);
  const file = path.join(f.root, ".git/info/exclude");
  const before = fs.readFileSync(file, "utf8");
  assert.equal(excludeMaestroState(f.root), false, "the project already ignores it");
  assert.equal(fs.readFileSync(file, "utf8"), before);
  fs.writeFileSync(path.join(f.root, ".gitignore"), "\n"); f.git("commit", "-qam", "sem regra");
  fs.mkdirSync(path.join(f.root, ".orquestrador")); fs.writeFileSync(path.join(f.root, ".orquestrador/x"), "1");
  assert.equal(excludeMaestroState(f.root), true);
  assert.equal(excludeMaestroState(f.root), false);
  assert.equal(fs.readFileSync(file, "utf8").match(/^\.orquestrador\/$/gm).length, 1);
  assert.doesNotMatch(f.git("status", "--porcelain"), /orquestrador|gitignore/);
});
