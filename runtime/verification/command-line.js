"use strict";
// Parse a shell command string into argv, respecting single/double quotes.
// Used to avoid shell:true (which allows injection via metacharacters).
function parseShellCommand(command) {
  const tokens = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else current += ch;
    } else if (inDouble) {
      if (ch === '"') inDouble = false;
      else if (ch === "\\" && i + 1 < command.length && command[i + 1] === '"') { current += '"'; i += 1; }
      else current += ch;
    } else if (ch === "'") { inSingle = true; hasToken = true; }
    else if (ch === '"') { inDouble = true; hasToken = true; }
    else if (/\s/.test(ch)) {
      if (hasToken || current) { tokens.push(current); current = ""; hasToken = false; }
    } else current += ch;
  }
  if (hasToken || current) tokens.push(current);
  return tokens;
}

module.exports = { parseShellCommand };
