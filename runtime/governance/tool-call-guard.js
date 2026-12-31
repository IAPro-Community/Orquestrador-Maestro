"use strict";

// Deterministic tool-call policy for the OMP extension while Maestro is active
// in a conversation. This is extension-level enforcement only: the host still
// owns the loop, tools and session, and nothing here claims host-level Governed
// or Goal integration.
//
// Decisions never carry raw commands, prompts, credentials or host paths: the
// audit block holds only a tool label and sha256 digests, and reasons are
// static, bounded and sanitized.

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeniedCommand } = require("./policy-enforcer");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");

const MAX_TOOL_NAME = 64;
const MAX_REASON = 240;
const MAX_PATH_LENGTH = 4096;

const BASH_TOOL = "bash";

// OMP builtin file-mutating tools (plus the `apply_patch` wire alias for
// `edit` in apply_patch mode, and Claude Code aliases normalized by OMP).
const FILE_MUTATING_TOOLS = new Set([
  "write",
  "edit",
  "ast_edit",
  "apply_patch",
  "multi_edit",
  "multiedit",
  "notebook_edit",
  "notebookedit"
]);

// Path fields OMP exposes (or derives in normalizeToolEventInput) for file
// tools. `_path`/`_paths` and the hashline `path`/`paths` pair are forwarded
// for gates so a model-supplied field cannot hide the real target.
const PATH_FIELDS = Object.freeze(["path", "paths", "file_path", "filePath", "_path", "_paths"]);

const RULES = Object.freeze({
  pathTraversal: "deny:path-traversal",
  pathInvalid: "deny:path-invalid",
  pathOutside: "deny:path-outside-workspace",
  pathSymlink: "deny:path-symlink-escape",
  pathUnverified: "deny:path-unverified"
});

const REASONS = Object.freeze({
  [RULES.pathTraversal]: "Política do Maestro (" + RULES.pathTraversal + "): caminho com travessia negado.",
  [RULES.pathInvalid]: "Política do Maestro (" + RULES.pathInvalid + "): caminho inválido negado.",
  [RULES.pathOutside]: "Política do Maestro (" + RULES.pathOutside + "): caminho fora do workspace negado.",
  [RULES.pathSymlink]: "Política do Maestro (" + RULES.pathSymlink + "): symlink fora do workspace negado.",
  [RULES.pathUnverified]: "Política do Maestro (" + RULES.pathUnverified + "): não foi possível confirmar o caminho dentro do workspace."
});

const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const INTERNAL_SCHEME = /^(?:local|memory|skill|rule|mcp|omp|issue|pr|history|artifact|proc|agent|ssh|db):/i;
const WINDOWS_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function sha256Hex(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function stableSerialize(value, depth, seen) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "number") return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
  if (type === "boolean") return value ? "true" : "false";
  if (type === "bigint") return JSON.stringify(value.toString());
  if (type === "undefined") return "\"[undefined]\"";
  if (type === "function" || type === "symbol") return JSON.stringify("[" + type + "]");
  if (type === "object") {
    if (seen.has(value)) return "\"[circular]\"";
    if (depth > 20) return "\"[truncated]\"";
    seen.add(value);
    let out;
    if (Array.isArray(value)) {
      out = "[" + value.map(item => stableSerialize(item, depth + 1, seen)).join(",") + "]";
    } else {
      const keys = Object.keys(value).sort();
      out = "{" + keys.map(key => JSON.stringify(key) + ":" + stableSerialize(value[key], depth + 1, seen)).join(",") + "}";
    }
    seen.delete(value);
    return out;
  }
  return JSON.stringify(String(value));
}

function digestInput(input) {
  try {
    return sha256Hex(stableSerialize(input === undefined ? null : input, 0, new WeakSet()));
  } catch {
    return sha256Hex("\"[unserializable]\"");
  }
}

function digestWorkspace(workspacePath) {
  if (typeof workspacePath !== "string" || !workspacePath.trim() || workspacePath.includes("\0")) return null;
  try {
    return sha256Hex(path.resolve(workspacePath));
  } catch {
    return null;
  }
}

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

// Mirrors the dangerous parts of OMP's expandPath: a leading `:` or `@`
// prefix, `file://`/internal URLs and extended Windows prefixes must not let
// a path pass the lexical checks here and then resolve elsewhere in the host.
function normalizeRawPath(raw) {
  let value = raw.replace(UNICODE_SPACES, " ");
  if (/^:(?=[/\\~]|\.\.?[/\\]|[A-Za-z]:)/.test(value)) value = value.slice(1);
  if (value.startsWith("@")) {
    const rest = value.slice(1);
    if (rest.startsWith("/") || rest === "~" || rest.startsWith("~/") ||
        /^[A-Za-z]:[\\/]/.test(rest) || /^\\\\/.test(rest) ||
        URL_SCHEME.test(rest) || INTERNAL_SCHEME.test(rest)) value = rest;
  }
  if (value.startsWith("\\\\?\\")) value = value.slice(4);
  return value;
}

function validateRawPath(raw) {
  if (typeof raw !== "string") return { rule: RULES.pathInvalid };
  if (!raw.trim() || raw.length > MAX_PATH_LENGTH || CONTROL_CHARS.test(raw)) return { rule: RULES.pathInvalid };
  const value = normalizeRawPath(raw);
  if (!value.trim() || value.length > MAX_PATH_LENGTH) return { rule: RULES.pathInvalid };
  if (hasTraversalSegment(value)) return { rule: RULES.pathTraversal };
  if (value.startsWith("~")) return { rule: RULES.pathOutside };
  if (URL_SCHEME.test(value) || INTERNAL_SCHEME.test(value)) return { rule: RULES.pathInvalid };
  if (WINDOWS_ABSOLUTE.test(value) && process.platform !== "win32") return { rule: RULES.pathInvalid };
  return { rule: null, value };
}

// Maestro governs the conversation unless the state explicitly says plain OMP
// (native mode with no per-conversation settings). An unloaded or unknown
// state fails open so native OMP keeps its own tools untouched.
function isMaestroActive(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return false;
  if (state.settings || state.settingsError) return true;
  const mode = state.active && typeof state.active === "object" ? state.active.mode : undefined;
  if (typeof mode !== "string" || !mode) return false;
  return mode !== "native";
}

function boundedTool(toolName) {
  if (typeof toolName !== "string" || !toolName.trim()) return "unknown";
  const text = sanitizeDiagnostic(toolName, { maxChars: MAX_TOOL_NAME });
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(text) ? text : "unknown";
}

function auditFor(toolName, input, workspacePath) {
  return Object.freeze({
    tool: boundedTool(toolName),
    inputDigest: digestInput(input),
    workspaceDigest: digestWorkspace(workspacePath)
  });
}

function allowDecision(audit, active) {
  return Object.freeze({ allow: true, rule: null, reason: null, active: Boolean(active), audit });
}

function blockDecision(rule, reason, audit) {
  return Object.freeze({
    allow: false,
    rule,
    reason: sanitizeDiagnostic(reason, { maxChars: MAX_REASON }),
    active: true,
    audit
  });
}

function hasTraversalSegment(raw) {
  return raw.split(/[\\/]+/).some(segment => segment === "..");
}


function isWithin(root, target) {
  let relative;
  try {
    relative = path.relative(root, target);
  } catch {
    return false;
  }
  if (relative === "") return true;
  if (relative === ".." || relative.startsWith(".." + path.sep)) return false;
  if (path.isAbsolute(relative)) return false;
  if (process.platform === "win32") {
    const lower = relative.toLowerCase();
    if (lower === ".." || lower.startsWith("..\\") || lower.startsWith("../")) return false;
  }
  return true;
}

function workspaceRoots(workspacePath) {
  if (typeof workspacePath !== "string" || !workspacePath.trim() ||
      workspacePath.length > MAX_PATH_LENGTH || workspacePath.includes("\0")) return null;
  let root;
  try {
    root = path.resolve(workspacePath);
    if (!fs.statSync(root).isDirectory()) return null;
    const realRoot = fs.realpathSync(root);
    return { root, realRoot };
  } catch {
    return null;
  }
}

// Walks the target and its deepest existing ancestor so symlinks inside the
// workspace cannot redirect a write outside it. Returns a rule id or null.
function realContainmentRule(target, roots) {
  let targetStat = null;
  try {
    targetStat = fs.lstatSync(target);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") return RULES.pathSymlink;
  }
  if (targetStat) {
    let real;
    try {
      real = fs.realpathSync(target);
    } catch {
      return RULES.pathSymlink; // dangling or looping symlink: cannot prove the target
    }
    return isWithin(roots.realRoot, real) ? null : RULES.pathSymlink;
  }
  let ancestor = path.dirname(target);
  const tail = [path.basename(target)];
  for (let depth = 0; depth < 128; depth++) {
    let ancestorStat = null;
    try {
      ancestorStat = fs.lstatSync(ancestor);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") return RULES.pathSymlink;
    }
    if (ancestorStat) {
      let real;
      try {
        real = fs.realpathSync(ancestor);
      } catch {
        return RULES.pathSymlink;
      }
      if (!isWithin(roots.realRoot, real)) return RULES.pathSymlink;
      const joined = path.join(real, ...tail.reverse());
      return isWithin(roots.realRoot, joined) ? null : RULES.pathSymlink;
    }
    const parent = path.dirname(ancestor);
    if (parent === ancestor) return RULES.pathSymlink;
    tail.push(path.basename(ancestor));
    ancestor = parent;
  }
  return RULES.pathSymlink;
}

function resolvePathRule(raw, roots) {
  const check = validateRawPath(raw);
  if (check.rule) return check.rule;
  let resolved;
  try {
    resolved = path.isAbsolute(check.value) ? path.resolve(check.value) : path.resolve(roots.root, check.value);
  } catch {
    return RULES.pathInvalid;
  }
  if (!isWithin(roots.root, resolved) && !isWithin(roots.realRoot, resolved)) return RULES.pathOutside;
  return realContainmentRule(resolved, roots);
}

function collectPathFields(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { present: false, values: [] };
  let present = false;
  const values = [];
  for (const field of PATH_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) continue;
    present = true;
    const value = input[field];
    if (Array.isArray(value)) values.push(...value);
    else values.push(value);
  }
  // OMP patch edits can rename a file to a new destination.
  if (Array.isArray(input.edits)) {
    for (const entry of input.edits) {
      if (entry && typeof entry === "object" && Object.prototype.hasOwnProperty.call(entry, "rename")) {
        present = true;
        values.push(entry.rename);
      }
    }
  }
  return { present, values };
}

function evaluateUnsafe({ toolName, input, workspacePath, active } = {}) {
  const audit = auditFor(toolName, input, workspacePath);
  if (active !== true) return allowDecision(audit, false);
  const name = typeof toolName === "string" ? toolName.trim().toLowerCase() : "";

  if (name === BASH_TOOL) {
    const command = input && typeof input === "object" && !Array.isArray(input) ? input.command : undefined;
    const denied = isDeniedCommand(typeof command === "string" ? command : "");
    if (denied && denied.denied) {
      const reason = "Política do Maestro (" + denied.rule + "): comando shell negado.";
      return blockDecision(denied.rule, reason, audit);
    }
    return allowDecision(audit, true);
  }

  if (FILE_MUTATING_TOOLS.has(name)) {
    const { present, values } = collectPathFields(input);
    // Unknown input shape without a path field: let OMP's own schema decide.
    if (!present) return allowDecision(audit, true);
    if (values.length === 0) return blockDecision(RULES.pathInvalid, REASONS[RULES.pathInvalid], audit);
    const normalized = [];
    for (const value of values) {
      const check = validateRawPath(value);
      if (check.rule) return blockDecision(check.rule, REASONS[check.rule], audit);
      normalized.push(check.value);
    }
    const roots = workspaceRoots(workspacePath);
    if (!roots) return blockDecision(RULES.pathUnverified, REASONS[RULES.pathUnverified], audit);
    for (const value of normalized) {
      const rule = resolvePathRule(value, roots);
      if (rule) return blockDecision(rule, REASONS[rule], audit);
    }
    return allowDecision(audit, true);
  }

  // Read-only tools (read/glob/grep/...) and tools without a deterministic
  // rule stay allowed.
  return allowDecision(audit, true);
}

function evaluateToolCall(options = {}) {
  try {
    return evaluateUnsafe(options && typeof options === "object" ? options : {});
  } catch {
    const audit = Object.freeze({ tool: "unknown", inputDigest: sha256Hex("\"[guard-error]\""), workspaceDigest: null });
    return allowDecision(audit, options && options.active === true);
  }
}

module.exports = {
  validateRawPath,
  evaluateToolCall,
  isMaestroActive,
  RULES,
  PATH_FIELDS,
  FILE_MUTATING_TOOLS
};
