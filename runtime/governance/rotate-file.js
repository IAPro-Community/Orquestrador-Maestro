"use strict";

const fs = require("node:fs");

const RETRY_MS = 25;
const MAX_ATTEMPTS = 40;
const STALE_MS = 10_000;
// Windows reports a lock file that is being deleted as a permission error.
const BUSY = new Set(process.platform === "win32" ? ["EEXIST", "EPERM", "EACCES", "EBUSY"] : ["EEXIST"]);

const sizeOf = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.size ?? 0;

// True while the lock on disk is the one this process created. An open file keeps its number, so it cannot be reused.
function owns(lock, fd) {
  const held = fs.lstatSync(lock, { throwIfNoEntry: false, bigint: true });
  const own = fs.fstatSync(fd, { bigint: true });
  return Boolean(held) && held.ino === own.ino && held.dev === own.dev;
}

const abandoned = (lock) => {
  try {
    return Date.now() - fs.lstatSync(lock).mtimeMs > STALE_MS;
  } catch { return false; } // already gone, or being deleted on Windows
};

// Several processes can see the same abandoned lock, and one may act after another has already replaced it. Only the
// process holding the claim removes it, after looking at its age again, so a lock in use is never touched.
// Returns whether it was removed.
function removeAbandoned(lock) {
  const claim = lock + ".claim";
  let fd;
  try {
    fd = fs.openSync(claim, "wx", 0o600);
  } catch {
    // Left by a process that died right here.
    if (abandoned(claim)) try { fs.unlinkSync(claim); } catch { /* another process removed it */ }
    return false;
  }
  try {
    if (!abandoned(lock)) return false;
    fs.unlinkSync(lock);
    return true;
  } catch {
    return false;
  } finally {
    fs.closeSync(fd);
    try { fs.unlinkSync(claim); } catch { /* expires by age */ }
  }
}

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
      if (!abandoned(lock) || !removeAbandoned(lock)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
      continue;
    }
    try {
      if (fits()) return true;
      if (owns(lock, fd)) {
        fs.renameSync(file, file + ".1");
        return true;
      }
    } catch {
      return false;
    } finally {
      try { if (owns(lock, fd)) fs.unlinkSync(lock); } catch { /* expires by age */ }
      fs.closeSync(fd);
    }
  }
  return false;
}

module.exports = { rotateFull };
