#!/usr/bin/env node
'use strict';
/**
 * Copy the local SQLite database (the box / VPS bot) into the remote Turso (libSQL) database used on Render.
 *
 *   TURSO_DATABASE_URL=libsql://<db>-<org>.turso.io TURSO_AUTH_TOKEN=... npm run migrate:remote
 *
 * Options:
 *   --from <file>   source SQLite file (default: DATABASE_PATH or data/bot.sqlite)
 *   --dry-run       only show what would be copied
 *   --force         the remote DB already has data → wipe the copied tables first, then copy
 *
 * Stop the local bot first (pm2 stop discord-gaming-bot) so nothing changes during the copy.
 * Schema migrations are applied on the remote first. Dashboard sessions are not copied (users just log in again).
 * Secrets are read from the environment and never printed.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const SKIP = new Set(['schema_migrations', 'dashboard_sessions']);

function topoSort(tables, deps) {
  const out = []; const seen = new Set(); const visiting = new Set();
  const visit = (t) => {
    if (seen.has(t) || visiting.has(t)) return;
    visiting.add(t);
    for (const d of deps.get(t) || []) if (tables.includes(d) && d !== t) visit(d);
    visiting.delete(t); seen.add(t); out.push(t);
  };
  tables.forEach(visit);
  return out;
}

async function main() {
  const config = require('../src/config');
  const from = path.resolve(opt('--from') || config.databasePath);
  const url = (process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL || '').trim();
  if (!fs.existsSync(from)) throw new Error(`source database not found: ${from}`);
  if (!url) throw new Error('TURSO_DATABASE_URL is not set (and TURSO_AUTH_TOKEN for Turso).');
  if (/^(libsql|https):\/\//.test(url) && !(process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN)) throw new Error('TURSO_AUTH_TOKEN is not set.');

  const Database = require('better-sqlite3');
  const src = new Database(from, { readonly: true, fileMustExist: true });
  const tables = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name).filter((t) => !SKIP.has(t));
  const deps = new Map(tables.map((t) => [t, src.prepare(`PRAGMA foreign_key_list(${t})`).all().map((f) => f.table)]));
  const order = topoSort(tables, deps);
  const counts = Object.fromEntries(order.map((t) => [t, src.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n]));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`📦 source: ${from}\n   ${order.length} tables, ${total} rows`);
  for (const t of order) if (counts[t]) console.log(`   - ${t}: ${counts[t]}`);
  if (flag('--dry-run')) { console.log('🔎 dry run – nothing written.'); return; }

  // Open the remote through the same driver the bot uses (embedded replica in a temp dir) – this also runs migrations.
  process.env.DB_DRIVER = 'libsql';
  const db = require('../src/db');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-'));
  const dst = db.init(path.join(tmp, 'replica.db'));
  if (!db.info().replica) throw new Error('could not open the remote database as an embedded replica');
  console.log('🌐 connected to the remote database, schema is up to date');

  const dstTables = new Set(dst.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const existing = order.filter((t) => dstTables.has(t)).reduce((a, t) => a + dst.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0);
  if (existing > 0 && !flag('--force')) {
    throw new Error(`the remote database already contains ${existing} rows. Re-run with --force to replace them.`);
  }
  if (existing > 0) {
    console.log(`🧹 --force: clearing ${existing} existing remote rows`);
    for (const t of [...order].reverse()) if (dstTables.has(t)) dst.prepare(`DELETE FROM ${t}`).run();
  }

  for (const t of order) {
    if (!dstTables.has(t)) { console.log(`   ⚠️  ${t}: not in the remote schema, skipped`); continue; }
    if (!counts[t]) continue;
    const dstCols = new Set(dst.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name.toLowerCase()));
    const cols = src.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).filter((c) => dstCols.has(c.toLowerCase()));
    const per = Math.max(1, Math.min(200, Math.floor(900 / cols.length)));
    const rows = src.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(',')} FROM ${t}`).raw().all();
    for (let i = 0; i < rows.length; i += per) {
      const chunk = rows.slice(i, i + per);
      const sql = `INSERT OR REPLACE INTO ${t} (${cols.map((c) => `"${c}"`).join(',')}) VALUES ${chunk.map(() => `(${cols.map(() => '?').join(',')})`).join(',')}`;
      dst.prepare(sql).run(...chunk.flat());
    }
    process.stdout.write(`   ✅ ${t}: ${rows.length}\n`);
  }

  // Verify from a brand-new replica, i.e. exactly what Render will see.
  db.close();
  const { open } = require('../src/db/driver');
  const check = open(path.join(tmp, 'verify.db')).conn;
  let bad = 0;
  for (const t of order) {
    if (!dstTables.has(t)) continue;
    const n = check.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
    if (n !== counts[t]) { bad++; console.log(`   ❌ ${t}: remote ${n} ≠ local ${counts[t]}`); }
  }
  check.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  src.close();
  if (bad) throw new Error(`${bad} table(s) differ after the copy`);
  console.log(`🎉 done – ${total} rows copied and verified on the remote database.`);
}

main().catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });
