/**
 * Secure static asset server with path-traversal protection, ETag/304 conditional caching,
 * strict CSP/security headers, and SPA deep-link fallback.
 */

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { extname, normalize, resolve, sep } from 'node:path';
import { COMMON_SECURITY_HEADERS } from '../shared/constants.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const STATIC_SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  ...COMMON_SECURITY_HEADERS
};

function computeWeakEtag(stat, buf) {
  const hash = createHash('sha1').update(buf).digest('base64url').slice(0, 12);
  return `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}-${hash}"`;
}

function resolveStaticFile(reqUrl, rootWeb, rootShared) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(reqUrl, 'http://localhost').pathname);
  } catch {
    return { error: { status: 400, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Bad request' } };
  }

  let baseDir = rootWeb;
  let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (pathname.startsWith('/shared/')) {
    baseDir = rootShared;
    relPath = pathname.slice('/shared/'.length);
  } else if (pathname.startsWith('/trip/')) {
    relPath = 'index.html';
  }

  const resolved = resolve(baseDir, normalize(relPath));
  if (!resolved.startsWith(baseDir + sep) && resolved !== baseDir) {
    return { error: { status: 403, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Forbidden' } };
  }
  return { resolved };
}

function readAndBuildAssetResponse(resolved, method, ifNoneMatch) {
  let stat;
  try {
    stat = statSync(resolved);
  } catch {
    return { status: 404, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Not found' };
  }
  if (stat.isDirectory()) return { status: 403, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Forbidden' };

  const buf = readFileSync(resolved);
  const etag = computeWeakEtag(stat, buf);
  const ext = extname(resolved).toLowerCase();
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    ETag: etag,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    ...STATIC_SECURITY_HEADERS
  };
  if (ifNoneMatch && ifNoneMatch === etag) return { status: 304, headers, body: null };
  return { status: 200, headers, body: method === 'HEAD' ? null : buf };
}

/**
 * Resolves a request pathname to a safe file inside `webDir` or `sharedDir`.
 * @param {{ webDir: string, sharedDir: string }} dirs
 * @returns {(reqUrl: string, method: string, ifNoneMatch?: string) => { status: number, headers: object, body: Buffer|string|null }}
 */
export function createStaticHandler({ webDir, sharedDir }) {
  const rootWeb = resolve(webDir);
  const rootShared = resolve(sharedDir);

  return function serveStatic(reqUrl, method, ifNoneMatch) {
    if (method !== 'GET' && method !== 'HEAD') {
      return { status: 405, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Method not allowed' };
    }
    const target = resolveStaticFile(reqUrl, rootWeb, rootShared);
    if (target.error) return target.error;
    return readAndBuildAssetResponse(target.resolved, method, ifNoneMatch);
  };
}
