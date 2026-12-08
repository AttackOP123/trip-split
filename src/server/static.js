/**
 * Secure static asset server with path-traversal protection, ETag/304 conditional caching,
 * strict CSP/security headers, and SPA deep-link fallback.
 */

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { extname, normalize, resolve, sep } from 'node:path';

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
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

function computeWeakEtag(stat, buf) {
  const hash = createHash('sha1').update(buf).digest('base64url').slice(0, 12);
  return `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}-${hash}"`;
}

/**
 * Resolves a request pathname to a safe file inside `webDir` or `sharedDir`.
 */
export function createStaticHandler({ webDir, sharedDir }) {
  const rootWeb = resolve(webDir);
  const rootShared = resolve(sharedDir);

  return function serveStatic(reqUrl, method, ifNoneMatch) {
    if (method !== 'GET' && method !== 'HEAD') {
      return { status: 405, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Method not allowed' };
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(reqUrl, 'http://localhost').pathname);
    } catch {
      return { status: 400, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Bad request' };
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
      return { status: 403, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Forbidden' };
    }

    let stat;
    try {
      stat = statSync(resolved);
    } catch {
      return { status: 404, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Not found' };
    }

    if (stat.isDirectory()) {
      return { status: 403, headers: { ...STATIC_SECURITY_HEADERS }, body: 'Forbidden' };
    }

    const buf = readFileSync(resolved);
    const etag = computeWeakEtag(stat, buf);
    const ext = extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': contentType,
      ETag: etag,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      ...STATIC_SECURITY_HEADERS
    };

    if (ifNoneMatch && ifNoneMatch === etag) {
      return { status: 304, headers, body: null };
    }

    return {
      status: 200,
      headers,
      body: method === 'HEAD' ? null : buf
    };
  };
}
