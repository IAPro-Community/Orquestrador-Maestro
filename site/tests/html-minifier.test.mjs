import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);

// Same options as @docusaurus/bundler/lib/minifyHtml.js.
const DOCUSAURUS_OPTIONS = {
  removeComments: false,
  removeRedundantAttributes: false,
  removeEmptyAttributes: false,
  sortAttributes: false,
  sortClassName: false,
  removeScriptTypeAttributes: true,
  removeStyleLinkTypeAttributes: true,
  useShortDoctype: true,
  minifyJS: true,
};

test('the minifier Docusaurus loads keeps the markers React needs to hydrate', async () => {
  const bundler = require.resolve('@docusaurus/bundler');
  const { minify } = createRequire(bundler)('html-minifier-terser');
  const html = '<!DOCTYPE html><html><body><div id="root">'
    + '<p>Olá<!-- --> mundo<!-- -->!</p><!--$--><a target="_self" class="">x</a><!--/$-->'
    + '</div></body></html>';
  const output = await minify(html, DOCUSAURUS_OPTIONS);
  const markers = (value) => value.split('<!--').slice(1).map((part) => part.split('-->')[0]);
  assert.deepEqual(markers(output), markers(html));
  assert.match(output, /Olá<!-- --> mundo<!-- -->!/);
  assert.match(output, /<a target="_self" class="">/);
});
