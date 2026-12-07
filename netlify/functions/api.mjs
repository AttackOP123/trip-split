/**
 * Netlify Functions adapter routing all `/api/*` requests through the shared TripSplit router.
 */

import { createDatabaseAdapter, TripRepository } from '../../src/db/repository.js';
import { handleApiRequest } from '../../src/api/router.js';

let cachedRepo = null;

function getRepo() {
  if (!cachedRepo) {
    const adapter = createDatabaseAdapter();
    cachedRepo = new TripRepository(adapter);
  }
  return cachedRepo;
}

export default async (req) => {
  const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || process.env.NETLIFY_DB_URL;
  if (!dbUrl && process.env.NETLIFY === 'true') {
    return new Response(
      JSON.stringify({
        error:
          'DATABASE_URL is not configured in Netlify Environment Variables. Add your Supabase Session/Transaction Pooler PostgreSQL URL and redeploy.'
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }
      }
    );
  }
  return handleApiRequest(req, getRepo());
};

export const config = {
  path: '/api/*'
};
