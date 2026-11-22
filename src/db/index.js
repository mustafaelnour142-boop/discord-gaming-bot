'use strict';
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const migrations = require('./migrations');
const logger = require('../utils/logger');
const driver = require('./driver');

let db = null;
let info = { driver: null, replica: false };
let syncTimer = null;

function migrate(conn) {
  conn.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER)');
  const applied = new Set(conn.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    conn.transaction(() => {
      conn.exec(m.up);
      conn.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, Date.now());
    })();
    logger.info(`[db] migration ${m.version} (${m.name}) applied`);
  }
}

/** Open (or return) the database connection. Pass ':memory:' in tests. Driver is chosen by DB_DRIVER (see driver.js). */
function init(file = config.databasePath) {
  if (db) return db;
  if (file && file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const opened = driver.open(file);
  db = opened.conn;
  info = { driver: opened.driver, replica: opened.replica };
  if (opened.replica) logger.info('[db] libsql embedded replica connected to the remote database (Turso)');
  else if (opened.driver === 'libsql') logger.info('[db] libsql local file mode');
  migrate(db);
  return db;
}

function get() {
  if (!db) init();
  return db;
}

/** Pull remote changes into the embedded replica (no-op for local drivers). */
function sync() {
  if (!db || !info.replica) return false;
  try { db.sync(); return true; } catch (e) { logger.warn(`[db] sync failed: ${e.message}`); return false; }
}

/** Optional periodic pull (only useful if something else also writes to the remote DB). */
function startPeriodicSync(minutes) {
  if (!info.replica || !(minutes > 0) || syncTimer) return;
  syncTimer = setInterval(sync, minutes * 60_000);
  syncTimer.unref();
}

function close() {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  if (db) { try { db.close(); } catch { /* ignore */ } db = null; }
}

module.exports = { init, get, close, sync, startPeriodicSync, info: () => ({ ...info }) };
