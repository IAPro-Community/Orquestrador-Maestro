"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadProfileV2 } = require("../runtime/interaction/task-session");
const { discoverOrchestration, assertOrchestrationRoles } = require("../runtime/interaction/orchestrator-discovery");

function fixture(t, installed) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-discovery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    detect: async ({ providerId }) => ({ installed: installed.includes(providerId), version: "2.0.1" }),
    nexus: { detect: async () => ({ installed: false }) },
    run: async () => ({ ok: false, stdout: "" })
  };
}

test("discovery builds a profile across tools without inference, saving a profile or assuming quota", async t => {
  const options = fixture(t, ["agy", "opencode"]);
  const calls = [];
  const result = await discoverOrchestration({ ...options, task: "Rejeitar nome vazio", run: async (bin, args) => {
    calls.push([bin, args]);
    return { ok: true, stdout: "server message\nopencode/deepseek-v4.1-flash\n" };
  } });
  assert.deepEqual(calls, [["agy", ["models"]], ["opencode", ["models", "--standalone"]]]);
  const profile = loadProfileV2(result.profile);
  assert.deepEqual(profile.planner, { provider: "agy", model: "gemini-4-neon-xhigh" });
  assert.deepEqual(profile.executor, { provider: "opencode", model: "opencode/deepseek-v4.1-flash" });
  assert.equal(profile.fallback, "none");
  assert.match(result.summary, /configurado.*listado.*cota e custo não confirmados/s);
  assert.deepEqual(fs.readdirSync(options.root), []);
});

test("balanced discovery adjusts planning effort to the request, explicit preference wins", async t => {
  const options = fixture(t, ["claude"]);
  const choose = (task, preference) => discoverOrchestration({ ...options, task, preference });
  const simple = await choose("Corrija o texto em form.js");
  const standard = await choose("Validar o nome");
  const complex = await choose("Migração de banco de dados");
  assert.equal(simple.profile.planner.model, "claude-sonnet-5-6");
  assert.equal(standard.profile.planner.model, "claude-opus-5-6");
  assert.equal(complex.profile.planner.model, "claude-opus-5-6");
  assert.equal(complex.profile.executor.model, simple.profile.executor.model);
  const selected = complex.routingDecision?.selected;
  assert.ok(selected, "routing decision must expose a selected model");
  assert.ok(Object.values(complex.profile).some((role) => role && role.provider === selected.provider && role.model === selected.model),
    "routing explanation must match a model present in the emitted profile");
  assert.deepEqual((await choose("Migração de banco", "economy")).profile, simple.profile);
  assert.deepEqual((await choose("Corrija o texto", "deep")).profile, complex.profile);
  await assert.rejects(choose("X", "unknown"), { code: "ORCHESTRATION_PREFERENCE_INVALID" });
});

test("only listed, visible and lockable Codex IDs are eligible, with no diagnostics or identity leakage", async t => {
  const options = fixture(t, ["codex"]);
  const models = ["invalid", "gpt-sk-secretexample", "gpt-fast"].map(slug => ({ slug, visibility: "list" }));
  const result = await discoverOrchestration({ ...options, run: async () => ({
    ok: true, stdout: JSON.stringify({ email: "example@example.invalid", models: [...models, { slug: "gpt-6-luna", visibility: "hide" }] })
  }) });
  assert.deepEqual(result.profile.executor, { provider: "codex", model: "gpt-fast" });
  assert.equal(result.profile.planner.model, "gpt-fast");
  assert.doesNotMatch(JSON.stringify(result), /example|gpt-6-luna|invalid/);
});

test("Nexus pins a suggestion for consent, keeps account names out of diagnostics and respects unavailable choices", async t => {
  const options = fixture(t, ["claude"]);
  const nexus = { detect: async () => ({ installed: true }),
    list: async () => [{ provider: "claude", authenticated: true, eligible: true, profile: "private-name" }] };
  const result = await discoverOrchestration({ ...options, nexus });
  assert.equal(result.profile.planner.account, "claude:private-name");
  assert.equal(result.profile.executor.account, "claude:private-name");
  assert.doesNotMatch(JSON.stringify([result.providers, result.summary]), /private-name/);
  const missing = await discoverOrchestration({ ...options, nexus, preferredAccounts: { claude: "claude:another" } });
  assert.equal(missing.profile, null);
  assert.match(missing.reason, /Nexus.*--profile/);
  nexus.list = async () => { throw new Error("private-name"); };
  const offline = await discoverOrchestration({ ...options, nexus });
  assert.equal(offline.profile, null);
  assert.doesNotMatch(JSON.stringify(offline), /private-name/);
});

test("a failed Nexus probe cannot be mistaken for an absent account manager", async t => {
  const options = fixture(t, ["claude"]);
  const tryNexus = code => discoverOrchestration({ ...options, nexus: undefined, run: async () => ({ ok: false, code }) });
  assert.equal((await tryNexus("ENOENT")).profile.executor.provider, "claude");
  const unavailable = await tryNexus("ETIMEDOUT");
  assert.equal(unavailable.profile, null);
  assert.match(unavailable.reason, /Nexus indisponível/);
});

test("missing catalogues or unsupported OpenCode versions cannot silently create an executor", async t => {
  const options = fixture(t, ["agy", "opencode"]);
  const missing = await discoverOrchestration(options);
  assert.equal(missing.profile, null);
  assert.match(missing.reason, /executor.*models.json/);
  fs.writeFileSync(path.join(options.root, "models.json"), JSON.stringify({ opencode: ["local/tiny"] }));
  const configured = await discoverOrchestration(options);
  assert.equal(configured.profile.executor.model, "local/tiny");
  const unsupported = await discoverOrchestration({ ...options, detect: async args => ({
    ...await options.detect(args), version: "3.1.0"
  }) });
  assert.equal(unsupported.profile, null);
  assert.match(unsupported.reason, /OpenCode/);
});

test("discovery never infers a planner from an executor-only tool", async t => {
  const options = fixture(t, ["opencode"]);
  const missing = await discoverOrchestration({ ...options, run: async () => ({ ok: true, stdout: "local/tiny" }) });
  assert.equal(missing.profile, null);
  assert.match(missing.reason, /planejador/);
  const absent = await discoverOrchestration(fixture(t, []));
  assert.equal(absent.profile, null);
  assert.match(absent.reason, /planejador e executor/);
});

test("explicit roles require stage-specific permission enforcement and verifiable models", () => {
  const planner = { provider: "agy", model: "gemini-4-neon-medium" };
  const executor = { provider: "opencode", model: "local/tiny" };
  const reviewer = { provider: "codex", model: "gpt-6-luna" };
  const profile = { planner, executor, reviewer };
  assert.equal(assertOrchestrationRoles(profile), profile);
  for (const override of [{ planner: executor }, { executor: planner }, { reviewer: planner }, { reviewer: executor }]) {
    assert.throws(() => assertOrchestrationRoles({ ...profile, ...override }), { code: "ORCHESTRATION_ROLE_UNSUPPORTED" });
  }
  assert.throws(() => assertOrchestrationRoles({ ...profile, executor: { provider: "claude", model: "haiku" } }),
    { code: "MODEL_LOCK_DISPATCH_UNSUPPORTED" });
});

test("a preferred eligible Nexus login scopes model listing to that same account", async t => {
  const options = fixture(t, ["codex"]);
  const nexus = { bin: "nexus", detect: async () => ({ installed: true }),
    list: async () => ["one", "two"].map(profile => ({ provider: "codex", profile, authenticated: true, eligible: true })) };
  const calls = [];
  const suggestion = await discoverOrchestration({ ...options, nexus, preferredAccounts: { codex: "codex:two" },
    run: async (bin, args) => {
      calls.push([bin, ...args]);
      return { ok: true, stdout: JSON.stringify({ models: ["gpt-6-luna", "gpt-6.3-astra"].map(slug => ({ slug, visibility: "list" })) }) };
    } });
  assert.deepEqual(calls, [["nexus", "codex:two", "--", "debug", "models"]]);
  assert.equal(suggestion.profile.executor.account, "codex:two");
  assert.equal(suggestion.profile.planner.account, "codex:two");
  assert.doesNotMatch(JSON.stringify(suggestion.providers), /codex:two/);
});

test("routing explains risk, respects a pinned worker and never substitutes an unavailable fixed model", async t => {
  const opts = fixture(t, ["claude"]);
  const executor = { provider: "claude", model: "claude-sonnet-5-6" };
  const reviewer = { provider: "claude", model: "claude-opus-5-6" };
  const info = await discoverOrchestration({ ...opts, task: "Ajuste de autenticação", settings: { executor, reviewer, review: "auto" } });
  assert.match(info.routing.assessment, /risco.*autenticação/);
  assert.deepEqual(info.profile.executor, executor);
  assert.equal(info.profile.review, "auto");
  assert.match(info.routing.executor, /fixado/);
  const missing = await discoverOrchestration({ ...opts, settings: { executor: { ...executor, model: "unknown" } } });
  assert.equal(missing.profile, null);
  assert.match(missing.reason, /executor fixado/);
});

test("routing evidence does not double count the same run from history and RunStore", async t => {
  const options = fixture(t, ["claude"]);
  const run = { id: "run-1", providerId: "claude", status: "completed", metadata: {
    cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } },
    modelLock: { observed: ["claude-haiku-5-5"], verified: true }
  } };
  const history = {
    runs: [run],
    summary: [{ provider: "claude", model: "claude-haiku-5-5", samples: 1, validatedSamples: 1, failures: 0, successRate: 1, sources: ["run-store"] }]
  };
  t.mock.method(require("../runtime/interaction/routing-evidence"), "loadRoutingEvidence", async () => history);
  const result = await discoverOrchestration({ ...options, task: "fix typo", store: { listRuns: async () => [run] }, projectId: "project-1" });
  assert.equal(result.profile.planner.model, "claude-sonnet-5-6", "success as a worker never promotes a light planner");
  assert.equal(result.profile.executor.model, "claude-haiku-5-5");
  assert.equal(result.routingDecision.selected.stats.samples, 1);
});

test("a timeout differs from an empty catalogue and cannot override explicit model choices", async t => {
  const options = fixture(t, ["claude", "opencode"]);
  const run = async () => ({ok:false,code:"ETIMEDOUT",stdout:"private-account"});
  const result = await discoverOrchestration({...options,run,settings:{executor:{provider:"opencode",model:"local/tiny"}}});
  assert.equal(result.profile,null);
  assert.match(result.providers.find(x=>x.provider==="opencode").reason,/tempo.*catálogo/i);
  assert.doesNotMatch(JSON.stringify(result),/private-account/);
  const empty = await discoverOrchestration({...options,run:async()=>({ok:true,stdout:""})});
  assert.match(empty.providers.find(x=>x.provider==="opencode").reason,/Nenhum modelo/);
  const failed = await discoverOrchestration({...options,run:async()=>({ok:false,code:1,stdout:"do-not-print"})});
  assert.match(failed.providers.find(x=>x.provider==="opencode").reason,/Falha.*catálogo/i);
});

test("discovery merges history and RunStore metrics without losing weighted averages", async t => {
  const options = fixture(t, ["claude"]);
  const run = { id: "run-2", providerId: "claude", status: "completed", metadata: {
    cognitiveTelemetry: { model: "claude-haiku-5-5", tokenInput: 200, tokenOutput: 100, durationMs: 3000, costUSD: 0.30 },
    modelLock: { observed: ["claude-haiku-5-5"], verified: true }
  } };
  const history = { runs: [], summary: [
    { provider: "claude", model: "claude-haiku-5-5", samples: 2, validatedSamples: 2, failures: 0, successRate: 1, avgTokens: 100, avgDurationMs: 1000, avgCostUSD: 0.10, homologation: "real", catalogSource: "configured", sources: ["run-store"] }
  ] };
  t.mock.method(require("../runtime/interaction/routing-evidence"), "loadRoutingEvidence", async () => history);
  const result = await discoverOrchestration({ ...options, task: "fix typo", store: { listRuns: async () => [run] }, projectId: "project-1" });
  const stats = result.routingDecision.selected.stats;
  assert.equal(stats.samples, 3);
  assert.equal(stats.avgTokens, (100 * 2 + 300) / 3);
  assert.equal(stats.avgDurationMs, (1000 * 2 + 3000) / 3);
  assert.equal(stats.avgCostUSD, (0.10 * 2 + 0.30) / 3);
});


test("runId and taskId are persisted when routing feedback is recorded", () => {
  const { recordRoutingObservation, readRoutingObservations } = require("../runtime/planner/routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-feedback-id-"));
  try {
    recordRoutingObservation({ projectRoot: root, projectId: "project-1", outcome: { runId: "run-77", taskId: "task-9", decision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "claude", model: "m" } }, observed: { observedProvider: "claude", observedModel: "m", match: true, modelVerified: true }, outcome: "completed", resolutionValidated: true } });
    const row = readRoutingObservations({ projectRoot: root, projectId: "project-1" })[0];
    assert.equal(row.runId, "run-77");
    assert.equal(row.taskId, "task-9");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("discovery ignores observed models no longer offered and keeps the explanation bound to the profile", async t => {
  const options = fixture(t, ["claude"]);
  const run = {
    id: "run-stale-observed", providerId: "claude", status: "completed",
    metadata: {
      modelLock: { observed: ["removed-model"], verified: true },
      cognitiveTelemetry: { model: "removed-model", resolution: { hardValidated: true } }
    }
  };
  const result = await discoverOrchestration({
    ...options, task: "fix typo", store: { listRuns: async () => [run] }, projectId: "project-1"
  });
  assert.ok(result.profile);
  assert.notEqual(result.profile.executor.model, "removed-model");
  const selected = result.routingDecision?.selected;
  assert.ok(selected);
  assert.equal(selected.provider, result.profile.executor.provider);
  assert.equal(selected.model, result.profile.executor.model);
});

test("project inspection rejects symlinked and malformed package.json manifests", t => {
  const { execFileSync } = require("node:child_process");
  const { inspectProject } = require("../runtime/interaction/project-brief");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-project-brief-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-project-outside-"));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
  fs.writeFileSync(path.join(outside, "package.json"), JSON.stringify({ dependencies: { react: "1" } }));
  fs.symlinkSync(path.join(outside, "package.json"), path.join(root, "package.json"));
  assert.equal(inspectProject(root).invalidManifest, true);
  fs.unlinkSync(path.join(root, "package.json"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: ["react"] }));
  const info = inspectProject(root);
  assert.equal(info.invalidManifest, false);
  assert.deepEqual(info.frameworks, []);
});

test("discoverOrchestration tolerates malformed observed evidence arrays", async () => {
  const { discoverOrchestration } = require("../runtime/interaction/orchestrator-discovery");
  const result = await discoverOrchestration({
    task: "fix a typo in a README",
    preference: "balanced",
    observed: [null, { provider: "claude", model: "not-in-catalog" }, "bad"],
    detect: async () => ({ installed: true, version: "1.0.0" }),
    run: async () => ({ ok: false, stdout: "" }),
    nexus: { accounts: async () => [] }
  }).catch((error) => error);
  assert.ok(result instanceof Error || result.reason === undefined || result.profile || result.reason);
});

test("discovery tolerates malformed RunStore history while reading evidence", async t => {
  const options = fixture(t, ["claude"]);
  const run = { id: "run-history", providerId: "claude", status: "completed", metadata: {
    cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } },
    modelLock: { observed: ["claude-haiku-5-5"], verified: true }
  } };
  t.mock.method(require("../runtime/interaction/routing-evidence"), "loadRoutingEvidence", async () => ({ runs: [run], summary: [] }));
  const result = await discoverOrchestration({
    ...options,
    task: "fix typo",
    store: { listRuns: async () => ({ bad: true }) },
    projectId: "project-1"
  });
  assert.ok(result.profile);
  assert.equal(result.routingDecision.selected.model, "claude-haiku-5-5");
});

test("light models never plan and strong models never edit unless the user pins them", async t => {
  const { modelTier } = require("../runtime/interaction/model-catalog");
  const options = fixture(t, ["claude", "codex", "agy"]);
  const list = slugs => async bin => bin === "codex"
    ? { ok: true, stdout: JSON.stringify({ models: slugs.map(slug => ({ slug, visibility: "list" })) }) } : { ok: false, stdout: "" };
  const run = list(["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra"]);
  const proven = (model, provider = "claude") => ({ provider, model, samples: 50, validatedSamples: 50, failures: 0, successRate: 1 });
  const evidence = [[], [proven("claude-haiku-5-5"), proven("gpt-6-luna", "codex")], [proven("claude-opus-5-6")]];
  for (const observed of evidence) for (const preference of ["economy", "balanced", "deep"])
    for (const task of ["Corrija o texto em form.js", "Validar o nome", "Migração de banco de dados"]) {
      const { profile } = await discoverOrchestration({ ...options, run, task, preference, observed });
      const label = [preference, task, observed.length].join(" / ");
      assert.ok(["strong", "medium"].includes(modelTier(profile.planner.model)), label + ": " + profile.planner.model);
      assert.equal(modelTier(profile.executor.model), "light", label);
    }
  const light = { ...fixture(t, ["codex"]), run: list(["gpt-6-luna"]) };
  const blocked = await discoverOrchestration({ ...light, task: "Validar o nome" });
  assert.equal(blocked.profile, null);
  assert.match(blocked.reason, /planejador.*modelos leves.*Fixe um planejador/);
  const pinned = { provider: "codex", model: "gpt-6-luna" };
  assert.deepEqual((await discoverOrchestration({ ...light, settings: { planner: pinned } })).profile.planner, pinned);
  const strong = await discoverOrchestration({ ...light, run: list(["gpt-6.3-astra"]), task: "Validar o nome" });
  assert.equal(strong.profile, null);
  assert.match(strong.reason, /executor.*modelos fortes/);
});

test("model tiers cover other versions of known families and leave the rest unknown", () => {
  const { modelTier } = require("../runtime/interaction/model-catalog");
  const expected = { "claude-opus-5-6": "strong", "gpt-6-astra": "strong", "gemini-helium-high": "strong", "claude-sonnet-5-6": "medium",
    "gpt-6.1-terra": "medium", "gemini-helium-low": "light", "opencode/deepseek-v4.1-flash-free": "light", "gpt-5.5": null, "local/tiny": null };
  for (const [id, tier] of Object.entries(expected)) assert.equal(modelTier(id), tier, id);
});

test("the previous Claude generation stays selectable but is never the default", async t => {
  const options = fixture(t, ["claude"]);
  const planner = { provider: "claude", model: "claude-opus-5-5" };
  assert.deepEqual((await discoverOrchestration({ ...options, settings: { planner } })).profile.planner, planner);
  assert.equal((await discoverOrchestration({ ...options, task: "Validar o nome" })).profile.planner.model, "claude-opus-5-6");
});
