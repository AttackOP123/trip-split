/**
 * Zero-dependency code quality, syntax, and static security hygiene linter (`npm run lint`).
 * Enforces modular file/function size caps, unused-import hygiene, forbidden XSS/secret patterns,
 * and TODO/FIXME/console.log rules across all JS/MJS modules.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findUnusedImports, scanJavaScript } from './quality-ast.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['src', 'web', 'netlify', 'scripts', 'test'];
const MAX_LINES_PER_FILE = 400;
const MAX_LINES_PER_FUNCTION = 60;
const CONSOLE_LOG_EXEMPT_PREFIXES = ['src/server/index.js', 'scripts/', 'test/'];

const FORBIDDEN_PATTERNS = [
  { regex: /\.innerHTML\s*=/, reason: 'Direct innerHTML assignment is forbidden (XSS hazard); use DOM helpers.' },
  { regex: /\.outerHTML\s*=/, reason: 'Direct outerHTML assignment is forbidden.' },
  { regex: /\bdocument\.write\s*\(/, reason: 'document.write is forbidden.' },
  { regex: /\beval\s*\(/, reason: 'eval() is forbidden.' },
  { regex: /\bnew\s+Function\s*\(/, reason: 'new Function() is forbidden.' },
  { regex: /(?:AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{36})/, reason: 'Possible hardcoded API secret detected.' }
];

function collectFiles(dir, out = []) {
  const full = resolve(ROOT, dir);
  let entries = [];
  try {
    entries = readdirSync(full);
  } catch {
    return out;
  }
  for (const name of entries) {
    const abs = join(full, name);
    if (statSync(abs).isDirectory()) collectFiles(join(dir, name), out);
    else if (['.js', '.mjs'].includes(extname(name))) out.push({ rel: join(dir, name).replace(/\\/g, '/'), abs });
  }
  return out;
}

function lintFile(file, errors) {
  try {
    execFileSync(process.execPath, ['--check', file.abs], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`${file.rel}: Syntax check failed — ${err.stderr?.toString() || err.message}`);
  }

  const content = readFileSync(file.abs, 'utf8');
  const lineCount = content.split('\n').length;
  if (lineCount > MAX_LINES_PER_FILE) {
    errors.push(`${file.rel}: ${lineCount} lines exceeds modular limit (${MAX_LINES_PER_FILE}).`);
  }

  if (file.rel !== 'scripts/check-quality.js') {
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.regex.test(content)) errors.push(`${file.rel}: ${rule.reason}`);
    }
  }

  const scanned = scanJavaScript(content);
  for (const fn of scanned.functions) {
    if (fn.lines > MAX_LINES_PER_FUNCTION) {
      errors.push(`${file.rel}:${fn.startLine}: Function ${fn.name}() is ${fn.lines} lines (limit ${MAX_LINES_PER_FUNCTION}).`);
    }
  }

  for (const unused of findUnusedImports(scanned.codeOnly)) {
    errors.push(`${file.rel}: Unused import "${unused}".`);
  }

  if (file.rel !== 'scripts/check-quality.js' && file.rel !== 'scripts/quality-ast.js') {
    if (scanned.comments.some((c) => /\b(?:TODO|FIXME)\b/.test(c))) {
      errors.push(`${file.rel}: Contains unresolved TODO/FIXME comment.`);
    }
    const consoleExempt = CONSOLE_LOG_EXEMPT_PREFIXES.some((p) => file.rel.startsWith(p));
    if (!consoleExempt && /\bconsole\.log\s*\(/.test(scanned.codeOnly)) {
      errors.push(`${file.rel}: console.log() is forbidden outside server entry, scripts/, and test/.`);
    }
  }
}

const files = SCAN_DIRS.flatMap((d) => collectFiles(d));
const errors = [];
for (const file of files) lintFile(file, errors);

if (errors.length > 0) {
  console.error('Quality check failed:\n' + errors.map((e) => ` - ${e}`).join('\n'));
  process.exit(1);
}

console.log(`Quality & syntax check passed across ${files.length} JS modules.`);
