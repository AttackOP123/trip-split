import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('Static quality & security hygiene linter passes', () => {
  const out = execFileSync(process.execPath, [resolve(ROOT, 'scripts/check-quality.js')], { encoding: 'utf8' });
  assert.match(out, /passed/);
});

test('HTML, CSS & UI scripts enforce semantic landmarks, tablist Home/End keys, progressbar ARIA, and motion/contrast accessibility', () => {
  const html = readFileSync(resolve(ROOT, 'web/index.html'), 'utf8');
  const css = readFileSync(resolve(ROOT, 'web/styles.css'), 'utf8');
  const mainJs = readFileSync(resolve(ROOT, 'web/js/main.js'), 'utf8');

  assert.match(html, /<header\b/);
  assert.match(html, /<main\b[^>]*id="main-content"/);
  assert.match(html, /<footer\b/);
  assert.match(html, /class="skip-link"/);
  assert.match(html, /role="tablist"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /<dialog\b/);

  assert.match(mainJs, /Home/);
  assert.match(mainJs, /End/);
  assert.match(mainJs, /role:\s*'progressbar'/);

  assert.match(css, /prefers-contrast:\s*more/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /:focus-visible/);
});

test('Netlify and static server configurations define strict CSP, Permissions-Policy, and production build settings', () => {
  const toml = readFileSync(resolve(ROOT, 'netlify.toml'), 'utf8');
  const staticJs = readFileSync(resolve(ROOT, 'src/server/static.js'), 'utf8');

  assert.match(toml, /publish\s*=\s*"_site"/);
  assert.match(toml, /Content-Security-Policy/);
  assert.match(toml, /X-Frame-Options\s*=\s*"DENY"/);
  assert.match(toml, /X-Content-Type-Options\s*=\s*"nosniff"/);
  assert.match(toml, /Permissions-Policy/);
  assert.match(staticJs, /Permissions-Policy/);
});
