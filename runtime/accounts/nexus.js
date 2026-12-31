"use strict";
// Account delegation to Nexus. Maestro never reads, copies or refreshes credentials: Nexus owns
// profile isolation (HOME/XDG, private keyring) and account selection; Maestro only names a profile.
const { execFile } = require("node:child_process");

const PROVIDERS = new Set(["claude", "codex", "agy", "opencode", "cursor"]);
const PROFILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function accountError(code, message) {
  return Object.assign(new Error(message || code), { code });
}

// "claude:work" → explicit profile; "claude:balance" → Nexus picks, Maestro pins and records the pick.
function parseAccountRef(ref) {
  const match = typeof ref === "string" ? /^([a-z]+):(.+)$/.exec(ref.trim()) : null;
  if (!match || !PROVIDERS.has(match[1]) || !PROFILE.test(match[2])) {
    throw accountError("ACCOUNT_REF_INVALID", "Conta deve ser <provider>:<perfil> (ex.: claude:trabalho ou claude:balance).");
  }
  return Object.freeze({ provider: match[1], profile: match[2], balanced: match[2] === "balance" });
}

function defaultRun(bin, args, { timeoutMs = 30000, signal } = {}) {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: false, signal },
      (error, stdout) => resolve({ ok: !error, code: error?.code, stdout: String(stdout || "") }));
  });
}

// Only non-identifying fields survive: no e-mail, account id or quota windows.
function sanitizeAccounts(raw) {
  if (!Array.isArray(raw)) throw accountError("NEXUS_OUTPUT_INVALID", "Saída de contas do Nexus não reconhecida.");
  return raw.filter(entry => entry && PROVIDERS.has(entry.provider_id) && PROFILE.test(String(entry.profile_id || "")))
    .map(entry => Object.freeze({
      provider: entry.provider_id,
      profile: entry.profile_id,
      authenticated: entry.authenticated === true,
      eligible: entry.eligibility?.eligible === true,
      reason: typeof entry.eligibility?.reason === "string" && /^[A-Z_]{1,40}$/.test(entry.eligibility.reason) ? entry.eligibility.reason : null
    }));
}

function createNexusAccounts({ env = process.env, run = defaultRun } = {}) {
  const bin = env.MAESTRO_NEXUS_BIN || "nexus";
  const json = async (args, options) => {
    const result = await run(bin, args, options);
    if (!result.ok) throw accountError(result.code === "ENOENT" ? "NEXUS_NOT_INSTALLED" : "NEXUS_COMMAND_FAILED",
      result.code === "ENOENT" ? "Nexus não encontrado no PATH." : "Nexus falhou ao responder.");
    try { return JSON.parse(result.stdout); } catch { throw accountError("NEXUS_OUTPUT_INVALID", "Saída do Nexus não é JSON."); }
  };

  async function detect() {
    const result = await run(bin, ["version"], { timeoutMs: 10000 });
    const version = result.ok ? (/\bNexus\s+(\S+)/.exec(result.stdout)?.[1] || "unknown") : null;
    return Object.freeze({ installed: result.ok, version });
  }

  async function list({ signal } = {}) {
    return sanitizeAccounts(await json(["accounts", "list", "--json"], { signal }));
  }

  // Resolves to an explicit profile before launch, so the run never depends on a selection made later.
  async function resolve(ref, { expectedProvider, signal } = {}) {
    const parsed = parseAccountRef(ref);
    if (expectedProvider && parsed.provider !== expectedProvider) {
      throw accountError("ACCOUNT_PROVIDER_MISMATCH", `Conta ${parsed.provider} não serve ao harness ${expectedProvider}.`);
    }
    let profile = parsed.profile;
    if (parsed.balanced) {
      const explained = await json(["explain", parsed.provider, "--json"], { signal });
      profile = explained?.selected_profile?.name;
      if (explained?.selected_profile?.provider !== parsed.provider || !PROFILE.test(String(profile || "")) || profile === "balance") {
        throw accountError("ACCOUNT_UNAVAILABLE", `Nexus não selecionou conta elegível para ${parsed.provider}.`);
      }
    }
    const entry = (await list({ signal })).find(item => item.provider === parsed.provider && item.profile === profile);
    if (!entry) throw accountError("ACCOUNT_NOT_FOUND", `Perfil ${parsed.provider}:${profile} não existe no Nexus.`);
    if (!entry.authenticated) throw accountError("ACCOUNT_AUTH_REQUIRED", `Perfil ${parsed.provider}:${profile} sem login; use \`nexus accounts login ${parsed.provider} ${profile}\`.`);
    // Nexus reports UNKNOWN_QUOTA for moments between refreshes. Not knowing is not exhaustion: the account the user
    // named is used, and a real quota error from the harness still stops the run and offers the other accounts.
    if (!entry.eligible && entry.reason !== "UNKNOWN_QUOTA") throw accountError(entry.reason === "EXHAUSTED" ? "ACCOUNT_EXHAUSTED" : "ACCOUNT_UNAVAILABLE",
      `Perfil ${parsed.provider}:${profile} indisponível (${entry.reason || "sem capacidade"}); Maestro não troca de conta sozinho.`);
    return Object.freeze({ via: "nexus", bin, provider: parsed.provider, profile, requested: ref, balanced: parsed.balanced });
  }

  // Public Nexus interface (`nexus inspect`): only the Codex home of the profile is kept; account ids/paths of
  // anything else in the answer are discarded.
  async function codexHome(account) {
    const info = await json(["inspect", "codex", account.profile]);
    const home = info?.isolation_vars?.CODEX_HOME;
    if (typeof home !== "string" || !require("node:path").isAbsolute(home) || home.includes("\0")) throw accountError("NEXUS_OUTPUT_INVALID", "Nexus não informou o diretório de sessões do perfil.");
    return home;
  }

  // Same public interface: only the folders that say where a client keeps its own files, nothing else of the answer.
  async function isolation(account) {
    const vars = (await json(["inspect", account.provider, account.profile]))?.isolation_vars || {};
    return Object.fromEntries(["HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"].map(key => [key, vars[key]])
      .filter(([, value]) => typeof value === "string" && require("node:path").isAbsolute(value) && !value.includes("\0")));
  }

  return Object.freeze({ bin, detect, list, resolve, codexHome, isolation });
}

// Native args go after "--". Nexus may still translate canonical aliases, so adapters must use long native flags.
function wrapWithAccount({ executable, args, providerId, account }) {
  if (!account) return { executable, args };
  if (account.via !== "nexus" || typeof account.bin !== "string" || !PROVIDERS.has(account.provider) ||
      !PROFILE.test(String(account.profile)) || account.profile === "balance") {
    throw accountError("ACCOUNT_UNRESOLVED", "Conta precisa ser resolvida antes da execução.");
  }
  if (providerId && account.provider !== providerId) {
    throw accountError("ACCOUNT_PROVIDER_MISMATCH", `Conta ${account.provider} não serve ao harness ${providerId}.`);
  }
  return { executable: account.bin, args: [`${account.provider}:${account.profile}`, "--", ...args] };
}

// Nexus prints its own banner (including the account e-mail and quota) on stderr before the harness starts.
// Maestro persists provider output in the RunStore, so those lines are removed line-wise at the source.
const NEXUS_BANNER = /^\s*⚡\s*\[nexus\]/;
function createBannerFilter() {
  let pending = "";
  const clean = lines => lines.filter(line => !NEXUS_BANNER.test(line));
  return {
    push(text) {
      const parts = (pending + text).split("\n");
      pending = parts.pop();
      return clean(parts).map(line => line + "\n").join("");
    },
    // An unterminated tail is held until it is complete: a banner is never emitted half-filtered.
    flush() {
      const tail = pending; pending = "";
      return NEXUS_BANNER.test(tail) ? "" : tail;
    }
  };
}

// Used by adapters that only hold a resolved account (bin + profile), not the accounts service.
function codexHomeFor(account, run = defaultRun) {
  if (account?.via !== "nexus" || account.provider !== "codex" || !PROFILE.test(String(account.profile))) return Promise.resolve(null);
  return createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: account.bin }, run }).codexHome(account);
}

module.exports = { codexHomeFor, createBannerFilter, createNexusAccounts, parseAccountRef, sanitizeAccounts, wrapWithAccount };
