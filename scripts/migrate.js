/**
 * Explicit database migration & demo seed CLI script (`npm run db:migrate`).
 */

import { createDatabaseAdapter, TripRepository } from '../src/db/repository.js';
import { ensureDemoTripSeeded } from '../src/db/seed-demo.js';

async function main() {
  const adapter = createDatabaseAdapter();
  const repo = new TripRepository(adapter);
  try {
    await repo.migrate();
    await ensureDemoTripSeeded(repo);
    console.log(`Migrations and demo trip ready (${adapter.kind}).`);
  } finally {
    await adapter.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
