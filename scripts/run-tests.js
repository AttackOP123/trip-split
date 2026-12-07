/**
 * Portable zero-dependency test runner that executes every test/*.test.js file
 * via Node's built-in test runner without relying on CLI globbing.
 */

import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = resolve(ROOT, 'test');

const files = readdirSync(TEST_DIR)
  .filter((f) => f.endsWith('.test.js'))
  .sort();

const testEnv = { ...process.env };
delete testEnv.DATABASE_URL;
delete testEnv.SUPABASE_DB_URL;
delete testEnv.NETLIFY_DB_URL;

let failed = 0;
for (const file of files) {
  console.log(`\nRunning ${file}...`);
  const res = spawnSync(process.execPath, [resolve(TEST_DIR, file)], { stdio: 'inherit', env: testEnv });
  if (res.status !== 0) {
    failed += 1;
  }
}

if (failed > 0) {
  console.error(`\n${failed} test file(s) failed.`);
  process.exit(1);
}

console.log(`\nAll ${files.length} test files passed.`);
