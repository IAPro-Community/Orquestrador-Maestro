export function slugFor(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized === 'README.md') return 'overview';
  if (normalized === 'README-technical-reference.md') return 'technical-reference';
  // Docusaurus treats docs/README.md as the index at the docs route.
  if (normalized === 'docs/README.md') return '';
  const noExt = normalized.replace(/\.md$/i, '').replace(/^docs\//, '');
  const parts = noExt.split('/');
  const basename = parts.pop();
  // Numeric section prefixes are removed, while date prefixes remain part of the route.
  const routeBasename = basename.replace(/^(?!\d{4}-\d{2}-\d{2}[-_])\d+[-_]/, '');
  parts.push(routeBasename);
  const route = parts.join('/');
  return route.endsWith('/README') ? route.slice(0, -7) : route;
}
