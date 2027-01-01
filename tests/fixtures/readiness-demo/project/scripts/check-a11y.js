"use strict";
const assert = require("node:assert/strict");
const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/index.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
assert.match(html, /<html[^>]*\slang=(["'])[^"']+\1/, "a página não informa o idioma");
const labels = [...html.matchAll(/<label[^>]*\sfor=(["'])(.+?)\1[^>]*>\s*[^<\s]/g)].map(([, , id]) => id);
for (const [input] of html.matchAll(/<input\b[^>]*>/g)) assert.ok(labels.includes(input.match(/\sid=(["'])(.*?)\1/)?.[2]), "campo sem rótulo: " + input);
