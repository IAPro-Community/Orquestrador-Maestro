"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listProfiles, getProfile, saveProfile, getActive, setActive, describe } = require("../runtime/interaction/profiles");
const { discoverModels } = require("../runtime/interaction/model-catalog");

const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-profiles-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const raw = (id, extra = {}) => ({ version: 2, id, planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "codex", model: "gpt-6-luna" }, ...extra });

test("every shipped example profile validates and the builtin v1 stays", t => {
  const root = tmp(t);
  const all = listProfiles({ root });
  assert.deepEqual(all.filter(p => p.invalid), []);
  for (const id of ["neon-deepseek", "haiku-haiku", "luna-haiku", "haiku-luna", "claude-opencode", "strong-cheap-reviewer"]) assert.ok(all.some(p => p.id === id), id);
  assert.equal(getProfile("neon-deepseek", { root }).planner.provider, "agy");
  assert.equal(describe(getProfile("strong-cheap-reviewer", { root })).reviewer, "codex/gpt-6-luna");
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
