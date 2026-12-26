"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { redactEmails, redactJwt } = require("../orquestrador/lib/linear-redaction");
const { buildBrief } = require("../orquestrador/bin/context-brief");
const { Memory } = require("../orquestrador/bin/memory");

// Compares with the original expression on generated text; the sample must contain enough matches to mean something.
function sameAs(original, redact, pieces) {
  let seed = 7, redacted = 0;
  const next = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % max; };
  for (let round = 0; round < 60000; round += 1) {
    const text = Array.from({ length: 1 + next(16) }, () => pieces[next(pieces.length)]).join("");
    const expected = text.replace(original, "[R]");
    if (expected !== text) redacted += 1;
    assert.equal(redact(text, "[R]"), expected, JSON.stringify(text));
  }
  assert.ok(redacted > 500, "the sample must contain matches: " + redacted);
}

test("redactJwt gives the same result as the original expression", () => {
  sameAs(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, redactJwt,
    ["eyJ", "eyJa", "eyJa.", "eyJb.", "eyJc.d", ".", ".", "a", "-", "_", " ", ";", "ey", "J"]);
});

test("redactEmails gives the same result as the original expression", () => {
  sameAs(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, redactEmails,
    ["a", "bc", "Z", "9", "_", ".", ".", "-", "%", "+", "@", "@", "|", " ", "é", "x@y.com", ".org", "\n"]);
});

test("memory and the context brief redact tokens and addresses and do not stall on repetitive text", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-redact-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const token = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxIn0", "c2lnbmF0dXJl"].join(".");
  const redact = text => Memory.prototype.redactContent.call({}, text);
  const brief = text => JSON.stringify(buildBrief({ projectPath: dir, task: text, maxChars: 16000 }));
  assert.equal(redact("v " + token + " fim"), "v [JWT_REDACTED] fim");
  assert.ok(!brief("corrigir " + token + " agora").includes("eyJ"));
  assert.equal(redact("para ana.b@exemplo.com.br."), "para [EMAIL_REDACTED].");
  assert.match(brief("avisar ana.b@exemplo.com.br hoje"), /avisar \[email redigido\] hoje/);
  for (const unit of ["eyJ", "a-", "a."]) {
    const hostile = unit.repeat(240000 / unit.length);
    for (const [name, run] of [["memory", redact], ["brief", brief]]) {
      const startedAt = Date.now();
      run(hostile);
      assert.ok(Date.now() - startedAt < 5000, name + " took " + (Date.now() - startedAt) + " ms with " + unit);
    }
  }
});
