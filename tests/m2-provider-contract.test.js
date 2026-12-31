"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { AiInterviewer } = require("../runtime/planner/ai-interviewer");
const { BatchIntentDiscoverer } = require("../runtime/planner/batch-intent-discoverer");
const { IntentReconciler } = require("../runtime/planner/intent-reconciler");
const { SemanticPlanner } = require("../runtime/planner/semantic-planner");

const workspacePath = path.resolve("project-other-than-cwd");
const discovery = { questions: [], detectedUnknowns: [], requirementsToAdd: [], constraintsToAdd: [] };
const reconciliation = { objective: "Products", addRequirements: ["Show products"], addConstraints: [], detectedUnknowns: [] };
const failure = { stdout: JSON.stringify({ type: "error", error: { message: "Unknown model PRIVATE" } }), exitCode: 0 };
const success = body => ({ stdout: JSON.stringify(body), exitCode: 0 });
function stub(id, reply) {
  const requests = [];
  const provider = {
    id, detect: async () => ({ installed: true }),
    execute: async req => {
      requests.push(req);
      return { result: Promise.resolve(reply(req, requests.length)) };
    }
  };
  const application = { providers: new Map([[id, provider]]) };
  const interview = new AiInterviewer({ application, workspacePath, aiProvider: id, intent: "Products",
    resolvedSkills: [], preflightFacts: { language: "TypeScript" } });
  return { application, provider, requests, interview };
}

for (const id of ["claude", "codex", "agy"]) {
  test("classic discovery, reconciliation and legacy refinement use the project and final " + id + " reply", async () => {
    const { requests, interview } = stub(id, req => {
      const body = JSON.stringify(req.prompt.includes("batch intent discovery") ? discovery : reconciliation);
      const event = id === "claude" ? { type: "result", subtype: "success", is_error: false, result: body }
        : id === "agy" ? { event: "result", result: { status: "SUCCESS", response: body } }
          : { type: "item.completed", item: { type: "agent_message", text: body } };
      return { stdout: JSON.stringify({ type: "text", text: "working" }) + "\n" + JSON.stringify(event), exitCode: 0 };
    });
    const result = await interview.runBatch();
    assert.deepEqual(result.answers.requirements, ["Show products"]);
    assert.equal(requests.length, 2);
    await interview.refiner.refine(interview.intentSpec);
    assert.equal(requests.length, 3);
    for (const request of requests) {
      assert.equal(request.workspacePath, workspacePath);
      assert.equal(request.sessionStage, "plan");
    }
  });

  test("classic " + id + " planning refuses a failed event without a retry or fallback", async () => {
    const { application, requests } = stub(id, () => failure);
    const planner = new SemanticPlanner({ application, plannerTarget: { providerId: id, model: "default" } });
    await assert.rejects(planner.plan({ workspacePath, missionBrief: { id: "m", objective: "Products" } }),
      e => e.failureKind === "provider" && !e.message.includes("PRIVATE"));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].sessionStage, "plan");
    assert.equal(requests[0].workspacePath, workspacePath);
  });
}

test("async missing and rejected detections do not start discovery or reconciliation", async () => {
  for (const detect of [async () => false, async () => ({ installed: false }), async () => { throw Error("missing"); }]) {
    const { provider, requests } = stub("opencode", () => success(discovery));
    provider.detect = detect;
    const result = await new BatchIntentDiscoverer({ provider }).discover("Products", {}, [], {});
    assert.equal(result.discoveryRound, 0);
    assert.equal((await new IntentReconciler({ provider }).reconcile({}, [], {})).success, false);
    assert.equal(requests.length, 0);
  }
});

test("provider failures cannot become proposals or trigger another inference", async () => {
  for (const result of [
    { ...success(discovery), exitCode: 1, stderr: "401 unauthorized PRIVATE" },
    { ...success(discovery), timedOut: true }, { ...success(discovery), cancelled: true },
    failure, success({ event: "result", result: { status: "FAILED" } }),
    success({ type: "turn.failed" }), success({ type: "result", is_error: true, result: "PRIVATE" })
  ]) {
    const { interview, requests } = stub("codex", () => result);
    await assert.rejects(interview.runBatch(), e => /^PROVIDER_/.test(e.code) && !e.message.includes("PRIVATE"));
    assert.equal(requests.length, 1);
    await assert.rejects(interview.refiner.refine(interview.intentSpec), e => /^PROVIDER_/.test(e.code));
    assert.equal(requests.length, 2);
  }
});

test("reconciliation provider failures cannot fall through to legacy refinement", async () => {
  const { interview, requests } = stub("opencode", (_, n) => n === 1 ? success(discovery) : failure);
  await assert.rejects(interview.runBatch(), e => e.code === "PROVIDER_MODEL_UNAVAILABLE");
  assert.equal(requests.length, 2);
  assert.ok(requests.every(q => q.sessionStage === "plan"), "OpenCode plans read-only like the other clients");
});

test("only malformed output is retried, a later auth failure stops immediately", async () => {
  const { interview, requests } = stub("claude", (_, n) => n === 1
    ? { stdout: "broken" } : { exitCode: 1, stderr: "401 unauthorized PRIVATE" });
  await assert.rejects(interview.runBatch(), e => e.code === "PROVIDER_AUTH_REQUIRED");
  assert.equal(requests.length, 2);
});

test("an explicitly completed interactive refinement preserves partial information", async () => {
  const { interview, requests } = stub("claude", (_, n) => n === 1
    ? success(discovery) : success({ ...reconciliation, objective: "Browse products", addRequirements: [] }));
  interview.p = { note() {}, spinner: () => ({ start() {}, stop() {} }), log: { success() {} } };
  const spec = await interview.runInteractive();
  assert.equal(spec.status, undefined);
  assert.equal(spec.answers.intent, "Browse products");
  assert.equal(spec.ambiguity, 1);
  assert.equal(requests.length, 2);
});

test("classic planner prefers the final structured reply over earlier messages", async () => {
  const response = JSON.stringify({
    tasks: [{ id: "t1", title: "Analyze Codebase", objective: "Read patterns", type: "analyze", dependsOn: [] }],
    assumptions: [], rationale: "Establish current behavior"
  });
  const { application, requests } = stub("agy", () => ({
    exitCode: 0, stdout: JSON.stringify({ text: "working" }) + "\n" +
      JSON.stringify({ event: "result", result: { status: "SUCCESS", response } })
  }));
  const planner = new SemanticPlanner({ application, plannerTarget: { providerId: "agy", model: "default" } });
  const plan = await planner.plan({ workspacePath, missionBrief: { id: "m", objective: "Analyze products" }, allowFallback: false });
  assert.equal(plan.planningMode, "local-ai");
  assert.equal(requests.length, 1);
});

test("discovery asks only for blocking choices and accepts an explicit empty answer once", async () => {
  const { requests, provider } = stub("codex", () => success(discovery));
  const discoverer = new BatchIntentDiscoverer({ provider, workspacePath });
  const result = await discoverer.discover("Write docs", { userDecisions: ["Use Portuguese"] }, [],
    { items: [{ key: "hidden-detail", value: "not-for-this-prompt" }] });
  assert.equal(result.valid, true);
  assert.equal(requests.length, 1);
  const { prompt } = requests[0];
  assert.match(prompt, /only about unresolved human decisions that block/);
  assert.match(prompt, /Use Portuguese/);
  assert.doesNotMatch(prompt, /as many relevant|hidden-detail|not-for-this-prompt/);
  const activation = JSON.parse(prompt.match(/e\.g\. (\{"all":.*\})\./)[1]);
  const { evaluateActivation } = require("../runtime/planner/question-scheduler");
  assert.equal(evaluateActivation(activation, new Map([["q1", "fullstack"]])), true);
  assert.equal(evaluateActivation(activation, new Map([["q1", "backend"]])), false);
});
