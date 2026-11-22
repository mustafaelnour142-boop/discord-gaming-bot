'use strict';
// Render free has an ephemeral filesystem: keep backup JSON inside the database, plus a tiny key/value table
// (used for a periodic heartbeat so an idle Turso free database is never archived for inactivity).
module.exports = {
  version: 4,
  name: 'backup payload in database + meta table',
  up: `ALTER TABLE backups ADD COLUMN data TEXT;
       CREATE TABLE IF NOT EXISTS bot_meta (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);`,
};
