"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "maestro-issues-"));
const hasPwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"]).status === 0;

// Extracts one top-level PowerShell function so it can be exercised alone.
function psFunction(file, name) {
  const source = fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
  const start = source.indexOf(`function ${name} {`);
  assert.ok(start >= 0, `${name} not found`);
  return source.slice(start, source.indexOf("\n}\n", start) + 3);
}

test("#121 managed terminal applies the deny policy before spawning", async () => {
  const { TerminalManager } = require("../runtime/terminals/terminal-manager");
  const saved = [];
  const manager = new TerminalManager({ store: { saveTerminal: async (r) => saved.push(r) } });
  await assert.rejects(
    manager.start({ projectId: "p", cwd: root, command: "git", args: ["push", "origin", "main"] }),
    { code: "POLICY_DENIED", rule: "deny:git-push" });
  assert.deepStrictEqual(saved, []);
});
