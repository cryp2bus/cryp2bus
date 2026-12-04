import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Adds a <meta http-equiv="Content-Security-Policy"> to every built HTML page (GitHub Pages cannot
// send response headers). Inline scripts (JSON-LD) are allowed by their sha256 hash, computed per page,
// so no 'unsafe-inline' is needed for scripts. Blog pages are only post-processed here; their sources
// are not edited.

const SUPABASE_HOSTS = 'https://*.supabase.co wss://*.supabase.co';

function csp(hashes) {
  const scriptHashes = hashes.map((h) => `'sha256-${h}'`).join(' ');
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes} https://challenges.cloudflare.com https://connect.facebook.net`.replace(/\s+/g, ' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://images.unsplash.com https://www.facebook.com",
    "font-src 'self' data:",
    `connect-src 'self' ${SUPABASE_HOSTS} https://api.coingecko.com https://api.binance.com https://challenges.cloudflare.com https://www.facebook.com https://connect.facebook.net`,
    'frame-src https://challenges.cloudflare.com',
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
}

function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    hashes.add(createHash('sha256').update(m[2], 'utf8').digest('base64'));
  }
  return [...hashes].sort();
}

function addHeaders(html) {
  if (/http-equiv="Content-Security-Policy"/i.test(html)) return html;
  const tags = [
    `<meta http-equiv="Content-Security-Policy" content="${csp(inlineScriptHashes(html))}" />`,
    '<meta name="referrer" content="strict-origin-when-cross-origin" />',
  ].join('\n    ');
  return html.replace(/<meta charset="UTF-8" \/>/i, (m) => `${m}\n    ${tags}`);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

export function securityHeaders() {
  let outDir = 'dist';
  return {
    name: 'c2b-security-headers',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      sequential: true,
      order: 'post',
      handler() {
        if (!fs.existsSync(outDir)) return;
        let n = 0;
        for (const file of walk(outDir)) {
          const html = fs.readFileSync(file, 'utf8');
          const next = addHeaders(html);
          if (next !== html) { fs.writeFileSync(file, next); n++; }
        }
        console.log(`[c2b-security-headers] CSP meta added to ${n} HTML files`);
      },
    },
  };
}
