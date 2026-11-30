import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * GitHub Pages serves unknown paths with 404.html (HTTP 404) even though the SPA
 * renders them. Ad platforms and crawlers treat that as a broken landing page.
 * Copy index.html to each main route so they return HTTP 200, with a page title.
 * Blog, about, FAQ and legal pages are prerendered by vite-plugin-prerender-blog.
 */
const ROUTES = {
  apply: 'Apply for a business account · Cryp2bus',
  exchange: 'Buy and sell crypto for your business · Cryp2bus',
  'invoice-payments': 'Invoice settlement for businesses · Cryp2bus',
  otc: 'OTC quotes for companies · Cryp2bus',
  markets: 'Market reference prices · Cryp2bus',
  'how-it-works': 'How it works · Cryp2bus',
  pricing: 'Pricing · Cryp2bus',
  security: 'Compliance & onboarding · Cryp2bus',
};

export function staticRoutes() {
  let outDir = 'dist';
  return {
    name: 'c2b-static-routes',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexPath = join(outDir, 'index.html');
      if (!existsSync(indexPath)) return;
      const html = readFileSync(indexPath, 'utf8');
      for (const [route, title] of Object.entries(ROUTES)) {
        const dir = join(outDir, route);
        const file = join(dir, 'index.html');
        if (existsSync(file)) continue;
        mkdirSync(dir, { recursive: true });
        const page = html
          .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
          .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="https://cryp2bus.com/${route}/" />`)
          .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="https://cryp2bus.com/${route}/" />`);
        writeFileSync(file, page);
      }
    },
  };
}
