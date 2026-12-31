"use strict";

const fs = require("node:fs");

// Git and Node can spell the same Windows directory with different casing.
// Resolve both sides first, then compare filesystem identity when spelling
// differs so case-sensitive Windows directories are not treated as aliases.
function sameRealPath(left, right) {
  try {
    const a = fs.realpathSync(left);
    const b = fs.realpathSync(right);
    if (a === b) return true;
    if (process.platform !== "win32") return false;
    const aStat = fs.statSync(a);
    const bStat = fs.statSync(b);
    return aStat.dev === bStat.dev && aStat.ino !== 0 && aStat.ino === bStat.ino;
  } catch {
    return false;
  }
}

module.exports = { sameRealPath };
