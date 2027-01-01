"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { loadTaskProfile } = require("../runtime/interaction/task-session");
const { runMode, extractMentions, chooseStrategy, goalLimits, MODES } = require("../runtime/interaction/session-modes");
const { createRuntimeApplication } = require("../cli/shared-context");

const PROFILE = { version: 2, id: "claude-claude",
  planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "claude", model: "claude-haiku-5-5" } };

async function setup(t, scenario = "success") {
  const f = fixture(scenario); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const app = await createRuntimeApplication(f.root);
  const file = path.join(f.tmp, "profile.json");
  fs.writeFileSync(file, JSON.stringify(PROFILE));
  const calls = () => fs.existsSync(path.join(f.home, "claude-calls.log")) ? fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8").trim().split("\n") : [];
  const base = { app, projectPath: f.root, profile: loadTaskProfile(file), approvedPlannerUse: true, approvePlan: async () => true };
  return { f, calls, base };
}
const SKIP = { skip: process.platform === "win32", timeout: 90000 };

test("mention parsing and strategy: only tiny file-scoped tasks go direct; risk/complexity go planned", () => {
  assert.deepEqual(extractMentions("ajuste @src/a.js e @b.html. veja @c/d.test.ts, fim @"), ["src/a.js", "b.html", "c/d.test.ts"]);
  assert.equal(chooseStrategy("Corrija o texto do label", ["form.js"]).strategy, "direct");
  assert.equal(chooseStrategy("Corrija o texto do label", []).strategy, "planned", "no files, nothing to scope");
  assert.equal(chooseStrategy("Corrija o texto do label", ["a", "b", "c", "d"]).strategy, "planned");
  assert.equal(chooseStrategy("migrar a autenticação do módulo", ["a.js"]).strategy, "planned");
  assert.deepEqual([...MODES], ["native", "maestro", "plan", "orchestrate", "goal"]);
  assert.throws(() => goalLimits({ maxIterations: 9 }), { code: "GOAL_LIMITS_INVALID" });
});

test("Plan mode: planner only, no implementation, no change in any checkout", SKIP, async t => {
  const s = await setup(t);
  const result = await runMode({ ...s.base, mode: "plan", task: "Validar nome do cadastro" });
  assert.deepEqual(s.calls(), ["plan"]);
  assert.ok(result.state.planArtifact.files.includes("form.js"));
  assert.equal(result.state.implement, undefined);
  assert.match(fs.readFileSync(path.join(result.state.workspace, "form.js"), "utf8"), /return true/);
  assert.match(fs.readFileSync(path.join(s.f.root, "form.js"), "utf8"), /return true/);
});

test("direct strategy: executor only, scoped to the @files", SKIP, async t => {
  const s = await setup(t);
  const result = await runMode({ ...s.base, mode: "maestro", task: "Corrija o texto do label em @form.js" });
  assert.deepEqual(s.calls(), ["implement"]);
  assert.equal(result.state.plan, undefined);
  assert.deepEqual(result.state.planArtifact.files, ["form.js"]);
  assert.equal(result.state.implement.verification.status, "passed");
  await assert.rejects(runMode({ ...s.base, mode: "maestro", task: "Corrija o label em @view.html @nao-existe.js" }), { code: "BUILD_FILES_INVALID" });
});

test("Maestro mode picks the strategy: simple+file = 1 call (direct); otherwise plan + implement", SKIP, async t => {
  const direct = await setup(t);
  const a = await runMode({ ...direct.base, mode: "maestro", task: "Corrija o texto do label em @form.js" });
  assert.equal(a.strategy, "direct");
  assert.deepEqual(direct.calls(), ["implement"]);
  const planned = await setup(t);
  const b = await runMode({ ...planned.base, mode: "maestro", task: "Validar nome do cadastro" });
  assert.equal(b.strategy, "planned");
  assert.deepEqual(planned.calls(), ["plan", "implement"]);
});

test("Native mode is not a Maestro execution", SKIP, async t => {
  const s = await setup(t);
  await assert.rejects(runMode({ ...s.base, mode: "native", task: "x" }), { code: "MODE_UNSUPPORTED" });
});

test("Goal mode: fails once, needs approval to continue, then PASS with the Maestro policy decision", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const asked = [];
  const result = await runMode({ ...s.base, mode: "goal", task: "Validar nome do cadastro",
    approveContinue: async info => { asked.push(info); return true; } });
  assert.equal(result.decision, "PASS");
  assert.deepEqual(result.iterations.map(i => [i.iteration, i.decision]), [[1, "BLOCKED_NEEDS_USER"], [2, "PASS"]]);
  assert.equal(result.iterations[0].reason, "COST_USAGE_UNAVAILABLE", "unknown USD never unlocks unattended continuation");
  assert.deepEqual(asked.map(a => a.failure), ["VERIFICATION_FAILED"]);
  assert.deepEqual(s.calls(), ["plan", "implement", "plan", "implement"]);
  assert.equal(result.calls, 4);
});

test("Goal mode never continues without approval", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const result = await runMode({ ...s.base, mode: "goal", task: "Validar nome do cadastro", approveContinue: async () => false });
  assert.equal(result.decision, "BLOCKED_NEEDS_USER");
  assert.equal(result.reason, "CONTINUATION_NOT_APPROVED");
  assert.equal(s.calls().length, 2);
});

test("Goal mode stops a repeated identical failure and honours the call budget", SKIP, async t => {
  const repeated = await setup(t, "claude-fail-always");
  const a = await runMode({ ...repeated.base, mode: "goal", task: "Validar nome do cadastro", approveContinue: async () => true,
    limits: { maxRepeatSameFailure: 2 } });
  assert.equal(a.reason, "REPEATED_FAILURE_LIMIT");
  assert.equal(a.iterations.length, 2);
  const budget = await setup(t, "claude-fail-always");
  const b = await runMode({ ...budget.base, mode: "goal", task: "Validar nome do cadastro", approveContinue: async () => true,
    limits: { maxCalls: 3, maxRepeatSameFailure: 5 } });
  assert.equal(b.reason, "CALL_BUDGET_EXHAUSTED");
  assert.equal(budget.calls().length, 2);
});

test("Orchestrate always plans, even for a direct edit, without unnecessary questions", SKIP, async t => {
  const s = await setup(t);
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Corrija o texto em @form.js",
    askClarification: () => assert.fail("unnecessary question") });
  assert.equal(result.strategy, "planned");
  assert.equal(result.decision, "PASS");
  assert.deepEqual(s.calls(), ["plan", "implement"]);
});

test("Orchestrate carries clarification, approved plan and failing checks into a supervised repair", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const questions = [], approvals = [], retries = [];
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro ambíguo ORIGINAL_TASK_MARKER",
    askClarification: async question => { questions.push(question); return "Recusar nomes em branco"; },
    approvePlan: async plan => { approvals.push(plan); return true; },
    approveContinue: async info => { retries.push(info); return true; } });
  assert.equal(result.decision, "PASS", result.reason);
  assert.equal(result.calls, 5);
  assert.deepEqual(s.calls(), ["plan", "plan", "implement", "plan", "implement"]);
  assert.deepEqual(questions, ["Qual tratamento para espaços?"]);
  assert.equal(approvals.length, 2);
  for (const plan of approvals) assert.equal(plan.constraints.filter(line => line.includes("Recusar nomes em branco")).length, 1);
  assert.equal(retries.length, 1);
  assert.equal(retries[0].failure, "VERIFICATION_FAILED");
  assert.equal(retries[0].callsRemaining, 5);
  assert.ok(retries[0].diagnostic.length > 0);
  const prompts = fs.readFileSync(path.join(s.f.home, "planner-prompts.log"), "utf8").split("\n=====\n");
  assert.match(prompts[1], /Recusar nomes em branco/);
  assert.match(prompts[2], /Recusar nomes em branco/);
  assert.ok(prompts[2].includes(JSON.stringify(approvals[0])));
  assert.ok(prompts[2].includes(retries[0].diagnostic));
  assert.match(fs.readFileSync(path.join(result.state.sessions[0].workspace, "form.js"), "utf8"), /return false/);
  assert.match(fs.readFileSync(path.join(result.state.last.workspace, "form.js"), "utf8"), /name.trim/);
  assert.match(fs.readFileSync(path.join(s.f.root, "form.js"), "utf8"), /return true/);
});

test("Orchestrate stops on unanswered or duplicate questions and never sends them to the worker", SKIP, async t => {
  const s = await setup(t);
  const opts = { ...s.base, mode: "orchestrate", task: "Validar cadastro ambíguo repetir" };
  assert.equal((await runMode(opts)).reason, "CLARIFICATION_REQUIRED");
  let count = 0;
  const result = await runMode({ ...opts, askClarification: () => { count++; return "Recusar espaços"; } });
  assert.equal(result.reason, "CLARIFICATION_LIMIT");
  assert.equal(count, 1);
  assert.deepEqual(s.calls(), ["plan", "plan", "plan"]);
});

test("Orchestrate respects the profile's task-wide budget and does not inherit automatic retries", SKIP, async t => {
  const s = await setup(t, "claude-fail-always");
  const opts = { ...s.base, mode: "orchestrate", autoContinue: true, task: "Validar cadastro" };
  assert.equal((await runMode(opts)).reason, "CONTINUATION_NOT_APPROVED");
  const result = await runMode({ ...opts, profile: { ...opts.profile, budget: { maxCalls: 3 } },
    approveContinue: () => assert.fail("budget exhausted") });
  assert.equal(result.reason, "CALL_BUDGET_EXHAUSTED");
  assert.deepEqual(s.calls(), ["plan", "implement", "plan", "implement"]);
});

test("Orchestrate cannot execute a revised plan using consent from a previous plan", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  let approved = 0;
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro",
    approveContinue: () => true, approvePlan: () => ++approved === 1 });
  assert.equal(result.reason, "PLAN_NOT_APPROVED");
  assert.deepEqual(s.calls(), ["plan", "implement", "plan"]);
});

test("Orchestrate preserves the agreed criteria when a verified worker returns no changes", SKIP, async t => {
  const s = await setup(t, "claude-no-edit-first");
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro",
    approveContinue: ({ failure, diagnostic }) => {
      assert.equal(failure, "SESSION_NO_CHANGES");
      assert.match(diagnostic, /sem alterar/);
      return true;
    } });
  assert.equal(result.decision, "PASS", result.reason);
  assert.deepEqual(s.calls(), ["plan", "implement", "plan", "implement"]);
  assert.deepEqual(result.state.last.planArtifact.acceptanceCriteria, ["Rejeitar vazio e espaços", "Corrigir validação"]);
});

test("Orchestrate stops before a paid call when the time budget expires during approval", SKIP, async t => {
  const s = await setup(t);
  let clock = 0;
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro",
    now: () => clock, limits: { maxDurationMs: 60000 }, approvePlan: () => { clock = 60001; return true; } });
  assert.equal(result.reason, "DURATION_BUDGET_EXHAUSTED");
  assert.deepEqual(s.calls(), ["plan"]);
});

test("Orchestrate pins a balance selection once, even across roles and retries", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const refs = [];
  const nexus = require("../runtime/accounts/nexus").createNexusAccounts();
  const role = { ...s.base.profile.planner, account: "claude:balance" };
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro",
    profile: { ...s.base.profile, planner: role, executor: role },
    accounts: { resolve(ref, options) { refs.push(ref); return nexus.resolve(ref, options); } },
    approveContinue: () => true });
  assert.equal(result.decision, "PASS", result.reason);
  assert.deepEqual(refs, ["claude:balance", "claude:spare", "claude:spare", "claude:spare"]);
});

test("failure diagnostics bound output and redact command flags as well as check output", () => {
  const { failureTail } = require("../runtime/interaction/session-modes");
  const failed = { implement: { verification: { checks: [
    { command: "check --token example-value", exitCode: 1, stdout: "password=example-value", stderr: "expected true" }
  ] } } };
  const diagnostic = failureTail(failed);
  assert.doesNotMatch(diagnostic, /example-value/);
  assert.match(diagnostic, /expected true/);
  assert.equal(failureTail(failed, 8).length, 8);
});

test("Orchestrate catches a missing deliverable even when the existing tests would pass, then resumes the partial edit", SKIP, async t => {
  const s = await setup(t, "claude-omits-helper");
  const retries = [], plans = [];
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro e criar helper",
    approvePlan: plan => { plans.push(plan); return true; },
    approveContinue: info => { retries.push(info); return true; } });
  assert.equal(result.decision, "PASS", result.reason);
  assert.deepEqual(retries.map(r => r.failure), ["SESSION_INCOMPLETE"]);
  assert.match(retries[0].diagnostic, /lib\/helper\.js/);
  assert.deepEqual(plans.map(p => p.files), [["form.js", "lib/helper.js"], ["lib/helper.js"]]);
  assert.deepEqual(s.calls(), ["plan", "implement", "plan", "implement"]);
  assert.match(fs.readFileSync(path.join(result.state.last.workspace, "form.js"), "utf8"), /name.trim/);
  assert.ok(fs.existsSync(path.join(result.state.last.workspace, "lib/helper.js")));
  assert.equal(fs.existsSync(path.join(s.f.root, "lib/helper.js")), false);
});

test("Orchestrate guides a planner back to a tracked file instead of silently creating its guessed path", SKIP, async t => {
  const s = await setup(t, "claude-guesses-path");
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar nome no form" });
  assert.equal(result.decision, "PASS", result.reason);
  assert.deepEqual(s.calls(), ["plan", "plan", "implement"]);
  const prompts = fs.readFileSync(path.join(s.f.home, "planner-prompts.log"), "utf8").split("\n=====\n");
  assert.match(prompts[1], /src\/form\.js/);
  assert.match(prompts[1], /"form\.js"/);
  assert.deepEqual(result.state.last.paths, ["form.js"]);
});

test("Orchestrate cannot declare an incomplete change successful by removing an outstanding file from the revised plan", SKIP, async t => {
  const s = await setup(t, "claude-drops-helper");
  const result = await runMode({ ...s.base, mode: "orchestrate", task: "Validar cadastro e criar helper", approveContinue: () => true });
  assert.equal(result.decision, "BLOCKED_NEEDS_USER");
  assert.equal(result.reason, "PLAN_INVALID");
  assert.deepEqual(s.calls(), ["plan", "implement", "plan", "plan"]);
  assert.match(fs.readFileSync(path.join(s.f.home, "planner-prompts.log"), "utf8"), /Faltam entregas aprovadas em create.*lib\/helper/);
  assert.match(fs.readFileSync(path.join(s.f.root, "form.js"), "utf8"), /return true/);
});

test("Orchestrate routes a confirmed negative review into a new approved plan and mandatory second review", SKIP, async t => {
  const s = await setup(t, "claude-review-correctable");
  const plans = [], retries = [];
  const profile = { ...s.base.profile, reviewer: PROFILE.planner, review: "always" };
  const result = await runMode({ ...s.base, mode: "orchestrate", task:"Validar cadastro", profile,
    approvePlan: plan => { plans.push(plan); return true; },
    approveContinue: info => { retries.push(info); return true; } });
  assert.equal(result.decision,"PASS");
  assert.deepEqual(s.calls(),["plan","implement","review","plan","implement","review"]);
  assert.equal(plans.length,2);
  assert.equal(retries[0]?.failure,"REVIEW_CHANGES_REQUESTED");
  assert.match(retries[0].diagnostic,/falta caso de espaços/);
  assert.match(fs.readFileSync(path.join(s.f.home, "planner-prompts.log"), "utf8"),/falta caso de espaços/);
});

test("Orchestrate does not start a correction that cannot afford the required review", SKIP, async t => {
  const s = await setup(t, "claude-review-changes");
  const profile = { ...s.base.profile, reviewer: PROFILE.planner, review: "always", budget: {maxCalls:5} };
  const result = await runMode({ ...s.base, mode:"orchestrate", task:"Validar cadastro", profile,
    approveContinue: () => assert.fail("budget does not cover another review") });
  assert.equal(result.reason,"CALL_BUDGET_EXHAUSTED");
  assert.deepEqual(s.calls(),["plan","implement","review"]);
});

test("Orchestrate enforces the duration budget during a provider call, even before a successful reply", SKIP, async t => {
  const s = await setup(t);
  let clock = 0, capped;
  const execute = s.base.app.executePreparedRun.bind(s.base.app);
  s.base.app.executePreparedRun = async (prepared, request, options) => {
    capped = request.executionTimeoutMs;
    const result = await execute(prepared,request,options);
    clock = 10001;
    return result;
  };
  const result = await runMode({ ...s.base, mode:"orchestrate", task:"Como validar o cadastro?", limits:{maxDurationMs:10000}, now:()=>clock });
  assert.equal(result.reason,"DURATION_BUDGET_EXHAUSTED");
  assert.equal(capped,10000);
  assert.deepEqual(s.calls(),["plan"]);
});

test("the approved repair includes the sanitized failure even when the planner omitted the detail", SKIP, async t => {
  const s = await setup(t,"claude-fail-first");
  const plans = [], evidence = [];
  const result = await runMode({ ...s.base, mode:"orchestrate", task:"Validar cadastro",
    approvePlan: plan => { plans.push(plan); return true; },
    approveContinue: info => { evidence.push(info.diagnostic); return true; } });
  assert.equal(result.decision,"PASS");
  assert.equal(plans[0].failureEvidence,undefined);
  assert.equal(plans[1].failureEvidence?.kind,"VERIFICATION_FAILED");
  assert.equal(plans[1].failureEvidence.excerpt,evidence[0]);
  assert.match(evidence[0],/Matemática/);
  const received = JSON.parse(fs.readFileSync(path.join(s.f.home, "repair-handoff.json"),"utf8"));
  assert.equal(received.evidence,true);
  assert.equal(received.instruction,true);
});

test("usage separates calls and includes the prior failed attempt once in the session total", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const calls = [];
  const result = await runMode({ ...s.base, mode:"orchestrate", task:"Validar cadastro ambíguo", askClarification:()=>"Recusar espaços",
    approveContinue:()=>true, onStage:(stage, data)=>{ if(stage==="result") calls.push(data.callUsage?.inputTokens); } });
  assert.equal(result.decision,"PASS");
  assert.deepEqual(calls,[11,11,11,11,11]);
  assert.equal(result.state.usage.plan.inputTokens,33);
  assert.equal(result.state.usage.implement.inputTokens,22);
});
