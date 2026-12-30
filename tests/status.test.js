"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { statusFromFiles } = require("../runtime/status");

test("workflow status ignores symlinked or malformed state files instead of following them", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-status-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-status-outside-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });
  const stateRoot = path.join(root, ".local", "orquestrador", "workflow-state");
  fs.mkdirSync(stateRoot, { recursive: true });
  fs.writeFileSync(path.join(outside, "outside.json"), "{not-json");
  fs.symlinkSync(path.join(outside, "outside.json"), path.join(stateRoot, "outside.json"));
  fs.mkdirSync(path.join(stateRoot, "directory.json"));
  assert.equal(statusFromFiles({ projectRoot: root }), null);
});
