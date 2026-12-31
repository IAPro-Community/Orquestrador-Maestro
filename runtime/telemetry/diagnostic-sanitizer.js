"use strict";

const { redactEmails } = require("../../orquestrador/lib/linear-redaction");

/**
 * Shared sanitizer for DURABLE provider diagnostics.
 *
 * Raw diagnostics may exist in memory during execution, but they MUST NOT
 * reach the RunStore: provider stderr/stdout, rejection messages and reviewer
 * failures routinely embed tokens, keys, cookies, connection strings,
 * credentials, emails and absolute local paths.
 *
 * Rules:
 * - Redact secrets/credentials/identifiers, keep the surrounding structure
 *   so the diagnostic stays useful (exit codes, counts, relative paths).
 * - Relative paths are preserved; only absolute home/root paths are redacted.
 * - Collapse whitespace runs and cap length (default 2000 chars).
 * - Pure function: no I/O, never throws (falls back to "[unavailable]").
 */

const MAX_DIAGNOSTIC_CHARS = 2000;

// The whole text is redacted before it is cut, and check output can reach 512 KB. These expressions therefore start
// at the rare part ("://", the secret name, "@") and look backwards, instead of trying every position of a long run.
const CONNECTION_CREDENTIALS = /(?<=[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/giu;
const SECRET_NAME = "(?:token|secret|passwd|password|api[_-]?key|auth[_-]?token|access[_-]?token|client[_-]?secret)";
const SECRET_FLAG = new RegExp(`(?=${SECRET_NAME}[=\\s])(?<=-[a-z0-9-]*)` +
  `(${SECRET_NAME}(?:\\s*=\\s*["']?(?=[^"'\\s;,}])|\\s+["']?(?=[^"'\\s;,}])))[^"'\\s;,}]+`, "giu");
const redactDiagnosticEmails = (text, replacement) => redactEmails(text, replacement, /@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g);

// A quoted value ends at its closing quote, not at the first space inside it.
const QUOTED_VALUE = "(?=\\\\?[\"'])(\\\\?[\"'])(?:(?!\\2)[^\\n]){1,1024}(?=\\2)";
const QUOTED_ASSIGNMENT = new RegExp(`(${SECRET_NAME}\\\\?["']?\\s*[:=]\\s*)${QUOTED_VALUE}`, "giu");
const QUOTED_FLAG = new RegExp(`(?<=-[a-z0-9-]{0,40})(${SECRET_NAME}\\s+)${QUOTED_VALUE}`, "giu");

const PATTERNS = [
  // Authorization header: the scheme and its credential together.
  [/((?:proxy-)?authorization\\?["']?\s*[:=]\s*\\?["']?)(?:digest\s[^\n'`]{1,1024}|(?:(?:bearer|basic|token|negotiate|apikey)\s+)?[^"'`\s;,}\\]+)/giu, "$1[redacted]"],
  [QUOTED_ASSIGNMENT, "$1$2[redacted]"],
  [QUOTED_FLAG, "$1$2[redacted]"],
  // Bearer / basic auth values (headers, JSON, CLI output).
  [/(bearer\s+)[^\s"'`;,}]+/giu, "$1[redacted]"],
  [/(basic\s+)[A-Za-z0-9+/=]+/gu, "$1[redacted]"],
  [/(\bbasic\s+)(?=[A-Za-z+/]*[0-9=])[A-Za-z0-9+/=]{8,}/giu, "$1[redacted]"],
  // Well-known token prefixes (GitHub, OpenAI, Slack, AWS access keys).
  [/\b(ghp_[A-Za-z0-9]+|gho_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|glpat-[A-Za-z0-9-_]+|sk-[A-Za-z0-9-_]+|xox[baprs]-[A-Za-z0-9-]+|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16}|ABIA[A-Z0-9]{16}|AIza[A-Za-z0-9-_]{35}|dop_v1_[A-Za-z0-9]+)\b/g, "[token redacted]"],
  // PEM private key blocks.
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]{0,4096}?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key redacted]"],
  // JWT (full header.payload.signature or truncated eyJ... fragments).
  [/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}/g, "[jwt redacted]"],
  // Authorization header values are single tokens (scheme leftovers kept).
  [/((?:authorization|proxy-authorization)\s*[:=]\s*["']?)[^"'`\s;,}]+/giu, "$1[redacted]"],
  // Cookie / Set-Cookie headers are multi-value (pairs separated by ";").
  // Stopping at the first ";" would leak every later secret, so the whole
  // header value is redacted up to the end of the line (bounded).
  [/((?:cookie|set-cookie)\s*[:=]\s*["']?)[^"'`\n}]{1,1024}/giu, "$1[redacted]"],
  // Connection strings: redact credentials, keep host for debuggability.
  [CONNECTION_CREDENTIALS, "[credentials-redacted]@"],
  // Generic secret assignments (password/passwd/secret/token/api_key keys).
  [/((?:["']?(?:password|passwd|secret|token|client[_-]?secret|api[_-]?key|access[_-]?token|auth[_-]?token)["']?)\s*[:=]\s*["']?)[^"'\s,}]+/giu, "$1[redacted]"],
  // CLI flags with secret values (--token SECRET, --api-key=ABC). Names only:
  // innocuous flags (--color, --model) never match.
  [SECRET_FLAG, "$1[redacted]"],
  // Emails / identifiers.
  [redactDiagnosticEmails, "[email redacted]"],
  // Absolute home/root paths (POSIX + Windows). The drive-letter branch
  // requires no preceding letter so URL schemes (postgres://...) never match.
  // Relative paths survive.
  [/(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\/Users\/|\/home\/|\/root\/)[^\s`"']+/gu, "[caminho local redigido]"]
];

function sanitizeDiagnostic(value, { maxChars = MAX_DIAGNOSTIC_CHARS, preserveWhitespace = false } = {}) {
  try {
    let text = typeof value === "string" ? value : String(value ?? "");
    for (const [pattern, replacement] of PATTERNS) {
      if (typeof pattern === "function") { text = pattern(text, replacement); continue; }
      pattern.lastIndex = 0;
      text = text.replace(pattern, replacement);
    }
    if (!preserveWhitespace) text = text.replace(/\s+/g, " ").trim();
    const cap = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : MAX_DIAGNOSTIC_CHARS;
    return text.length > cap ? text.slice(0, cap) : text;
  } catch {
    return "[unavailable]";
  }
}

module.exports = { sanitizeDiagnostic, MAX_DIAGNOSTIC_CHARS, CONNECTION_CREDENTIALS, SECRET_FLAG, redactDiagnosticEmails };
