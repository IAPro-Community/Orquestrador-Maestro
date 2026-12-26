#!/usr/bin/env node
"use strict";
// Rewrites the troubleshooting table in docs/maestro-cli/5-problemas.md from the same hints the TUI shows.
//   node scripts/render-maestro-hints.js [--check]
const fs = require("node:fs");
const path = require("node:path");
const { HINTS } = require("../cli/extensions/omp/hints.cjs");

const file = path.resolve(__dirname, "../docs/maestro-cli/5-problemas.md");
const cell = text => text.replaceAll("{provider}", "&lt;harness&gt;").replaceAll("|", "\\|");
const table = ["| Código | O que aconteceu | O que fazer |", "| --- | --- | --- |",
  ...Object.entries(HINTS).map(([code, [what, action]]) => "| `" + code + "` | " + cell(what) + " | " + cell(action) + " |")].join("\n");

function render(text) {
  return text.replace(/<!-- hints:start -->[\s\S]*?<!-- hints:end -->/, "<!-- hints:start -->\n" + table + "\n<!-- hints:end -->");
}
if (require.main === module) {
  const current = fs.readFileSync(file, "utf8");
  const next = render(current);
  if (process.argv.includes("--check")) process.exit(next === current ? 0 : 1);
  fs.writeFileSync(file, next);
}
module.exports = { render, file };
