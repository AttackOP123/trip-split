/**
 * Standalone Node.js HTTP server for local development, Render, Railway, and Docker.
 */

import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabaseAdapter, TripRepository } from '../db/repository.js';
import { handleApiRequest } from '../api/router.js';
import { API_LIMITS } from '../shared/constants.js';
import { loadLocalEnv } from './env.js';
import { createStaticHandler } from './static.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = resolve(HERE, '../../web');
const SHARED_DIR = resolve(HERE, '../shared');

const MAX_BODY_BYTES = API_LIMITS.MAX_JSON_BODY_BYTES;

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body too large (max 128 KB).');
    this.status = 413;
  }
}

/**
 * Converts a Node IncomingMessage into a standard Web Request with bounded body buffering.
 */
async function toWebRequest(req) {
  const host = req.headers.host || 'localhost';
  const url = `http://${host}${req.url || '/'}`;
  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (Array.isArray(val)) {
      for (const item of val) headers.append(key, item);
    } else if (val !== undefined) {
      headers.set(key, val);
    }
  }

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers });
  }

  const contentLength = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw new PayloadTooLargeError();
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      req.destroy();
      throw new PayloadTooLargeError();
    }
    chunks.push(chunk);
  }
  return new Request(url, { method, headers, body: Buffer.concat(chunks) });
}

/**
 * Creates a reusable Node HTTP server + repository handle (used by CLI start and integration tests).
 */
export function createAppServer(options = {}) {
  const adapter = createDatabaseAdapter(options);
  const repo = new TripRepository(adapter);
  const serveStatic = createStaticHandler({ webDir: WEB_DIR, sharedDir: SHARED_DIR });

  const server = createServer(async (req, res) => {
    try {
      const reqUrl = req.url || '/';
      if (reqUrl.startsWith('/api/')) {
        const webReq = await toWebRequest(req);
        const webRes = await handleApiRequest(webReq, repo);
        res.statusCode = webRes.status;
        webRes.headers.forEach((value, key) => res.setHeader(key, value));
        if (webRes.body) {
          const arr = Buffer.from(await webRes.arrayBuffer());
          res.end(arr);
        } else {
          res.end();
        }
        return;
      }

      const staticRes = serveStatic(reqUrl, (req.method || 'GET').toUpperCase(), req.headers['if-none-match']);
      res.statusCode = staticRes.status;
      for (const [k, v] of Object.entries(staticRes.headers)) {
        res.setHeader(k, v);
      }
      res.end(staticRes.body);
    } catch (err) {
      const status = Number(err?.status) || 500;
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(JSON.stringify({ error: status === 413 ? err.message : 'Server error' }));
    }
  });

  return { server, repo };
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  loadLocalEnv();
  const port = Number(process.env.PORT || 3000);
  const { server, repo } = createAppServer();
  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Stop the existing process or run with PORT=3001 npm start.`);
      process.exit(1);
    }
    console.error('Server error:', err);
    process.exit(1);
  });
  repo.migrate()
    .then(() => {
      server.listen(port, () => {
        console.log(`TripSplit server running at http://localhost:${port} (db: ${repo.db.kind})`);
      });
    })
    .catch((err) => {
      console.error('Database initialization failed:', err?.message || err);
      process.exit(1);
    });
}
