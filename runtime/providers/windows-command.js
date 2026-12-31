"use strict";
// npm installs a CLI on Windows as `<name>.cmd`, which cannot be started without a shell, and a shell would reinterpret
// the prompt. The shim only names the program to run: read that name and start it directly.
const fs = require("node:fs");
const path = require("node:path").win32;

// The last line npm writes:  "%_prog%" [flags] "%dp0%\node_modules\...\cli.js" %*   or   "%dp0%\...\cli.exe" %*
function parseShim(text) {
  const line = String(text).split(/\r?\n/).find(item => /"%dp0%\\[^"%]+"\s+%\*\s*$/.test(item));
  if (!line) return null;
  const script = /"%dp0%\\([^"%]+)"\s+%\*\s*$/.exec(line)[1];
  const viaProgram = /"%_prog%"\s+(.*?)\s*"%dp0%\\/.exec(line);
  if (!viaProgram) return /\.exe$/i.test(script) ? { script } : null;
  const flags = viaProgram[1].split(/\s+/).filter(Boolean);
  if (flags.some(flag => !/^--?[A-Za-z0-9][A-Za-z0-9=._-]*$/.test(flag))) return null;
  const programs = [...String(text).matchAll(/SET\s+"_prog=([^"%\\]+)"/gi)].map(match => match[1]);
  return programs.length === 1 ? { program: programs[0], flags, script } : null;
}

// Returns { command, prefix }: what to start and the arguments that come before the caller's own. Anything that is not
// a recognised npm shim is returned untouched, so it fails exactly as before.
function resolveCommand(executable, { platform = process.platform, env = process.env,
  isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
  read = file => fs.readFileSync(file, "utf8") } = {}, depth = 0) {
  const untouched = { command: executable, prefix: [] };
  if (platform !== "win32" || typeof executable !== "string" || /\.(?:exe|com)$/i.test(executable) || depth > 1) return untouched;
  const search = env.PATH ?? env[Object.keys(env).find(key => key.toUpperCase() === "PATH")] ?? "";
  const places = /[\\/]/.test(executable) ? [path.resolve(executable)]
    : search.split(";").map(dir => dir.trim().replace(/^"|"$/g, "")).filter(Boolean).map(dir => path.join(dir, executable));
  for (const place of places) {
    const named = /\.cmd$/i.test(place);
    if (!named && isFile(place + ".exe")) return { command: place + ".exe", prefix: [] };
    const shim = named ? place : place + ".cmd";
    if (!isFile(shim)) continue;
    let parsed;
    try { parsed = parseShim(read(shim)); } catch { parsed = null; }
    if (!parsed) return untouched;
    const script = path.join(path.dirname(shim), parsed.script);
    if (!parsed.program) return { command: script, prefix: [] };
    if (/^node(?:\.exe)?$/i.test(parsed.program)) return { command: process.execPath, prefix: [...parsed.flags, script] };
    const program = resolveCommand(parsed.program, { platform, env, isFile, read }, depth + 1);
    return { command: program.command, prefix: [...program.prefix, ...parsed.flags, script] };
  }
  return untouched;
}

module.exports = { resolveCommand, parseShim };
