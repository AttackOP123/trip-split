/**
 * Database connection adapters (PostgreSQL via pg or zero-config SQLite via node:sqlite).
 */

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_LIMITS } from '../shared/constants.js';
import { ConflictError } from './errors.js';
import * as rowMappers from './row-mappers.js';

export { ConflictError };
export const {
  mapExpenseRow,
  mapMemberRow,
  mapPlannerItemRow,
  mapSettlementPaymentRow,
  mapStopRow,
  mapTripRow,
  mapUserRow
} = rowMappers;

/**
 * Replaces positional `$N` placeholders with `?` for SQLite compatibility.
 * @param {string} sql
 * @returns {string}
 */
export function toSqliteSql(sql) {
  return sql.replace(/\$(\d+)/g, '?');
}

function bindSqliteParams(sql, params) {
  const ordered = [];
  const transformed = sql.replace(/\$(\d+)/g, (_, numStr) => {
    ordered.push(params[Number(numStr) - 1]);
    return '?';
  });
  return { sql: transformed, params: ordered };
}

function buildPgPoolConfig(pgUrl) {
  const isLocal = pgUrl.includes('localhost') || pgUrl.includes('127.0.0.1');
  let cleanUrl = pgUrl;
  let ssl = isLocal ? false : { rejectUnauthorized: false };
  try {
    const parsed = new URL(pgUrl);
    const mode = parsed.searchParams.get('sslmode');
    if (mode === 'disable') {
      ssl = false;
    } else if (mode && !isLocal) {
      // Remove sslmode query param so pg-connection-string does not override ssl.rejectUnauthorized
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('uselibpqcompat');
      cleanUrl = parsed.toString();
    }
  } catch {
    // Keep original connection string if URL parsing fails
  }
  return {
    connectionString: cleanUrl,
    ssl,
    max: process.env.NETLIFY ? DB_LIMITS.PG_POOL_MAX_SERVERLESS : DB_LIMITS.PG_POOL_MAX_LOCAL,
    idleTimeoutMillis: DB_LIMITS.PG_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: DB_LIMITS.PG_CONNECT_TIMEOUT_MS
  };
}

/**
 * Creates a lazy-pooled PostgreSQL database adapter for production/Supabase connections.
 * @param {string} pgUrl
 * @returns {object}
 */
export function createPostgresAdapter(pgUrl) {
  let poolPromise = null;
  const getPool = async () => {
    if (!poolPromise) {
      poolPromise = import('pg').then(({ default: pgMod }) => {
        const pool = new pgMod.Pool(buildPgPoolConfig(pgUrl));
        pool.on('error', (err) => {
          console.error('PostgreSQL pool background error:', err?.message || err);
        });
        return pool;
      });
    }
    return poolPromise;
  };

  const runTx = async (isolationSql, fn) => {
    const pool = await getPool();
    const client = await pool.connect();
    try {
      await client.query(isolationSql);
      const result = await fn({ query: (sql, params = []) => client.query(sql, params) });
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore secondary rollback failures after primary error
      }
      throw err;
    } finally {
      client.release();
    }
  };

  return {
    kind: 'postgres',
    async query(sql, params = []) {
      const pool = await getPool();
      return pool.query(sql, params);
    },
    withTransaction(fn) {
      return runTx('BEGIN', fn);
    },
    withReadTransaction(fn) {
      return runTx('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY', fn);
    },
    async close() {
      if (poolPromise) {
        const pool = await poolPromise;
        await pool.end();
      }
    }
  };
}

/**
 * Creates a synchronous-backed SQLite adapter using Node's built-in `node:sqlite`.
 * @param {string} sqlitePath
 * @returns {object}
 */
export function createSqliteAdapter(sqlitePath) {
  if (sqlitePath !== ':memory:') {
    mkdirSync(dirname(resolve(sqlitePath)), { recursive: true });
  }
  const db = new DatabaseSync(sqlitePath === ':memory:' ? ':memory:' : resolve(sqlitePath));
  db.exec('PRAGMA foreign_keys = ON;');
  if (sqlitePath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  const execSqliteQuery = (rawSql, rawParams = []) => {
    const { sql, params } = bindSqliteParams(rawSql, rawParams);
    const stmt = db.prepare(sql);
    const trimmed = sql.trimStart().toUpperCase();
    if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
      return { rows: stmt.all(...params) };
    }
    const info = stmt.run(...params);
    return { rows: [], changes: info.changes };
  };

  return {
    kind: 'sqlite',
    async query(sql, params = []) {
      return execSqliteQuery(sql, params);
    },
    async withTransaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn({ query: async (sql, params = []) => execSqliteQuery(sql, params) });
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // Ignore secondary rollback failures after primary error
        }
        throw err;
      }
    },
    async withReadTransaction(fn) {
      return fn({ query: async (sql, params = []) => execSqliteQuery(sql, params) });
    },
    async close() {
      db.close();
    }
  };
}

/**
 * Selects and opens either a PostgreSQL pool or a local SQLite database adapter.
 * @param {{ sqlitePath?: string, connectionString?: string }} [options={}]
 * @returns {object}
 */
export function createDatabaseAdapter(options = {}) {
  // Explicit sqlitePath forces SQLite even when DATABASE_URL is configured in the environment.
  const pgUrl = options.sqlitePath
    ? (options.connectionString || '')
    : (options.connectionString ??
        process.env.DATABASE_URL ??
        process.env.SUPABASE_DB_URL ??
        process.env.NETLIFY_DB_URL ??
        '');
  if (pgUrl) return createPostgresAdapter(pgUrl);

  const sqlitePath = options.sqlitePath || process.env.SQLITE_PATH || '.data/tripsplit.db';
  return createSqliteAdapter(sqlitePath);
}
