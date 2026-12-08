/**
 * Idempotent SQL migration runner for PostgreSQL and SQLite.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toSqliteSql } from './adapter.js';
import { ensureUpgradeColumns } from './schema-upgrade.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR =
  [
    resolve(HERE, '../../migrations'),
    resolve(process.cwd(), 'migrations'),
    resolve(HERE, 'migrations')
  ].find((dir) => existsSync(dir)) || resolve(HERE, '../../migrations');

/**
 * Applies all ordered `migrations/*.sql` files and idempotent column/index upgrades.
 * @param {object} db
 * @returns {Promise<void>}
 */
export async function runMigrations(db) {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const rawSql = readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8');
    const statements = rawSql
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const stmt of statements) {
      await db.query(toSqliteSql(stmt));
    }
  }
  await ensureUpgradeColumns(db);
}
