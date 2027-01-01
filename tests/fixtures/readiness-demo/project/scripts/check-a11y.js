"use strict";
const assert = require("node:assert/strict");
const page = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/index.html"), "utf8");
// What is inside a comment is not on the page; one that never closes hides the rest.
const html = page.split("<!--").map((part, index) => index ? part.split("-->").slice(1).join("-->") : part).join("");
assert.match(html, /<html[^>]*\slang=(["'])[^"']+\1/, "a página não informa o idioma");
const labels = [...html.matchAll(/<label[^>]*\sfor=(["'])(.+?)\1[^>]*>\s*[^<\s]/g)].map(([, , id]) => id);
for (const [input] of html.matchAll(/<input\b[^>]*>/g)) assert.ok(labels.includes(input.match(/\sid=(["'])(.*?)\1/)?.[2]), "campo sem rótulo: " + input);
