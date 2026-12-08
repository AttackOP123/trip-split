/**
 * Database connection adapters (PostgreSQL via pg or zero-config SQLite via node:sqlite)
 * and SQL row mappers.
 */

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class ConflictError extends Error {
  constructor(message, latestVersion) {
    super(message);
    this.name = 'ConflictError';
    this.status = 409;
    this.latestVersion = latestVersion;
  }
}

export function toSqliteSql(sql) {
  return sql.replace(/\$(\d+)/g, '?');
}

function bindSqliteParams(sql, params) {
  const ordered = [];
  const transformed = sql.replace(/\$(\d+)/g, (_, numStr) => {
    const idx = Number(numStr) - 1;
    ordered.push(params[idx]);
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
    max: process.env.NETLIFY ? 3 : 8,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000
  };
}

/**
 * Opens either a PostgreSQL pool (when DATABASE_URL / SUPABASE_DB_URL / NETLIFY_DB_URL is present)
 * or a local SQLite database file.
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
  if (pgUrl) {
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
        const tx = {
          query: (sql, params = []) => client.query(sql, params)
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore secondary rollback errors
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

  const sqlitePath = options.sqlitePath || process.env.SQLITE_PATH || '.data/tripsplit.db';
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
        const tx = {
          query: async (sql, params = []) => execSqliteQuery(sql, params)
        };
        const result = await fn(tx);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore secondary rollback errors
        }
        throw err;
      }
    },
    async withReadTransaction(fn) {
      const tx = {
        query: async (sql, params = []) => execSqliteQuery(sql, params)
      };
      return fn(tx);
    },
    async close() {
      db.close();
    }
  };
}

export function mapTripRow(r) {
  return {
    id: r.id,
    joinCode: r.join_code,
    name: r.name,
    origin: r.origin,
    destination: r.destination,
    startDate: r.start_date,
    endDate: r.end_date,
    baseCurrency: r.base_currency,
    budgetMinor: Number(r.budget_minor || 0),
    status: r.status,
    inviteEnabled: r.invite_enabled === undefined ? true : Boolean(r.invite_enabled),
    version: Number(r.version),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closedAt: r.closed_at || null
  };
}

export function mapMemberRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    userId: r.user_id || null,
    name: r.name,
    role: r.role,
    status: r.status,
    joinedAt: r.joined_at,
    leftAt: r.left_at || null,
    tokenHash: r.token_hash,
    upiId: r.upi_id || '',
    createdAt: r.created_at
  };
}

export function mapStopRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    position: Number(r.position),
    name: r.name,
    arrivalAt: r.arrival_at || '',
    departureAt: r.departure_at || '',
    durationHours: Number(r.duration_hours || 0),
    notes: r.notes || '',
    travelModeToNext: r.travel_mode_to_next || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function parseSectionsJson(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function mapExpenseRow(r, splits) {
  return {
    id: r.id,
    tripId: r.trip_id,
    title: r.title,
    amountMinor: Number(r.amount_minor),
    originalAmountMinor: Number(r.original_amount_minor),
    originalCurrency: r.original_currency,
    exchangeRate: Number(r.exchange_rate),
    category: r.category,
    expenseDate: r.expense_date,
    paidBy: r.paid_by,
    splitType: r.split_type,
    isFixedCost: Boolean(r.is_fixed_cost),
    adminOverride: Boolean(r.admin_override),
    stopId: r.stop_id || null,
    venueName: r.venue_name || '',
    sections: parseSectionsJson(r.sections_json),
    notes: r.notes || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    splits
  };
}

export function mapPlannerItemRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    stopId: r.stop_id || null,
    kind: r.kind,
    title: r.title,
    estimatedMinor: Number(r.estimated_minor || 0),
    status: r.status,
    notes: r.notes || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

export function mapSettlementPaymentRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    fromMemberId: r.from_member_id,
    toMemberId: r.to_member_id,
    amountMinor: Number(r.amount_minor || 0),
    method: r.method || 'upi',
    note: r.note || '',
    paidAt: r.paid_at,
    createdBy: r.created_by || null,
    createdAt: r.created_at
  };
}

export function mapUserRow(r) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    upiId: r.upi_id || '',
    createdAt: r.created_at
  };
}
