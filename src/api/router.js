/**
 * Thin Web Request/Response API orchestrator routing requests across auth, trips, and error handling.
 */

import { AppError } from '../shared/errors.js';
import { handleAuthAndDemoRoutes, resolveAuthUser } from './auth-routes.js';
import { errorToResponse, json } from './http.js';
import { getClientKey } from './rate-limit.js';
import { handleTripCollectionRoute } from './trip-collection-routes.js';
import { handleTripScopedRequest } from './trip-dispatcher.js';

const readyRepos = new WeakMap();

async function ensureRepoReady(repo) {
  let promise = readyRepos.get(repo);
  if (!promise) {
    promise = repo.migrate().catch((err) => {
      readyRepos.delete(repo);
      throw err;
    });
    readyRepos.set(repo, promise);
  }
  return promise;
}

/**
 * Handles all `/api/*` HTTP requests across Node HTTP and Netlify Functions.
 * @param {Request} req
 * @param {object} repo
 * @returns {Promise<Response>}
 */
export async function handleApiRequest(req, repo) {
  try {
    await ensureRepoReady(repo);
  } catch (err) {
    console.error('Database initialization failed:', err?.message || err);
    return json(
      { error: 'Database unavailable. Configure DATABASE_URL for production or check local SQLite permissions.' },
      503
    );
  }

  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  try {
    if (path === '/api/health' && method === 'GET') {
      return json({ ok: true, db: repo.db.kind });
    }

    const clientKey = getClientKey(req);
    const authRes = await handleAuthAndDemoRoutes({ req, repo, path, method, clientKey });
    if (authRes) return authRes;

    if (path === '/api/trips' || path.startsWith('/api/trips/')) {
      const authUser = await resolveAuthUser(req, repo);
      if (!authUser) {
        throw new AppError(401, 'Sign in or create an account to view or manage trips.', { requiresAuth: true });
      }
      const collectionRes = await handleTripCollectionRoute({ req, repo, path, method, authUser });
      if (collectionRes) return collectionRes;
      return await handleTripScopedRequest({ req, url, repo, path, method, clientKey, authUser });
    }

    throw new AppError(404, 'API route not found.');
  } catch (err) {
    return errorToResponse(err);
  }
}
