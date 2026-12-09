-- Migration 0001: Initial schema for cloud accounts and offline-first sync snapshots
-- Note: Rate limiting uses Cloudflare Workers Rate Limiting bindings (zero D1 writes).
-- Note: Expired session cleanup runs via daily Cron Trigger (no idx_sessions_exp write amp).

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_norm TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  kdf_version TEXT NOT NULL DEFAULT 'ela-v1',
  recovery_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS user_snapshots (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL DEFAULT 0,
  payload BLOB,
  payload_schema INTEGER NOT NULL DEFAULT 3,
  payload_bytes INTEGER NOT NULL DEFAULT 0,
  client_build TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
