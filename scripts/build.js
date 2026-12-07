/**
 * Static bundle builder for Netlify (_site/) deployment.
 * Copies web/ assets and shared ESM modules into _site/ and writes a build manifest.
 */

import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, '_site');

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });

cpSync(resolve(ROOT, 'web'), OUT_DIR, { recursive: true });
cpSync(resolve(ROOT, 'src/shared'), resolve(OUT_DIR, 'shared'), { recursive: true });

writeFileSync(
  resolve(OUT_DIR, 'build-manifest.json'),
  JSON.stringify(
    {
      name: 'tripsplit',
      builtAt: new Date().toISOString(),
      targets: ['index.html', 'styles.css', 'js/', 'shared/']
    },
    null,
    2
  )
);

console.log('Built static Netlify publish bundle at _site/');
