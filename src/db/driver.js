'use strict';
/**
 * Database driver selection.
 *   DB_DRIVER=sqlite  (default) → better-sqlite3, a local file (the VPS / box setup)
 *   DB_DRIVER=libsql             → the `libsql` package (better-sqlite3 compatible API).
 *       With TURSO_DATABASE_URL (+ TURSO_AUTH_TOKEN) it opens an *embedded replica*: reads are served
 *       from a local file, writes go to the remote Turso primary (read-your-writes), and the remote
 *       database is the source of truth – so data survives restarts on hosts with ephemeral disks (Render free).
 *       Without a URL it simply uses a local libsql file (used by tests / offline mode).
 * If DB_DRIVER is unset but TURSO_DATABASE_URL is set, libsql is chosen automatically.
 */
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

function remoteUrl() { return (process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL || '').trim(); }
function authToken() { return (process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || '').trim(); }
function driverName() {
  const d = (process.env.DB_DRIVER || '').trim().toLowerCase();
  if (d === 'libsql' || d === 'turso') return 'libsql';
  if (d === 'sqlite' || d === 'better-sqlite3') return 'sqlite';
  return remoteUrl() ? 'libsql' : 'sqlite';
}

const NAMED = /(?<![\w'"])[@:$]([A-Za-z_][A-Za-z0-9_]*)/g;

/**
 * Makes libsql statements behave exactly like better-sqlite3 for the repositories:
 *  - libsql's embedded replica aborts the whole process (native panic) when a write delegated to the remote
 *    primary uses *named* parameters (`@name` + object) → statements are rewritten to positional `?`
 *    placeholders and object arguments are mapped to arrays.
 *  - libsql's `get()` adds an enumerable `_metadata` key to every row, ignores `pluck()`, and pins the replica's
 *    read snapshot (see below) → emulated with iterate().
 *  - upper-cased column names coming from the remote schema → normalised to lower case.
 */
function wrapNamedParams(conn) {
  const prepare = conn.prepare.bind(conn);
  const cache = new Map();
  // The libSQL server re-serialises CREATE TABLE statements and upper-cases keyword-like column names
  // (e.g. `key` → `KEY`). Every column/alias in this project is lower snake_case, so row keys are normalised.
  const clean = (row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
    const keys = Object.keys(row);
    if (!keys.some((k) => k === '_metadata' || /[A-Z]/.test(k))) return row;
    const out = {};
    for (const k of keys) if (k !== '_metadata') { const l = k.toLowerCase(); if (!(l in out)) out[l] = row[k]; }
    return out;
  };
  conn.prepare = function patchedPrepare(sql, ...rest) {
    if (rest.length || typeof sql !== 'string') return prepare(sql, ...rest); // internal use (pragma)
    let entry = cache.get(sql);
    if (!entry) {
      const names = [];
      const text = /[@:$][A-Za-z_]/.test(sql) ? sql.replace(NAMED, (_m, n) => { names.push(n); return '?'; }) : sql;
      entry = { text, names };
      if (cache.size > 500) cache.clear();
      cache.set(sql, entry);
    }
    const stmt = prepare(entry.text);
    let plucked = false;
    const map = (args) => {
      if (entry.names.length && args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && !Buffer.isBuffer(args[0])) {
        const o = args[0];
        return entry.names.map((n) => (o[n] === undefined ? null : o[n]));
      }
      return args;
    };
    const first = (row) => {
      if (row == null) return undefined;
      const k = Object.keys(row)[0];
      return k === undefined ? undefined : row[k];
    };
    const wrapper = Object.create(stmt);
    wrapper.run = (...a) => stmt.run(...map(a));
    // libsql's get() leaves the statement un-reset, which keeps a read transaction open and pins the replica to
    // an old snapshot (later writes become invisible). Reading the first row through iterate() and returning
    // early finalises the statement, so read-your-writes keeps working.
    wrapper.get = (...a) => {
      let r;
      for (const row of stmt.iterate(...map(a))) { r = row; break; }
      r = clean(r);
      return plucked ? first(r) : r;
    };
    wrapper.all = (...a) => { const rows = stmt.all(...map(a)).map(clean); return plucked ? rows.map(first) : rows; };
    if (typeof stmt.iterate === 'function') wrapper.iterate = function* iterate(...a) { for (const r of stmt.iterate(...map(a))) yield plucked ? first(clean(r)) : clean(r); };
    wrapper.pluck = (on = true) => { plucked = on !== false; return wrapper; };
    for (const m of ['raw', 'expand', 'safeIntegers']) if (typeof stmt[m] === 'function') wrapper[m] = (...a) => { stmt[m](...a); return wrapper; };
    return wrapper;
  };
  const pragma = conn.pragma.bind(conn);
  conn.pragma = (source, options = {}) => {
    const rows = pragma(source).map(clean);
    if (options && options.simple) return first0(rows[0]);
    return rows;
  };
  return conn;
}
const first0 = (row) => (row == null ? undefined : row[Object.keys(row)[0]]);

/** Open a connection for the configured driver. Returns { conn, driver, replica }. */
function open(file) {
  const driver = driverName();
  if (driver === 'sqlite') {
    const Database = require('better-sqlite3');
    const conn = new Database(file);
    conn.pragma('journal_mode = WAL');
    conn.pragma('foreign_keys = ON');
    conn.pragma('busy_timeout = 5000');
    return { conn, driver, replica: false };
  }

  const Database = require('libsql');
  const url = remoteUrl();
  if (!url) {
    const conn = wrapNamedParams(new Database(file));
    try { conn.pragma('journal_mode = WAL'); } catch { /* not supported in this mode */ }
    conn.pragma('foreign_keys = ON');
    try { conn.pragma('busy_timeout = 5000'); } catch { /* ignore */ }
    return { conn, driver, replica: false };
  }
  // Embedded replica: needs a real file (':memory:' is not allowed) – use a per-process temp file.
  let replicaFile = file;
  if (!file || file === ':memory:') replicaFile = path.join(os.tmpdir(), `gbot-replica-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
  const opts = { syncUrl: url, readYourWrites: true };
  const token = authToken();
  if (token) opts.authToken = token;
  const period = Number(process.env.TURSO_SYNC_PERIOD || 0);
  if (period > 0) opts.syncPeriod = period;
  const conn = wrapNamedParams(new Database(replicaFile, opts));
  conn.sync(); // pull the latest remote state before anything reads it
  try { conn.pragma('foreign_keys = ON'); } catch { /* ignore */ }
  return { conn, driver, replica: true, replicaFile };
}

module.exports = { open, driverName, remoteUrl, wrapNamedParams };
