const fs = require('node:fs');
const path = require('node:path');

// React DOM 18.3.1 writeStringChunk flushes a full 2048-byte buffer when
// encodeInto cannot fit the next UTF-8 character. Only the unused 1–3 bytes
// immediately before that character are padding. Reject other NUL patterns.
function removeReactPadding(html) {
  return html.replace(/\0+/g, (padding, offset) => {
    const next = html.codePointAt(offset + padding.length);
    if (next === undefined || padding.length >= Buffer.byteLength(String.fromCodePoint(next))) {
      throw new Error('Unexpected NUL in generated HTML');
    }
    return '';
  });
}

module.exports = function reactHtml() {
  return {
    name: 'maestro-react-html',
    async postBuild({outDir}) {
      for (const name of fs.readdirSync(outDir, {recursive: true})) {
        if (!name.endsWith('.html')) continue;
        const file = path.join(outDir, name);
        const data = fs.readFileSync(file);
        if (!data.includes(0)) continue;
        const html = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(data);
        fs.writeFileSync(file, removeReactPadding(html));
      }
    },
  };
};
module.exports.removeReactPadding = removeReactPadding;
