"use strict";

const fs = require("node:fs");

const RETRY_MS = 25;
const MAX_ATTEMPTS = 40;
const STALE_MS = 10_000;
// Windows reports a lock file that is being deleted as a permission error.
const BUSY = new Set(process.platform === "win32" ? ["EEXIST", "EPERM", "EACCES", "EBUSY"] : ["EEXIST"]);

const sizeOf = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.size ?? 0;

// Makes room in an append-only file: when `incoming` bytes no longer fit, it becomes the single previous file (".1").
// Only one process moves it. Another that saw the same full file would otherwise move the new, almost empty one over
// the history. Returns false when there is no room and the file could not be moved.
function rotateFull(file, incoming, maxBytes) {
  const fits = () => sizeOf(file) + incoming <= maxBytes;
  const lock = file + ".rotating";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (fits()) return true;
    let fd;
    try {
      fd = fs.openSync(lock, "wx", 0o600);
    } catch (error) {
      if (!BUSY.has(error.code)) return false;
      const held = fs.lstatSync(lock, { throwIfNoEntry: false });
      if (held && Date.now() - held.mtimeMs > STALE_MS) {
        try { fs.unlinkSync(lock); } catch { /* another process removed it */ }
      } else {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
      }
      continue;
    }
    try {
      if (!fits()) fs.renameSync(file, file + ".1");
      return true;
    } catch {
      return false;
    } finally {
      fs.closeSync(fd);
      try { fs.unlinkSync(lock); } catch { /* expires by age */ }
    }
  }
  return false;
}

module.exports = { rotateFull };
