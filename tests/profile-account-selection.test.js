"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { withAccounts } = require("../cli/extensions/omp/profile-roles.cjs");

test("conversation accounts replace explicit profile accounts when chosen, never saved preferences", () => {
  const profile = {
    version: 2, id: "p",
    planner: { provider: "claude", model: "m", account: "claude:work" },
    executor: { provider: "codex", model: "c", account: "codex:lab" },
    reviewer: { provider: "claude", model: "r", account: "claude:review" }
  };
  const chosen = withAccounts(profile, { claude: "claude:selected" }, { claude: "claude:saved" });
  assert.equal(chosen.planner.account, "claude:selected");
  assert.equal(chosen.executor.account, "codex:lab");
  assert.equal(chosen.reviewer.account, "claude:selected");

  const preferred = withAccounts(profile, {}, { claude: "claude:saved" });
  assert.equal(preferred.planner.account, "claude:work", "an explicit profile account wins over a saved preference");
  assert.equal(preferred.executor.account, "codex:lab");

  const fallback = withAccounts({ ...profile, planner: { provider: "claude", model: "m" } }, {}, { claude: "claude:saved" });
  assert.equal(fallback.planner.account, "claude:saved");
});
