"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const conversation = require("../runtime/interaction/conversation");

test("conversation history ignores oversized state and records a bounded replacement", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-conversation-bounds-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runtime = path.join(root, ".orquestrador", "runtime");
  fs.mkdirSync(runtime, { recursive: true });
  fs.writeFileSync(path.join(runtime, "conversation.json"), JSON.stringify({ turns: [{ at: Date.now(), task: "x".repeat(3 * 1024 * 1024), files: [], outcome: "pending" }] }));
  const history = conversation.forConversation();
  assert.equal(history.recall(root), "");
  history.remember(root, { task: "pedido novo", files: [], outcome: "pending" });
  assert.match(history.recall(root), /pedido novo/u);
  assert.ok(fs.statSync(path.join(runtime, "conversation.json")).size < 1024 * 1024);
});

test("conversation history tolerates malformed turns without throwing", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-conversation-shape-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runtime = path.join(root, ".orquestrador", "runtime");
  fs.mkdirSync(runtime, { recursive: true });
  fs.writeFileSync(path.join(runtime, "conversation.json"), JSON.stringify({ turns: { bad: true } }));
  const history = conversation.forConversation();
  assert.equal(history.recall(root), "");
  assert.doesNotThrow(() => history.setLastOutcome(root, "applied"));
  history.remember(root, { task: "pedido", files: [123, "a.txt"], outcome: "pending" });
  assert.match(history.recall(root), /a\.txt/u);
});
