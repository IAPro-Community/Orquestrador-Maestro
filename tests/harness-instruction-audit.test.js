"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { instructionSource, summarizeInstructions } = require("../scripts/audit-harness-instructions");

test("static footprint audit attributes only explicitly configured instruction blobs", () => {
  const files = {
    "home/AGENTS.md": Buffer.from("ação"),
    "orquestrador/SKILLS_ROUTER.json": Buffer.from("catalog"),
    "tool-profiles/opencode/hooks.md": Buffer.from("hook")
  };
  const summary = summarizeInstructions({ instructions: ["~/AGENTS.md", "~/.orquestrador/SKILLS_ROUTER.json", "~/.opencode/hooks.md"] }, file => files[file]);
  assert.equal(summary.references, 3);
  assert.equal(summary.bytes, Object.values(files).reduce((sum, b) => sum + b.length, 0));
  assert.equal(summary.files[0].bytes, Buffer.byteLength("ação"));
  assert.equal(summarizeInstructions({ instructions: ["~/AGENTS.md"] }, file => files[file]).bytes, files["home/AGENTS.md"].length);
});

test("static footprint audit fails closed on duplicate, unknown or missing references", () => {
  for (const value of ["~/.orquestrador/../secret", "/absolute/file", "~/custom.md", "~/.opencode/**"]) assert.equal(instructionSource(value), null);
  const read = () => Buffer.from("x");
  assert.throws(() => summarizeInstructions({ instructions: ["~/AGENTS.md", "~/AGENTS.md"] }, read), /duplicate/);
  assert.throws(() => summarizeInstructions({ instructions: ["~/custom.md"] }, read), /Unresolved/);
  assert.throws(() => summarizeInstructions({ instructions: ["~/AGENTS.md"] }, () => null), /Missing/);
  assert.throws(() => summarizeInstructions({}, read), /Missing/);
});
