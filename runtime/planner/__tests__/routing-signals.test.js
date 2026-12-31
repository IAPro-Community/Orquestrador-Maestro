"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const {
  capabilitiesFromFiles,
  capabilitiesFromStack,
  collectRoutingSignals,
  detectStack,
  verifiedMemorySkillHints
} = require("../routing-signals");

test("stack detection derives deterministic capabilities from repository manifests", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-stack-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    dependencies: { react: "1", "@nestjs/core": "1", "@prisma/client": "1" }
  }), "utf8");
  fs.writeFileSync(path.join(root, "Dockerfile"), "FROM node:24\n", "utf8");
  fs.mkdirSync(path.join(root, ".github", "workflows"), { recursive: true });

  const stack = detectStack(root);
  assert.ok(stack.includes("react"));
  assert.ok(stack.includes("nestjs"));
  assert.ok(stack.includes("prisma"));
  assert.ok(stack.includes("docker"));
  assert.ok(stack.includes("github-actions"));

  const capabilities = capabilitiesFromStack(stack);
  assert.ok(capabilities.includes("frontend"));
  assert.ok(capabilities.includes("api-design"));
  assert.ok(capabilities.includes("database"));
  assert.ok(capabilities.includes("containers"));
  assert.ok(capabilities.includes("ci"));
});

test("changed files derive capability hints without selecting a skill", () => {
  const capabilities = capabilitiesFromFiles([
    "src/components/Login.tsx",
    "prisma/migrations/001.sql",
    ".github/workflows/test.yml"
  ]);
  assert.deepEqual(capabilities, ["ci", "database", "frontend"]);
});

test("only verified memory skill tags become routing hints", () => {
  const memory = {
    search(projectId, query) {
      assert.equal(query.verified, true);
      return [
        { tags: ["skill-systematic-debugging", "other"] },
        { tags: ["skill:skill-verification-before-completion"] }
      ];
    }
  };
  const hints = verifiedMemorySkillHints(memory, { repositoryId: "repo_x", branch: "main" }, "bug");
  assert.deepEqual(hints, ["skill-systematic-debugging", "skill-verification-before-completion"]);
});

test("collectRoutingSignals includes git scope and changed files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-signals-"));
  execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "1" } }), "utf8");
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["commit", "-m", "init"], { cwd: root, stdio: "ignore" });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "2" } }), "utf8");

  const signals = collectRoutingSignals(root);
  assert.equal(signals.gitContext.vcs, "git");
  assert.deepEqual(signals.changedFiles, ["package.json"]);
  assert.ok(signals.stackCapabilities.includes("frontend"));
  assert.ok(signals.scopeCapabilities.includes("build-tooling"));
});


test("native routing can exclude unrelated workspace changes", () => {
  const signals = collectRoutingSignals(process.cwd(), { intent: "git status", includeWorkspaceChanges: false });
  assert.deepEqual(signals.changedFiles, []);
  assert.deepEqual(signals.scopeCapabilities, []);
});

test("stack detection degrades on missing workspaces and ignores external package symlinks", () => {
  const missing = path.join(os.tmpdir(), "maestro-routing-missing-" + process.pid + "-" + Date.now());
  assert.deepEqual(detectStack(missing), []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-symlink-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-outside-"));
  try {
    fs.writeFileSync(path.join(outside, "package.json"), JSON.stringify({ dependencies: { react: "1" } }));
    fs.symlinkSync(path.join(outside, "package.json"), path.join(root, "package.json"));
    fs.writeFileSync(path.join(outside, "go.mod"), "module example.test\n");
    fs.symlinkSync(path.join(outside, "go.mod"), path.join(root, "go.mod"));
    fs.mkdirSync(path.join(outside, "workflows"), { recursive: true });
    fs.mkdirSync(path.join(root, ".github"), { recursive: true });
    fs.symlinkSync(path.join(outside, "workflows"), path.join(root, ".github", "workflows"));
    assert.deepEqual(detectStack(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("routing signals tolerate malformed dependency maps and tag lists", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-malformed-"));
  try {
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: ["react"], devDependencies: "jest" }));
    assert.ok(detectStack(root).includes("node"));
    assert.deepEqual(capabilitiesFromStack(null), []);
    assert.deepEqual(capabilitiesFromFiles(null), []);
    const memory = { search: () => [null, { tags: "bad" }, { tags: [42, "skill-good"] }] };
    const hints = verifiedMemorySkillHints(memory, { repositoryId: "r" }, "x");
    assert.deepEqual(hints, ["skill-good"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("changed-file collection is bounded against huge git index output", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { execFileSync } = require("node:child_process");
  const { resolveChangedFiles } = require("../routing-signals");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-bounded-files-"));
  try {
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
    fs.writeFileSync(path.join(root, ".gitignore"), "*.tmp\n");
    execFileSync("git", ["add", ".gitignore"], { cwd: root });
    execFileSync("git", ["commit", "-m", "init"], { cwd: root, stdio: "ignore" });
    for (let i = 0; i < 700; i++) fs.writeFileSync(path.join(root, `f${i}.js`), "x");
    assert.equal(resolveChangedFiles(root).length, 500);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
