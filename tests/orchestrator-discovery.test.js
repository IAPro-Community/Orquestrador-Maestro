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
  assert.deepEqual(profile.planner, { provider: "agy", model: "gemini-4-neon-medium" });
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
  assert.equal(simple.profile.planner.model, "claude-haiku-5-5");
  assert.equal(standard.profile.planner.model, "claude-sonnet-5-5");
  assert.equal(complex.profile.planner.model, "claude-opus-5-5");
  assert.equal(complex.profile.executor.model, simple.profile.executor.model);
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
      return { ok: true, stdout: JSON.stringify({ models: [{ slug: "gpt-6-luna", visibility: "list" }] }) };
    } });
  assert.deepEqual(calls, [["nexus", "codex:two", "--", "debug", "models"]]);
  assert.equal(suggestion.profile.executor.account, "codex:two");
  assert.equal(suggestion.profile.planner.account, "codex:two");
  assert.doesNotMatch(JSON.stringify(suggestion.providers), /codex:two/);
});

test("routing explains risk, respects a pinned worker and never substitutes an unavailable fixed model", async t => {
  const opts = fixture(t, ["claude"]);
  const executor = { provider: "claude", model: "claude-sonnet-5-5" };
  const reviewer = { provider: "claude", model: "claude-opus-5-5" };
  const info = await discoverOrchestration({ ...opts, task: "Ajuste de autenticação", settings: { executor, reviewer, review: "auto" } });
  assert.match(info.routing.assessment, /risco.*autenticação/);
  assert.deepEqual(info.profile.executor, executor);
  assert.equal(info.profile.review, "auto");
  assert.match(info.routing.executor, /fixado/);
  const missing = await discoverOrchestration({ ...opts, settings: { executor: { ...executor, model: "unknown" } } });
  assert.equal(missing.profile, null);
  assert.match(missing.reason, /executor fixado/);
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
