import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {slugFor} from '../scripts/doc-routing.mjs';

test('document route normalization strips section numbers and preserves date prefixes', () => {
  assert.equal(slugFor('docs/maestro-cli/6-orquestrar.md'), 'maestro-cli/orquestrar');
  assert.equal(slugFor('docs/evidence/2026-11-18-durable-run-phase1.md'), 'evidence/2026-11-18-durable-run-phase1');
});

test('every indexed document has a distinct page in the static build', () => {
  const site = fileURLToPath(new URL('../', import.meta.url));
  const {documents} = JSON.parse(fs.readFileSync(path.join(site, 'src/generated/docs.json'), 'utf8'));
  const pages = documents.filter(doc => doc.siteRoute);
  assert.ok(pages.length > 0);
  const routes = new Map();
  const missing = [];
  for (const {sourcePath, siteRoute} of pages) {
    assert.equal(routes.has(siteRoute), false, `${sourcePath} and ${routes.get(siteRoute)} share ${siteRoute}`);
    routes.set(siteRoute, sourcePath);
    if (!fs.existsSync(path.join(site, 'build', siteRoute, 'index.html'))) {
      missing.push(`${sourcePath} → ${siteRoute}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('published HTML is valid UTF-8 and every local heading link targets a rendered id', () => {
  const root = fileURLToPath(new URL('../build/', import.meta.url));
  const errors = [];
  for (const name of fs.readdirSync(root, {recursive: true}).filter(f => f.endsWith('.html'))) {
    const html = new TextDecoder('utf-8', {fatal: true}).decode(fs.readFileSync(path.join(root, name)));
    if (html.includes('\0')) errors.push(`${name}: NUL`);
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    for (const [, fragment] of html.matchAll(/\shref="#([^"]+)"/g)) {
      if (!ids.has(decodeURIComponent(fragment))) errors.push(`${name}: invalid fragment`);
    }
  }
  assert.deepEqual(errors, []);
});

test('React SSR preserves UTF-8 across chunk boundaries and rejects unrelated NUL bytes', async () => {
  const {createElement} = await import('react');
  const {renderToPipeableStream} = await import('react-dom/server');
  const {PassThrough} = await import('node:stream');
  const {text} = await import('node:stream/consumers');
  const {removeReactPadding} = await import('../scripts/react-html.cjs');
  // The final ã straddles the 4096-byte boundary with React DOM 18.3.1.
  const row = createElement('span', null, 'A');
  const html = await new Promise((resolve, reject) => {
    const stream = new PassThrough();
    const tree = createElement('main', null, ...Array(291).fill(row), createElement('span', null, 'Instalação'));
    const {pipe} = renderToPipeableStream(tree, {
      onError: reject,
      onAllReady() { pipe(stream); text(stream).then(resolve, reject); },
    });
  });
  assert.ok(removeReactPadding(html).endsWith('<span>Instalação</span></main>'));
  assert.equal(removeReactPadding('instala\0ção\0\0→\0\0\0🌍'), 'instalação→🌍');
  for (const bad of ['end\0', 'word\0inside', 'extra\0\0ã', 'too many\0\0\0\0🌍']) {
    assert.throws(() => removeReactPadding(bad), /Unexpected NUL/);
  }
});
