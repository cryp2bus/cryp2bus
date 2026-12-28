// Resolve hook for the "@/" alias (src/), used through module.register (Node 20+).
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    let file = path.join(src, specifier.slice(2));
    if (!existsSync(file) && existsSync(`${file}.js`)) file = `${file}.js`;
    return { url: pathToFileURL(file).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
