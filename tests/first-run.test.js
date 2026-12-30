"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chooseProfile, ensureFirstRun } = require("../runtime/interaction/first-run");
const { getActive, getProfile } = require("../runtime/interaction/profiles");

const account = (provider, profile, eligible = true) => ({ provider, profile, authenticated: true, eligible, reason: eligible ? null : "EXHAUSTED" });

test("first run pairs a strong planner with a light executor and pins an eligible Nexus account explicitly (never :balance)", () => {
  const choice = chooseProfile(["claude", "codex"], [account("claude", "spent", false), account("claude", "work")]);
  assert.deepEqual(choice.raw.planner, { provider: "claude", model: "claude-opus-5-5", account: "claude:work" });
  assert.deepEqual(choice.raw.executor, { provider: "claude", model: "claude-haiku-5-5", account: "claude:work" });
});
test("first run without Nexus uses the harness's own login", () => {
  assert.deepEqual(chooseProfile(["claude"], null).raw.planner, { provider: "claude", model: "claude-opus-5-5" });
});
test("first run skips a harness whose Nexus accounts are all unavailable", () => {
  const choice = chooseProfile(["claude", "codex"], [account("claude", "a", false), account("codex", "b")]);
  assert.deepEqual(choice.raw.planner, { provider: "codex", model: "gpt-6.3-astra", account: "codex:b" });
  assert.deepEqual(choice.raw.executor, { provider: "codex", model: "gpt-6-luna", account: "codex:b" });
});
test("first run with nothing usable creates nothing and explains what to install", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-first-")); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = await ensureFirstRun({ root, detect: async () => ({ installed: false }), nexus: { detect: async () => ({ installed: false }) } });
  assert.equal(result.created, false);
  assert.match(result.reason, /Claude Code/);
  assert.equal(fs.existsSync(path.join(root, "interaction-state.json")), false);
});
test("first run saves and activates the auto profile once", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-first-")); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const deps = { root, detect: async ({ providerId }) => ({ installed: providerId === "claude" }), nexus: { detect: async () => ({ installed: false }) } };
  assert.equal((await ensureFirstRun(deps)).created, true);
  assert.deepEqual(getActive({ root }), { profile: "auto", mode: "maestro" });
  assert.equal(getProfile("auto", { root }).executor.model, "claude-haiku-5-5");
  assert.equal((await ensureFirstRun(deps)).created, false, "an existing choice is never replaced");
});

test("a saved mode alone does not count as a chosen profile", async t => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-first-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  require("../runtime/interaction/profiles").setActive({ mode: "plan" }, { root });
  assert.doesNotMatch(fs.readFileSync(path.join(root, "interaction-state.json"), "utf8"), /profile/);
  const result = await require("../runtime/interaction/first-run").ensureFirstRun({ root, detect: async () => ({ installed: false }), nexus: { detect: async () => ({ installed: false }) } });
  assert.match(result.reason || "", /nenhum harness/);
});
