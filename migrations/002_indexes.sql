-- TripSplit Migration 002: Additional lookup & cleanup indexes (idempotent)

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_expense_splits_member ON expense_splits(member_id);
