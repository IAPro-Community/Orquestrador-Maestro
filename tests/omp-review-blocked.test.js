"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { openUi } = require("./fixtures/omp-ui");

test("a rejected review shows findings and a read-only diff without making the change applicable", {
  skip: process.platform === "win32", timeout: 90000
}, async t => {
  const role = { provider: "claude", model: "claude-haiku-5-5" };
  const profile = { version: 2, id: "review", planner: role, executor: role, reviewer: role, review: "always" };
  const s = await openUi(t, { profile, scenario: "claude-review-changes" });
  await s.say("corrigir cadastro", "Sim", "Ver diff", "Fechar");
  const review = s.dialogs.find(d => d.title.includes("falta caso de espaços"));
  assert.deepEqual(review?.options, ["Ver diff", "Fechar"]);
  assert.match(s.dialogs.find(d => d.body)?.body || "", /\+exports\.validName.*trim/);
  assert.doesNotMatch(JSON.stringify(s.messages), /name\.trim\(\)/);
  assert.match(s.read("form.js"), /return true/);
  assert.equal(s.branches(), "");
});
