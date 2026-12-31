"use strict";
// The chat client works on a temporary view of the home folder. Providers may replace the refresh token on each use, so
// tokens renewed there must return to the host: losing them would log the user out. Nothing else returns. Code running
// in the chat could write to the same file, so a key, an account or a new entry found in it is never copied.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { createNexusAccounts } = require("../accounts/nexus");

const TOKEN = /^(?:(?:id|access|refresh)_?token(?:_?expires_?at)?|access|refresh|expires(?:_?at)?|last_refresh)$/i;
const IDENTITY = /^(?:account_?(?:id|uuid)|organization_?(?:id|uuid)|login_owner_id)$/i;
const SECRET = /^(?:(?:id|access|refresh)_?token|access|refresh)$/i;
const REFRESH = /^refresh(?:_?token)?$/i;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// The credential file of this client, or null when there is none (keyring, API key, not logged in).
async function findLogin(provider, account, { env = process.env, nexus } = {}) {
  const vars = account ? await (nexus || createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: account.bin } })).isolation(account) : env;
  const home = vars.HOME || (account ? null : os.homedir());
  const under = (base, ...rest) => base ? path.join(base, ...rest) : null;
  const file = {
    claude: under(vars.CLAUDE_CONFIG_DIR || under(home, ".claude"), ".credentials.json"),
    codex: under(vars.CODEX_HOME || under(home, ".codex"), "auth.json"),
    opencode: under(vars.XDG_DATA_HOME || under(home, ".local", "share"), "opencode", "auth.json")
  }[provider];
  try { return file && fs.statSync(file).isFile() ? fs.realpathSync(file) : null; } catch { return null; }
}

const place = loc => path.join(loc.dir, "login");

// bwrap arguments that keep the client's changes to the credential folder until collectLogin reads them.
function mountLogin(loc, file) {
  const root = place(loc);
  fs.rmSync(root, { recursive: true, force: true });
  for (const name of ["upper", "work"]) fs.mkdirSync(path.join(root, name), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(root, "state.json"), JSON.stringify({ file, digest: digest(fs.readFileSync(file)) }), { mode: 0o600 });
  const dir = path.dirname(file);
  return ["--overlay-src", dir, "--overlay", path.join(root, "upper"), path.join(root, "work"), dir];
}

// Same account for sure: every account identifier is there and equal, or the refresh token itself did not change.
// Some clients (older Claude Code logins, for example) store no identifier, so new tokens alone prove nothing.
function sameAccount(before, after) {
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => IDENTITY.test(key));
  if (ids.length && ids.every(key => before[key] && before[key] === after[key])) return true;
  return !ids.length && Object.keys(before).some(key => REFRESH.test(key) && before[key] && before[key] === after[key]);
}

// The host's own content with only its token values renewed. null when the chat signed in to another account;
// doubt.unproven is set when nothing shows whose tokens they are.
function renew(before, after, doubt) {
  const result = { ...before };
  let secret = false;
  for (const [key, value] of Object.entries(before)) {
    const next = Object.hasOwn(after, key) ? after[key] : undefined;
    if (record(value) && record(next)) {
      result[key] = renew(value, next, doubt);
      if (!result[key]) return null;
    } else if (IDENTITY.test(key) && next !== undefined && next !== value) return null;
    else if (TOKEN.test(key) && next && typeof next === typeof value && ["string", "number"].includes(typeof next)) {
      result[key] = next;
      if (SECRET.test(key) && next !== value) secret = true;
    }
  }
  if (secret && !sameAccount(before, after)) doubt.unproven = true;
  return result;
}

const dropLogin = loc => fs.rmSync(place(loc), { recursive: true, force: true });

// "saved", "unchanged", "refused" or "unproven". Also recovers the tokens of a chat whose Maestro process was killed.
// "unproven" changes nothing and keeps the tokens: call again with accept once the user confirms the account, or dropLogin.
function collectLogin(loc, { accept = false } = {}) {
  const root = place(loc);
  if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return "unchanged";
  let temporary, keep = false;
  try {
    const state = JSON.parse(fs.readFileSync(path.join(root, "state.json"), "utf8"));
    const changed = path.join(root, "upper", path.basename(state.file));
    const stat = fs.lstatSync(changed, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) return "unchanged";
    const current = fs.readFileSync(state.file);
    // Another client on the host renewed the same login meanwhile: its tokens are the newer ones there.
    if (digest(current) !== state.digest) return "unchanged";
    const before = JSON.parse(current.toString("utf8")), after = JSON.parse(fs.readFileSync(changed, "utf8"));
    if (!record(before) || !record(after)) return "refused";
    const doubt = {};
    const next = renew(before, after, doubt);
    if (!next) return "refused";
    if (JSON.stringify(next) === JSON.stringify(before)) return "unchanged";
    if (doubt.unproven && !accept) { keep = true; return "unproven"; }
    temporary = state.file + "." + randomUUID() + ".tmp";
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", { flag: "wx", mode: fs.statSync(state.file).mode & 0o777 });
    fs.renameSync(temporary, state.file);
    return "saved";
  } catch { return "refused"; } finally {
    if (temporary) fs.rmSync(temporary, { force: true });
    if (!keep) dropLogin(loc);
  }
}

module.exports = { findLogin, mountLogin, collectLogin, dropLogin };
