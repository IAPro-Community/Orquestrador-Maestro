"use strict";
const assert = require("node:assert/strict");
const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/index.html"), "utf8");
assert.match(html, /<html[^>]*\slang="/, "a página não informa o idioma");
for (const [, id] of html.matchAll(/<input[^>]*\sid="([^"]+)"/g)) assert.match(html, new RegExp("<label[^>]*for=\"" + id + "\""), "campo sem rótulo: " + id);
