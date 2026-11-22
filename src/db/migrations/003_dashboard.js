'use strict';
module.exports = {
  version: 3,
  name: 'web dashboard sessions + audit log',
  up: `CREATE TABLE IF NOT EXISTS dashboard_sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_dash_sess_exp ON dashboard_sessions (expires_at);
       CREATE TABLE IF NOT EXISTS dashboard_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, user_id TEXT, user_name TEXT, action TEXT, detail TEXT, created_at INTEGER);
       CREATE INDEX IF NOT EXISTS idx_dash_audit ON dashboard_audit (guild_id, id);`,
};
