import test from 'node:test';
import assert from 'node:assert/strict';
import { renderBlogMarkdown, withBlogBase } from '../src/lib/blog-markdown.js';

test('withBlogBase keeps /blog links on the root deployment', () => {
  assert.equal(withBlogBase('/blog/foo/', '/'), '/blog/foo/');
  assert.equal(withBlogBase('/blog', '/'), '/blog');
});

test('withBlogBase prefixes /blog links under a sub-path deployment', () => {
  assert.equal(withBlogBase('/blog/foo/', '/cryp2bus-test/'), '/cryp2bus-test/blog/foo/');
  assert.equal(withBlogBase('/blog/foo/?a=1#h', '/cryp2bus-test/'), '/cryp2bus-test/blog/foo/?a=1#h');
  assert.equal(withBlogBase('/blog', '/cryp2bus-test/'), '/cryp2bus-test/blog');
  assert.equal(withBlogBase('/cryp2bus-test/blog/foo/', '/cryp2bus-test/'), '/cryp2bus-test/blog/foo/');
});

test('withBlogBase leaves external and non-blog links unchanged', () => {
  assert.equal(withBlogBase('https://example.com/blog/foo/', '/cryp2bus-test/'), 'https://example.com/blog/foo/');
  assert.equal(withBlogBase('/about', '/cryp2bus-test/'), '/about');
  assert.equal(withBlogBase('/blogging', '/cryp2bus-test/'), '/blogging');
  assert.equal(withBlogBase('#section', '/cryp2bus-test/'), '#section');
});

test('renderBlogMarkdown prefixes internal links and wraps tables', () => {
  const md = '| A | B |\n|---|---|\n| 1 | 2 |\n\n[x](/blog/foo/) [y](https://example.com)';
  const testHtml = renderBlogMarkdown(md, '/cryp2bus-test/');
  assert.match(testHtml, /<div class="blog-table-scroll" role="region" aria-label="Table" tabindex="0"><table>/);
  assert.match(testHtml, /href="\/cryp2bus-test\/blog\/foo\/"/);
  assert.match(testHtml, /href="https:\/\/example\.com"/);

  const prodHtml = renderBlogMarkdown(md, '/');
  assert.match(prodHtml, /href="\/blog\/foo\/"/);
  assert.doesNotMatch(prodHtml, /cryp2bus-test/);
});
