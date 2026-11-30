"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");

function readWorkflow(name) {
  return fs.readFileSync(path.join(repoRoot, ".github", "workflows", name), "utf8");
}

// The branch cutover is a policy change that is easy to undo by accident while
// editing workflow files. These checks fail if a release workflow starts
// accepting `v1` again, or if the floating `1.*` branch mapping returns.
test("tag and release workflows only run from main", () => {
  for (const file of ["auto-tag.yml", "release.yml"]) {
    const workflow = readWorkflow(file);
    const guard = workflow.split("\n").find((line) => /^\s+if:.*inputs\.confirm/.test(line));
    assert.ok(guard, `${file}: missing the confirm guard on the validate job`);
    assert.match(guard, /github\.ref_name == 'main'/, `${file}: guard must require main`);
    assert.doesNotMatch(guard, /'v1'/, `${file}: guard must not accept v1`);
  }
});

test("release workflows no longer map a version line to a branch", () => {
  for (const file of ["auto-tag.yml", "release.yml"]) {
    const workflow = readWorkflow(file);
    assert.doesNotMatch(
      workflow,
      /version"?\s*==\s*1\.\*/,
      `${file}: the 1.* branch mapping must stay removed`,
    );
  }
});

test("the site only publishes from main", () => {
  const workflow = readWorkflow("pages.yml");
  const push = workflow.slice(workflow.indexOf("  push:"), workflow.indexOf("  workflow_dispatch:"));
  assert.match(push, /branches: \[main\]/, "pages.yml push must be limited to main");
  assert.doesNotMatch(push, /\bv1\b/, "pages.yml push must not reference v1");
  const pullRequest = push.slice(push.indexOf("  pull_request:"));
  assert.match(pullRequest, /branches: \[main\]/, "pages.yml pull_request must be limited to main");
});

test("CI still runs for both the canonical and the frozen branch", () => {
  for (const file of ["test.yml", "security.yml"]) {
    const workflow = readWorkflow(file);
    assert.match(workflow, /branches: \[[^\]]*\bmain\b[^\]]*\]/, `${file} must run on main`);
    assert.match(workflow, /branches: \[[^\]]*\bv1\b[^\]]*\]/, `${file} must still cover v1 history`);
  }
});