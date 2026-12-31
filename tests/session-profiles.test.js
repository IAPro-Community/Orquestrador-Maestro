"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listProfiles, getProfile, saveProfile, getActive, setActive, describe } = require("../runtime/interaction/profiles");
const { discoverModels, modelTier } = require("../runtime/interaction/model-catalog");

const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-profiles-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const raw = (id, extra = {}) => ({ version: 2, id, planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "codex", model: "gpt-6-luna" }, ...extra });

test("every shipped example profile validates and the builtin v1 stays", t => {
  const root = tmp(t);
  const all = listProfiles({ root });
  assert.deepEqual(all.filter(p => p.invalid), []);
  for (const id of ["neon-deepseek", "haiku-haiku", "luna-haiku", "haiku-luna", "opus-haiku", "astra-luna", "claude-opencode", "strong-cheap-reviewer"]) assert.ok(all.some(p => p.id === id), id);
  assert.equal(getProfile("neon-deepseek", { root }).planner.provider, "agy");
  assert.equal(describe(getProfile("strong-cheap-reviewer", { root })).reviewer, "codex/gpt-6.2-sol");
  const legacy = ["haiku-haiku", "haiku-luna", "luna-haiku"]; // still loadable, no longer suggested
  for (const p of all.filter(p => !legacy.includes(p.id))) {
    const { planner, executor } = getProfile(p.id, { root });
    assert.ok(["strong", "medium"].includes(modelTier(planner.model)), p.id);
    assert.equal(modelTier(executor.model), "light", p.id);
  }
});
test("user profiles: validated before writing, never overwritten silently, override examples, invalid ones reported", t => {
  const root = tmp(t);
  saveProfile(raw("mine"), { root });
  assert.equal(getProfile("mine", { root }).executor.model, "gpt-6-luna");
  assert.throws(() => saveProfile(raw("mine"), { root }), { code: "PROFILE_EXISTS" });
  saveProfile(raw("mine", { planner: { provider: "claude", model: "claude-sonnet-5-5" } }), { root, overwrite: true });
  assert.equal(getProfile("mine", { root }).planner.model, "claude-sonnet-5-5");
  assert.throws(() => saveProfile(raw("bad", { planner: { provider: "claude", model: "haiku-ish", account: "codex:x" } }), { root }), { code: "PROFILE_INVALID" });
  assert.equal(fs.existsSync(path.join(root, "profiles", "bad.json")), false);
  assert.deepEqual(fs.readdirSync(path.join(root, "profiles")).filter(name => name.startsWith(".validate")), []);
  fs.writeFileSync(path.join(root, "profiles", "broken.json"), "{ not json");
  assert.match(listProfiles({ root }).find(p => p.id === "broken").invalid, /./);
  saveProfile(raw("haiku-haiku", { executor: { provider: "claude", model: "claude-opus-5-5" } }), { root });
  assert.equal(listProfiles({ root }).find(p => p.id === "haiku-haiku").source, "user");
  for (const id of ["../etc/passwd", "A B", ""]) assert.throws(() => getProfile(id, { root }), { code: "PROFILE_NOT_FOUND" });
});
test("active profile and mode persist; unknown ones are refused and corrupt state falls back", t => {
  const root = tmp(t);
  assert.deepEqual(getActive({ root }), { profile: "neon-deepseek", mode: "maestro" });
  setActive({ profile: "haiku-haiku", mode: "plan" }, { root });
  assert.deepEqual(getActive({ root }), { profile: "haiku-haiku", mode: "plan" });
  assert.throws(() => setActive({ mode: "orchestrate" }, { root }), { code: "MODE_UNSUPPORTED" });
  assert.throws(() => setActive({ mode: "goal" }, { root }), { code: "MODE_UNSUPPORTED" });
  assert.throws(() => setActive({ mode: "turbo" }, { root }), { code: "MODE_UNSUPPORTED" });
  assert.throws(() => setActive({ profile: "ghost" }, { root }), { code: "PROFILE_NOT_FOUND" });
  fs.writeFileSync(path.join(root, "interaction-state.json"), "garbage");
  assert.deepEqual(getActive({ root }), { profile: "neon-deepseek", mode: "maestro" });
});
test("model catalog: discovered from the harness listing, configured when there is none, never invented", async t => {
  const root = tmp(t);
  const codexList = JSON.stringify({ models: [{ slug: "gpt-6-luna", visibility: "list" }, { slug: "gpt-reserve", visibility: "hide" }] });
  const found = await discoverModels("codex", { root, run: async () => ({ ok: true, stdout: codexList }) });
  assert.deepEqual(found.map(m => [m.id, m.source, m.homologation]), [["gpt-6-luna", "discovered", "real"]]);
  assert.deepEqual((await discoverModels("opencode", { root, run: async () => ({ ok: true, stdout: "opencode/deepseek-v4.1-flash\nnoise line\nanthropic/claude-x" }) })).map(m => m.id),
    ["opencode/deepseek-v4.1-flash", "anthropic/claude-x"]);
  assert.deepEqual(await discoverModels("opencode", { root, run: async () => ({ ok: false, stdout: "" }) }), [], "listing failed, nothing configured");
  fs.writeFileSync(path.join(root, "models.json"), JSON.stringify({ opencode: ["local/qwen-coder"], claude: ["claude-custom-1", 5] }));
  assert.deepEqual((await discoverModels("opencode", { root, run: async () => ({ ok: false, stdout: "" }) })).map(m => [m.id, m.source]), [["local/qwen-coder", "configured"]]);
  const claude = await discoverModels("claude", { root });
  assert.ok(claude.every(m => m.source === "configured"));
  assert.ok(claude.some(m => m.id === "claude-custom-1") && !claude.some(m => m.id === 5));
});

test("model catalog bounds listing/counted providers and ignores symlinked models.json", async t => {
  const root = tmp(t);
  const outside = tmp(t);
  fs.writeFileSync(path.join(outside, "models.json"), JSON.stringify({ opencode: ["outside/model"] }));
  fs.symlinkSync(path.join(outside, "models.json"), path.join(root, "models.json"));
  assert.deepEqual(await discoverModels("opencode", { root, run: async () => ({ ok: false, stdout: "" }) }), []);
  const stdout = Array.from({ length: 300 }, (_, i) => "provider/model-" + i).join("\n");
  const models = await discoverModels("opencode", { root, run: async () => ({ ok: true, stdout }) });
  assert.equal(models.length, 128);
  assert.equal(new Set(models.map((m) => m.id)).size, 128);
});

test("chat settings store only validated selections, never authorization, and can be reset", t => {
  const root = tmp(t);
  const { conversationKey, readSettings, saveSettings } = require("../runtime/interaction/orchestration-settings");
  const key = conversationKey(root, "omp", "a");
  const choice = { preference: "balanced", accounts: { claude: "claude:work" }, executor: raw("profile").executor };
  saveSettings(key, { ...choice, approved: true, task: "marker", executor: { ...choice.executor, approved: true } }, root);
  assert.deepEqual(readSettings(key, root), choice);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "orchestration", key + ".json"))), choice);
  assert.equal(readSettings(conversationKey(root, "terminal", "a"), root), null);
  assert.equal(readSettings(conversationKey(path.join(root, "other"), "omp", "a"), root), null);
  for (const ref of ["codex:work", "claude:balance", "invalid"]) {
    assert.throws(() => saveSettings(key, { ...choice, accounts: { claude: ref } }, root));
  }
  assert.throws(() => saveSettings(key, { ...choice, executor: { provider: "agy", model: "gemini-4-neon-low" } }, root));
  assert.throws(() => saveSettings("../bad", choice, root));
  assert.deepEqual(readSettings(key, root), choice);
  saveSettings(key, null, root);
  assert.equal(readSettings(key, root), null);
});

test("Antigravity exposes only model IDs from the account's structured model listing", async () => {
  const calls = [];
  const run = async (...args) => {
    calls.push(args);
    return { ok: true, stdout: "Fetching available models...\n\x1b[32mgemini-4-neon-high\x1b[0m\tGemini Neon (High)\r\ngemini-4-carbon-low\tCarbon\nnot a model\n" };
  };
  const result = await discoverModels("agy", { run, prefix: ["nexus", "agy:one", "--"] });
  assert.deepEqual(calls, [["nexus", ["agy:one", "--", "models"]]]);
  assert.deepEqual(result.map(m => [m.id, m.source]), [["gemini-4-neon-high", "discovered"], ["gemini-4-carbon-low", "discovered"]]);
  const fallback = await discoverModels("agy", { run: async () => ({ ok:false, stdout:"gemini-pro\tPro" }) });
  assert.ok(fallback.length && fallback.every(m => m.source === "configured"));
});

test("OpenCode 2 lists models on a private server and 1.x retains its original arguments", async () => {
  for (const major of [1, 2]) {
    const calls = [];
    const run = async (bin, args) => { calls.push([bin, args]); return { ok: true, stdout: "opencode/example-free\n" }; };
    const models = await discoverModels("opencode", { run, major, prefix: ["nexus", "opencode:one", "--"] });
    assert.equal(models[0].id, "opencode/example-free");
    assert.deepEqual(calls, [["nexus", ["opencode:one", "--", "models", ...(major === 2 ? ["--standalone"] : [])]]]);
  }
});

test("the builtin id cannot silently save a different provider from the one that runs", t => {
  const root = tmp(t);
  const id = "neon-deepseek";
  const profile = raw(id);
  assert.throws(() => saveProfile(profile, { root }), { code: "PROFILE_RESERVED" });
  const filename = path.join(root, "profiles", id + ".json");
  assert.equal(fs.existsSync(filename), false);
  // Existing collisions are left untouched. The list and execution agree on the builtin.
  fs.writeFileSync(filename, JSON.stringify(profile));
  const listed = listProfiles({ root }).find(p => p.id === id);
  assert.equal(listed.source, "builtin");
  assert.equal(listed.planner, describe(getProfile(id, { root })).planner);
  assert.equal(fs.readFileSync(filename, "utf8"), JSON.stringify(profile));
});

test("profiles ignore symlinked files and reject unsafe overwrite targets", t => {
  const root = tmp(t);
  const outside = tmp(t);
  fs.mkdirSync(path.join(root, "profiles"), { recursive: true });
  const profile = raw("neon-deepseek");
  fs.writeFileSync(path.join(outside, "bad.json"), JSON.stringify({ ...profile, id: "outside-profile" }));
  fs.symlinkSync(path.join(outside, "bad.json"), path.join(root, "profiles", "outside-profile.json"));
  assert.ok(!listProfiles({ root }).some((item) => item.id === "outside-profile"));
  assert.throws(() => getProfile("outside-profile", { root }), { code: "PROFILE_INVALID" });
  fs.symlinkSync(path.join(outside, "bad.json"), path.join(root, "profiles", "target-profile.json"));
  assert.throws(() => saveProfile({ ...profile, id: "target-profile" }, { root, overwrite: true }), { code: "PROFILE_PATH_UNSAFE" });
});
