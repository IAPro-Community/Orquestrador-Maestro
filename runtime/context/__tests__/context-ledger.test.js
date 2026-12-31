"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createContextLedger } = require("../context-ledger");

test("context ledger deduplicates by content digest and preserves provenance", () => {
  const ledger = createContextLedger({ projectId: "p1", taskId: "t1" });
  const first = ledger.record({ key: "context.brief", content: "same content", source: "context-brief" });
  const second = ledger.record({ key: "devstate.HANDOFF", content: "same content", source: "DEV/HANDOFF.md" });
  const third = ledger.record({ key: "project.framework", content: "nextjs", source: "package.json" });
  assert.equal(first.added, true);
  assert.equal(second.duplicate, true);
  assert.equal(third.added, true);
  assert.equal(ledger.snapshot().entries.length, 2);
  assert.ok(ledger.totalBytes() > 0);
});


test("context ledger records cyclic or undefined content without throwing", () => {
  const ledger = createContextLedger();
  const cyclic = {}; cyclic.self = cyclic;
  assert.equal(ledger.record({ key: "cycle", content: cyclic }).added, true);
  assert.equal(ledger.record({ key: "empty", content: undefined }).added, true);
  assert.equal(ledger.snapshot().entries.length, 2);
});

test("context ledger enforces explicit entry and byte limits without false duplicate evidence", () => {
  const ledger = createContextLedger({ maxEntries: 2, maxBytes: 20 });
  assert.equal(ledger.record({ key: "a", content: "1234567890" }).added, true);
  assert.equal(ledger.record({ key: "b", content: "1234567890" }).duplicate, true);
  assert.equal(ledger.record({ key: "c", content: "abcdefghij" }).added, true);
  const overEntry = ledger.record({ key: "d", content: "zzz" });
  assert.equal(overEntry.added, false);
  assert.equal(overEntry.reason, "entry-limit");
  assert.equal(ledger.snapshot().entries.length, 2);
  assert.equal(ledger.totalBytes(), 20);
  assert.equal(ledger.record({ key: "a", content: "1234567890" }).duplicate, true);
  assert.equal(ledger.bounded().droppedEntries, 1);
  const tiny = createContextLedger({ maxEntries: 10, maxBytes: 5 });
  const overByte = tiny.record({ key: "x", content: "123456" });
  assert.equal(overByte.added, false);
  assert.equal(overByte.reason, "byte-limit");
  assert.equal(tiny.snapshot().entries.length, 0);
  assert.throws(() => createContextLedger({ maxEntries: 0 }), /maxEntries/u);
  assert.throws(() => createContextLedger({ maxBytes: 0 }), /maxBytes/u);
});

test("context ledger bounds key, kind and source metadata", () => {
  const ledger = createContextLedger();
  ledger.record({ key: "k".repeat(400), kind: "K".repeat(100), source: "s".repeat(900), content: "value" });
  const [entry] = ledger.snapshot().entries;
  assert.equal(entry.key.length, 256);
  assert.equal(entry.kind.length, 64);
  assert.equal(entry.source.length, 512);
});
