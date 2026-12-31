"use strict";
// User-controlled metadata must never redirect a write outside this checkout.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function sessionFile(projectPath, name) {
  let file = fs.realpathSync(projectPath);
  for (const part of [".orquestrador", "runtime", name]) {
    file = path.join(file, part);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (part === name ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())) {
      throw Object.assign(new Error("O estado local da sessão usa um caminho inseguro."), { code: "SESSION_STATE_UNSAFE" });
    }
  }
  return file;
}

// Write once, then publish with an atomic rename. A crash keeps the old record readable.
function stageRecord(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const next = file + "." + randomUUID() + ".tmp";
  fs.writeFileSync(next, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  return next;
}

module.exports = { sessionFile, stageRecord };
