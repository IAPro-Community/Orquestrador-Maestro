"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { createBridge } = require("../index");

test("workspace turn capability prepares only the scoped project and never dispatches", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-workspace-turn-"));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-workspace-other-"));
  try {
    const bridge = createBridge({ projectRoot: root });
    const init = await bridge.handle({ jsonrpc:"2.0", id:1, method:"initialize", params:{protocolVersion:1} });
    assert.equal(init.result.capabilities.workspaceTurnPrepare, true);
    const params = { schemaVersion:1, turnId:"turn-1", sessionId:"chat-1", provider:"codex", cwd:root, prompt:"git status" };
    const send = (params) => bridge.handle({ jsonrpc:"2.0", id:2, method:"workspace.turn.prepare", params });
    const denied = await send({...params, cwd:other});
    assert.equal(denied.error.code, -32602);
    const response = await send(params);
    assert.equal(response.error, undefined);
    assert.equal(response.result.turnId, "turn-1");
    assert.equal(response.result.dispatchAllowed, false);
    assert.equal(response.result.continuationOwner, "native-provider");
    assert.equal(response.result.complexity, "MICRO");
    assert.equal("cwd" in response.result, false);
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
    fs.rmSync(other,{recursive:true,force:true});
  }
});
