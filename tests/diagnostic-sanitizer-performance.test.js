"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { sanitizeDiagnostic, CONNECTION_CREDENTIALS, SECRET_FLAG, redactDiagnosticEmails } = require("../runtime/telemetry/diagnostic-sanitizer");

// Each case: the original expression, its replacement, the current redaction and pieces that build likely matches.
const CASES = {
  "connection credentials": [/([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+@)/giu, "$1[R]@",
    text => text.replace(CONNECTION_CREDENTIALS, "[R]@"),
    ["pg", "A", "1", "+", ".", "-", ":", "/", "://", "://", "@", "@", "u:p", " ", "\n", "\u212a", "é", "_"]],
  "secret flags": [/(--?[a-z0-9-]*(?:token|secret|passwd|password|api[_-]?key|auth[_-]?token|access[_-]?token|client[_-]?secret)\s*[=\s]\s*["']?)[^"'\s;,}]+/giu, "$1[R]",
    text => text.replace(SECRET_FLAG, "$1[R]"),
    ["-", "--", "-", "token", "TOKEN", "--token", "to\u212aen", "secret", "api_key", "api-key", "client-secret", "x", "_", "=", "=", " ", " ", "\n", "'", "\"", ";", ",", "}", "9"]],
  emails: [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[R]",
    text => redactDiagnosticEmails(text, "[R]"),
    ["a", "bc", "9", "_", ".", ".", "-", "%", "+", "@", "@", "|", " ", "é", "x@y.com", ".org", "\n"]]
};

for (const [name, [original, replacement, redact, pieces]] of Object.entries(CASES)) {
  test(name + " are redacted exactly as by the original expression", () => {
    let seed = 11, redacted = 0;
    const next = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % max; };
    for (let round = 0; round < 80000; round += 1) {
      const text = Array.from({ length: 1 + next(14) }, () => pieces[next(pieces.length)]).join("");
      const expected = text.replace(original, replacement);
      if (expected !== text) redacted += 1;
      assert.equal(redact(text), expected, JSON.stringify(text));
    }
    assert.ok(redacted > 500, "the sample must contain matches: " + redacted);
  });
}

test("diagnostics keep hiding connection credentials, flags and addresses", () => {
  assert.equal(sanitizeDiagnostic("falha em postgres://ana:x1@db.local/app"), "falha em postgres://[credentials-redacted]@db.local/app");
  assert.equal(sanitizeDiagnostic("run --api-key 'k1' --token=k2 --color auto"), "run --api-key '[redacted]' --token=[redacted] --color auto");
  assert.equal(sanitizeDiagnostic("aviso para ana@exemplo.com"), "aviso para [email redacted]");
});

test("512 KB of repetitive output does not stall the diagnostics", () => {
  for (const unit of ["-", "a-", "a.", "eyJ", "--token", "-tokentoken", "password", "--token" + " ".repeat(20000), "a://", "a@", "://"]) {
    const startedAt = Date.now();
    sanitizeDiagnostic(unit.repeat(Math.floor(524288 / unit.length)));
    assert.ok(Date.now() - startedAt < 5000, JSON.stringify(unit.slice(0, 20)) + " took " + (Date.now() - startedAt) + " ms");
  }
});
