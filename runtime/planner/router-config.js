"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const reported = new Set();

// Reads one routing file. A missing file is normal; one that exists and cannot be used is reported once on stderr,
// because routing goes on without the skills it configures.
function readRouterConfig(root, filename) {
  const file = path.join(root, filename);
  try {
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) return null;
    if (info.isFile() && info.size <= MAX_CONFIG_BYTES) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
  } catch { /* reported below */ }
  if (!reported.has(file)) {
    reported.add(file);
    process.stderr.write(`Aviso: ${filename} não pôde ser lido e foi ignorado. O roteamento segue sem as skills configuradas nele. ` +
      "Ele precisa ser um arquivo JSON válido, de até 2 MiB, e não um link.\n");
  }
  return null;
}

module.exports = { readRouterConfig };
