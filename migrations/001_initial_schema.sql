-- TripSplit Production Relational Schema (PostgreSQL & SQLite compatible)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  upi_id TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  join_code TEXT NOT NULL UNIQUE,
  invite_enabled INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  base_currency TEXT NOT NULL DEFAULT 'INR',
  budget_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  joined_at TEXT NOT NULL,
  left_at TEXT,
  token_hash TEXT NOT NULL DEFAULT '',
  upi_id TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_members_trip ON members(trip_id);

CREATE TABLE IF NOT EXISTS stops (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  arrival_at TEXT DEFAULT '',
  departure_at TEXT DEFAULT '',
  duration_hours REAL NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  travel_mode_to_next TEXT DEFAULT '',
  created_by TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stops_trip_pos ON stops(trip_id, position);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  original_amount_minor INTEGER NOT NULL,
  original_currency TEXT NOT NULL DEFAULT 'INR',
  exchange_rate REAL NOT NULL DEFAULT 1,
  category TEXT NOT NULL,
  expense_date TEXT NOT NULL,
  paid_by TEXT NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  split_type TEXT NOT NULL DEFAULT 'equal',
  is_fixed_cost INTEGER NOT NULL DEFAULT 0,
  admin_override INTEGER NOT NULL DEFAULT 0,
  stop_id TEXT REFERENCES stops(id) ON DELETE SET NULL,
  venue_name TEXT DEFAULT '',
  sections_json TEXT DEFAULT '[]',
  notes TEXT DEFAULT '',
  created_by TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expenses_trip_date ON expenses(trip_id, expense_date);

CREATE TABLE IF NOT EXISTS expense_splits (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  share_minor INTEGER NOT NULL,
  is_override INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (expense_id, member_id)
);

CREATE TABLE IF NOT EXISTS trip_items (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  stop_id TEXT REFERENCES stops(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'food',
  title TEXT NOT NULL,
  estimated_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planned',
  notes TEXT DEFAULT '',
  created_by TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trip_items_trip ON trip_items(trip_id, kind);

CREATE TABLE IF NOT EXISTS settlement_payments (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  from_member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  to_member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  amount_minor INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  note TEXT DEFAULT '',
  paid_at TEXT NOT NULL,
  created_by TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_settlement_payments_trip ON settlement_payments(trip_id, paid_at);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_trip ON activity_logs(trip_id, created_at);
