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

module.exports = { redactEmails, redactJwt };
