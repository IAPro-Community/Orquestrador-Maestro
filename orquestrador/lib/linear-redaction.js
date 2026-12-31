"use strict";

// Equivalent to replacing /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, which takes quadratic time (or worse) on text such as a
// long repetition of "eyJ". Each dotted run is visited once and its segments are compared directly.
function redactJwt(content, replacement) {
  return content.replace(/[A-Za-z0-9_.-]+/g, run => {
    if (!run.includes(".eyJ")) return run;
    const parts = run.split("."), out = [];
    for (let i = 0; i < parts.length; i += 1) {
      const start = parts[i].indexOf("eyJ");
      if (start >= 0 && parts[i].length > start + 3 && parts[i + 1]?.startsWith("eyJ") && parts[i + 1].length > 3 && parts[i + 2]) {
        out.push(parts[i].slice(0, start) + replacement);
        i += 2;
      } else out.push(parts[i]);
    }
    return out.join(".");
  });
}

const LOCAL = /[A-Za-z0-9._%+-]/, WORD = /\w/;

// Equivalent to replacing /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, which takes quadratic time on long
// text such as "a-a-a-" without any address. The search starts at each "@" and reads the local part backwards.
// `domain` may narrow the part from "@" on; it must be global and start with "@".
function redactEmails(content, replacement, domain = /@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g) {
  let out = "", last = 0;
  for (const match of content.matchAll(domain)) {
    let start = match.index;
    while (start > last && LOCAL.test(content[start - 1])) start -= 1;
    const word = index => index >= 0 && WORD.test(content[index]);
    while (start < match.index && word(start - 1) === word(start)) start += 1;
    if (start === match.index) continue;
    out += content.slice(last, start) + replacement;
    last = match.index + match[0].length;
  }
  return out + content.slice(last);
}

const SECRET_NAMES = "api[_-]?key|token|secret|passwd|password|authorization";
const QUOTED_SECRET = new RegExp(`(${SECRET_NAMES})(\\\\{0,7}["']?\\s*[:=]\\s*|\\s+)(\\\\{0,7})(["'])`, "giu");

// name="value", "name":"value", \"name\":\"value\" and --name "value", with the whole value replaced. The value ends at a
// quote written like the opening one: \" inside "..." belongs to it. Without a closing quote it ends with the line.
function redactQuotedSecrets(content, replacement) {
  let out = "", last = 0, match;
  QUOTED_SECRET.lastIndex = 0;
  while ((match = QUOTED_SECRET.exec(content))) {
    const [whole, , separator, slashes, quote] = match;
    // Only a flag is separated from its value by a space alone: prose such as: the token "abc" is left alone.
    if (/^\s+$/.test(separator) && !/-[a-z0-9-]{0,40}$/iu.test(content.slice(Math.max(0, match.index - 41), match.index))) continue;
    const start = match.index + whole.length;
    let end = start, run = 0;
    for (; end < content.length && content[end] !== "\n"; end += 1) {
      if (content[end] === "\\") { run += 1; continue; }
      if (content[end] === quote && (run <= slashes.length || (!slashes && run % 2 === 0))) { end -= slashes ? run : 0; break; }
      run = 0;
    }
    if (end > start) { out += content.slice(last, start) + replacement; last = end; }
    QUOTED_SECRET.lastIndex = Math.max(end, start);
  }
  return out + content.slice(last);
}

// An unquoted header value: any scheme, then its parameters (Digest, OAuth, AWS4) or its single credential.
// Inside a JSON string the quotes of the header carry one backslash (three when nested) and its inner quotes carry more.
const escapedValue = (slashes) => `\\\\{${slashes}}"(?:[^"\\\\\\n]|\\\\+[^"\\\\\\n]|\\\\{${slashes + 1},}")*(?:\\\\{${slashes}}")?`;
const AUTH_VALUE = ['"(?:[^"\\\\\\n]|\\\\[^\\n])*"?', escapedValue(1), escapedValue(3), "[^\\s,\"'`;}\\\\]+"].join("|");
const AUTH_PARAM = `(?:SignedHeaders\\s*=\\s*[\\w-]{1,64}(?:;[\\w-]{1,64}(?![\\w-]*\\s*[=:]))*|[\\w-]{1,64}\\s*=\\s*(?:${AUTH_VALUE}))`;
const AUTH_HEADER = new RegExp(`(authorization\\\\{0,7}["']?\\s*[:=]\\s*)(?!\\\\{0,7}["'])(?:[a-z][a-z0-9-]{0,30}[ \\t]+)?` +
  `(?:${AUTH_PARAM}(?:\\s*,\\s*${AUTH_PARAM})*|[^\\s\`"',;}\\\\]+)`, "giu");
const redactAuthorization = (content, replacement) => content.replace(AUTH_HEADER, (_, name) => name + replacement);

// "Basic" is also an ordinary word: only what decodes to user:password, or cannot be a word, is a credential.
const redactBasic = (content, replacement) => content.replace(/\b(basic\s+)([A-Za-z0-9+/_-]{4,}={0,2})/giu, (whole, name, value) =>
  (value.length >= 8 && /[0-9=]/.test(value)) || /^[^\p{Cc}\uFFFD]*:[^\p{Cc}\uFFFD]*$/u.test(Buffer.from(value, "base64").toString("utf8")) ? name + replacement : whole);

// Every private key block, in one pass. A block without an end (cut text) is redacted up to the end of the text.
function redactPrivateKeys(content, replacement) {
  let out = "", last = 0, open = false;
  for (const match of content.matchAll(/-----(BEGIN|END)\s{1,3}(?:[A-Z0-9]{1,12}\s{1,3}){0,3}PRIVATE\s{1,3}KEY(?:\s{1,3}BLOCK)?-----/g)) {
    if (match[1] === "BEGIN" && !open) { out += content.slice(last, match.index) + replacement; open = true; }
    else if (match[1] === "END" && open) { last = match.index + match[0].length; open = false; }
  }
  return open ? out : out + content.slice(last);
}

module.exports = { redactEmails, redactJwt, redactQuotedSecrets, redactAuthorization, redactBasic, redactPrivateKeys };
