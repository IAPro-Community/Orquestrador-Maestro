"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("placeholder replacement works with native BSD/GNU sed and special characters (#94)", { skip: process.platform === "win32" }, () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "scripts", "install.sh"), "utf8");
  const start = source.indexOf("escape_sed_replacement() {");
  const end = source.indexOf("\n# These paths", start);
  assert.ok(start >= 0 && end > start);
  const helper = source.slice(start, end);
  for (const value of ["simple", "Espaço & barra|contrária\\", "first\nsecond\n", "{{USER_HOME}}", ""]) {
    const run = spawnSync("bash", ["-c", helper + '\nescape_sed_replacement "$1" replacement\nprintf "%s\\n" TOKEN | sed -e "s|TOKEN|$replacement|g"', "_", value], { encoding: "utf8", timeout: 5000 });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, value + "\n");
  }
});
