/**
 * Idempotent schema-upgrade helpers so existing SQLite and PostgreSQL databases
 * upgrade cleanly without losing data.
 */

export async function ensureUpgradeColumns(db) {
  if (db.kind === 'sqlite') {
    const tripCols = new Set((await db.query('PRAGMA table_info(trips)')).rows.map((r) => r.name));
    if (!tripCols.has('invite_enabled')) {
      await db.query('ALTER TABLE trips ADD COLUMN invite_enabled INTEGER NOT NULL DEFAULT 1');
    }
    if (tripCols.has('is_demo')) {
      await db.query('DELETE FROM trips WHERE is_demo = 1');
    }
    const memberCols = new Set((await db.query('PRAGMA table_info(members)')).rows.map((r) => r.name));
    if (!memberCols.has('user_id')) {
      await db.query('ALTER TABLE members ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL');
    }
    if (!memberCols.has('token_hash')) {
      await db.query("ALTER TABLE members ADD COLUMN token_hash TEXT NOT NULL DEFAULT ''");
    }
    const expCols = new Set((await db.query('PRAGMA table_info(expenses)')).rows.map((r) => r.name));
    if (!expCols.has('venue_name')) {
      await db.query("ALTER TABLE expenses ADD COLUMN venue_name TEXT DEFAULT ''");
    }
    if (!expCols.has('sections_json')) {
      await db.query("ALTER TABLE expenses ADD COLUMN sections_json TEXT DEFAULT '[]'");
    }
  } else {
    await db.query('ALTER TABLE trips ADD COLUMN IF NOT EXISTS invite_enabled INTEGER NOT NULL DEFAULT 1');
    await db.query('ALTER TABLE members ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id) ON DELETE SET NULL');
    await db.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS token_hash TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS venue_name TEXT DEFAULT ''");
    await db.query("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS sections_json TEXT DEFAULT '[]'");
  }
  await db.query('CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id)');
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_members_trip_user ON members(trip_id, user_id) WHERE user_id IS NOT NULL');
}
