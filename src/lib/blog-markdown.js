import { marked, Renderer } from 'marked';

/**
 * Prefix a root-relative blog link with the deployment base path.
 * PROD is served from "/" and keeps "/blog/..."; TEST is served from
 * "/cryp2bus-test/" and gets "/cryp2bus-test/blog/...". Query strings and
 * anchors are preserved, and an already prefixed link is left unchanged.
 */
export function withBlogBase(href, base = '/') {
  if (typeof href !== 'string') return href;
  if (href !== '/blog' && !/^\/blog[/?#]/.test(href)) return href;
  const prefix = String(base || '/').replace(/\/+$/, '');
  if (!prefix) return href;
  if (href === prefix || href.startsWith(`${prefix}/`)) return href;
  return `${prefix}${href}`;
}

/**
 * Render blog markdown the same way in the React article body and in the
 * build-time prerender: GFM tables get a horizontally scrollable, keyboard
 * focusable wrapper, and internal /blog/ links get the deployment base path.
 */
export function renderBlogMarkdown(markdown, base = '/') {
  const renderer = new Renderer();
  const renderTable = renderer.table;
  const renderLink = renderer.link;

  renderer.table = function table(token) {
    const html = renderTable.call(this, token);
    return `<div class="blog-table-scroll" role="region" aria-label="Table" tabindex="0">${html}</div>\n`;
  };

  renderer.link = function link(token) {
    return renderLink.call(this, { ...token, href: withBlogBase(token.href, base) });
  };

  return marked.parse(markdown, { gfm: true, breaks: false, renderer });
}
