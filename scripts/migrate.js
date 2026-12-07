/**
 * Explicit database migration CLI script (`npm run db:migrate`).
 */

import { createDatabaseAdapter, TripRepository } from '../src/db/repository.js';
import { loadLocalEnv } from '../src/server/env.js';

async function main() {
  loadLocalEnv();
  const adapter = createDatabaseAdapter();
  const repo = new TripRepository(adapter);
  try {
    await repo.migrate();
    console.log(`Database migrations ready (${adapter.kind}).`);
  } finally {
    await adapter.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
