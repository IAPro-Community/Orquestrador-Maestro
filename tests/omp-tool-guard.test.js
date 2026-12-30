"use strict";
const { describe, it: test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openUi } = require("./fixtures/omp-ui");
const { readAuditEntries, auditLedgerPath } = require("../runtime/governance/audit-ledger");

const O = { skip: process.platform === "win32", timeout: 60000 };

function toolCall(s, toolName, input) {
  return s.hooks.get("tool_call")({ type: "tool_call", toolName, toolCallId: "call-" + toolName, input }, s.ctx);
}

describe("OMP extension governed tool calls", { concurrency: 3 }, () => {
  test("blocks policy-denied tool calls only while Maestro state is active and records bounded audit", O, async t => {
    const s = await openUi(t);
    // State not loaded yet: fail open, plain OMP behaviour.
    assert.equal(toolCall(s, "bash", { command: "git push origin main" }), undefined);

    await s.hooks.get("session_start")({}, s.ctx);

    const blocked = toolCall(s, "bash", { command: "git push origin main" });
    assert.equal(blocked.block, true);
    assert.match(blocked.reason, /deny:git-push/);
    assert.doesNotMatch(blocked.reason, /git push origin main/);

    assert.equal(toolCall(s, "bash", { command: "git status --short" }), undefined);
    assert.equal(toolCall(s, "write", { path: "src/ok.js", content: "x" }), undefined);
    assert.equal(toolCall(s, "edit", { path: "form.js", old_string: "true", new_string: "false" }), undefined);

    const traversal = toolCall(s, "write", { path: "../escape.js", content: "x" });
    assert.equal(traversal.block, true);
    assert.match(traversal.reason, /deny:path-traversal/);
    assert.doesNotMatch(traversal.reason, /escape\.js/);

    const outside = toolCall(s, "write", { path: "/etc/passwd", content: "x" });
    assert.equal(outside.block, true);
    assert.match(outside.reason, /deny:path-outside-workspace/);

    assert.equal(toolCall(s, "read", { path: "/etc/passwd" }), undefined);

    const entries = readAuditEntries(s.f.root);
    assert.ok(entries.length >= 6, "blocked and allowed decisions are recorded");
    assert.ok(entries.some(entry => entry.tool === "bash" && entry.allow === false && entry.rule === "deny:git-push"));
    assert.ok(entries.some(entry => entry.tool === "write" && entry.allow === false && entry.rule === "deny:path-traversal"));
    assert.ok(entries.some(entry => entry.tool === "bash" && entry.allow === true));
    const raw = fs.readFileSync(auditLedgerPath(s.f.root), "utf8");
    assert.doesNotMatch(raw, /git push origin main/);
    assert.doesNotMatch(raw, /escape\.js/);
    assert.doesNotMatch(raw, /\/etc\/passwd/);
    assert.doesNotMatch(raw, new RegExp(s.f.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

    // An unwritable workspace must not break the hook or the block decision.
    s.ctx.cwd = path.join(s.f.tmp, "missing-workspace");
    const stillBlocked = toolCall(s, "bash", { command: "git push origin main" });
    assert.equal(stillBlocked.block, true);
    assert.match(stillBlocked.reason, /deny:git-push/);
    s.ctx.cwd = s.f.root;
  });

  test("plain native OMP leaves tool calls untouched and writes no audit ledger", O, async t => {
    const s = await openUi(t, { mode: "native" });
    await s.hooks.get("session_start")({}, s.ctx);
    assert.equal(toolCall(s, "bash", { command: "git push origin main" }), undefined);
    assert.equal(toolCall(s, "write", { path: "../escape.js", content: "x" }), undefined);
    assert.equal(s.exists(".orquestrador/audit/tool-call.jsonl"), false);
  });

  test("existing input handling is preserved alongside the tool_call hook", O, async t => {
    const s = await openUi(t);
    await s.hooks.get("session_start")({}, s.ctx);
    assert.deepEqual(s.hooks.get("input")({ text: "corrigir cadastro", source: "interactive" }, s.ctx), { text: "/maestro corrigir cadastro" });
    assert.equal(s.hooks.get("input")({ text: "/model", source: "interactive" }, s.ctx), undefined);
    assert.equal(toolCall(s, "bash", { command: "git status" }), undefined);
    assert.equal(s.hooks.get("input")({ text: "corrigir cadastro", source: "interactive" }, s.ctx).text, "/maestro corrigir cadastro");
  });
});
