'use strict';

// html-minifier-terser has open advisories and no fixed release. Its fixes went to html-minifier, which has the same
// options but only an ES module. Docusaurus and html-webpack-plugin load this package with require().
exports.minify = async (html, options) => (await import('html-minifier')).minify(html, options);
