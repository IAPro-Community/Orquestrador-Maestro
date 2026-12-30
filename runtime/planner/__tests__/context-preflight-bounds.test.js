"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gatherPreflight, readProjectText } = require("../context-preflight");

test("context preflight bounds large contract files and rejects symlinks escaping the project", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-preflight-bounds-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-preflight-outside-"));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "a".repeat(10000));
  fs.mkdirSync(path.join(root, "DEV"));
  fs.writeFileSync(path.join(root, "DEV", "HANDOFF.md"), "😀".repeat(3000));
  fs.writeFileSync(path.join(outside, "secret.txt"), "outside-secret");
  fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "package.json"));

  const facts = gatherPreflight(root, "test bounds");
  assert.equal(facts.agentsContract.length, 1500);
  assert.equal(facts.devState["DEV/HANDOFF.md"].length, 2000);
  assert.equal(facts.projectName, path.basename(root));
  assert.equal(readProjectText(root, "package.json", 1000), null);
  assert.equal(readProjectText(root, "AGENTS.md", 12), "aaaaaaaaaaaa");
});

test("context preflight ignores malformed package.json shapes and non-object dependency maps", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-preflight-shape-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: ["bad"], dependencies: ["react"], devDependencies: "typescript" }));
  const facts = gatherPreflight(root, "test malformed package");
  assert.equal(facts.projectName, path.basename(root));
  assert.equal(facts.projectNameSourcePath, null);
  assert.deepEqual(facts.dependencies, {});
  assert.equal(facts.stackSourcePath, "package.json");
});
