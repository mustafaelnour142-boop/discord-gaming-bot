'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, all, run, now, tx } = require('./_base');
const config = require('../../config');

// Guild-scoped tables are derived from the live schema (every table with a guild_id column),
// so new migrations are backed up automatically instead of silently missing from the list.
// Excluded on purpose: the backups table itself, dashboard sessions/audit (restoring must not
// rewrite the audit trail), and global caches/meta (no guild_id, listed for clarity).
const EXCLUDED_TABLES = new Set(['backups', 'dashboard_sessions', 'dashboard_audit', 'schema_migrations', 'bot_meta', 'news_seen', 'ai_search_cache']);
// Child tables scoped through a parent id (no guild_id column of their own)
const CHILD_TABLES = {
  clan_invites: ['clan_id', 'clans'], tournament_participants: ['tournament_id', 'tournaments'], tournament_matches: ['tournament_id', 'tournaments'],
  giveaway_entries: ['giveaway_id', 'giveaways'], poll_votes: ['poll_id', 'polls'], potw_votes: ['potw_id', 'potw'], event_participants: ['event_id', 'events'],
  kill_race_members: ['race_id', 'kill_races'], kill_race_subs: ['race_id', 'kill_races'],
};

function guildTables() {
  const names = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name);
  return names.filter((t) => !EXCLUDED_TABLES.has(t) && !(t in CHILD_TABLES)
    && db().prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'guild_id'));
}

function schemaVersion() {
  try { return db().prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v ?? null; } catch { return null; }
}

const checksumOf = (tables) => crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');

function exportGuild(guildId) {
  const tables = {};
  for (const t of guildTables()) tables[t] = all(`SELECT * FROM ${t} WHERE guild_id = ?`, guildId);
  for (const [t, [fk, parent]] of Object.entries(CHILD_TABLES)) tables[t] = all(`SELECT * FROM ${t} WHERE ${fk} IN (SELECT id FROM ${parent} WHERE guild_id = ?)`, guildId);
  return {
    format: 'discord-gaming-bot-backup', version: 2, schemaVersion: schemaVersion(),
    guildId, createdAt: new Date().toISOString(), tables, checksum: checksumOf(tables),
  };
}

function validate(data) {
  if (!data || data.format !== 'discord-gaming-bot-backup' || typeof data.tables !== 'object' || data.tables === null) return false;
  if (data.version !== undefined && ![1, 2].includes(data.version)) return false;
  // v2 backups carry a checksum; v1 backups (no checksum) stay restorable.
  if (data.checksum !== undefined && data.checksum !== checksumOf(data.tables)) return false;
  const known = new Set([...guildTables(), ...Object.keys(CHILD_TABLES)]);
  return Object.entries(data.tables).every(([t, rows]) => known.has(t) && Array.isArray(rows)
    && rows.every((row) => row && typeof row === 'object' && !Array.isArray(row)
      // rows must belong to the backup's guild and hold only scalar values
      && (row.guild_id === undefined || String(row.guild_id) === String(data.guildId))
      && Object.values(row).every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))));
}

function importGuild(guildId, data, { settingsOnly = false } = {}) {
  if (!validate(data)) throw new Error('INVALID_BACKUP');
  if (data.guildId !== guildId) throw new Error('GUILD_MISMATCH');
  const present = Object.keys(data.tables);
  const tables = settingsOnly ? ['guild_settings', 'custom_messages'].filter((t) => present.includes(t)) : present;
  tx(() => {
    for (const [t, [fk, parent]] of Object.entries(CHILD_TABLES)) if (tables.includes(t)) run(`DELETE FROM ${t} WHERE ${fk} IN (SELECT id FROM ${parent} WHERE guild_id = ?)`, guildId);
    for (const t of guildTables()) if (tables.includes(t)) run(`DELETE FROM ${t} WHERE guild_id = ?`, guildId);
    // parents before children
    const ordered = [...tables.filter((t) => !(t in CHILD_TABLES)), ...tables.filter((t) => t in CHILD_TABLES)];
    for (const t of ordered) {
      const cols = new Set(db().prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
      for (const row of data.tables[t] || []) {
        const keys = Object.keys(row).filter((k) => cols.has(k));
        if (!keys.length) continue;
        run(`INSERT OR REPLACE INTO ${t} (${keys.join(',')}) VALUES (${keys.map((k) => '@' + k).join(',')})`, Object.fromEntries(keys.map((k) => [k, row[k]])));
      }
    }
  })();
  require('./settings').clearCache(guildId);
  return tables.length;
}

/** Writes a JSON export + a full SQLite snapshot. Returns file paths. */
async function createBackup(guildId, userId) {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonFile = path.join(config.backupDir, `guild-${guildId}-${stamp}.json`);
  const payload = JSON.stringify(exportGuild(guildId), null, 2);
  fs.writeFileSync(jsonFile, payload);
  const dbFile = path.join(config.backupDir, `db-${stamp}.sqlite`);
  // Full SQLite snapshot only exists on the local better-sqlite3 driver (libsql has no backup API).
  try { if (typeof db().backup === 'function') await db().backup(dbFile); } catch { /* in-memory db or unsupported */ }
  // The JSON is also stored in the DB so it survives hosts whose disk is wiped on restart (Render free).
  run('INSERT INTO backups (guild_id, file, created_by, created_at, data) VALUES (?,?,?,?,?)', guildId, path.basename(jsonFile), userId, now(), payload);
  return { jsonFile, dbFile: fs.existsSync(dbFile) ? dbFile : null };
}

const AUTO_USER = 'auto';
const AUTO_MAX_AGE_MS = 24 * 3600_000;
const AUTO_KEEP = 7;

/**
 * Scheduled backup for one guild, stored only in the database (Turso), so it
 * survives Render restarts where the disk is wiped. No-op while the newest
 * automatic backup is younger than maxAgeMs, which makes restarts/deploys
 * safe to re-check. Keeps the newest `keep` automatic backups per guild and
 * never prunes manual ones. The payload is validated (checksum included)
 * before it is stored, so a stored auto backup is known-restorable.
 */
function autoBackupIfDue(guildId, { maxAgeMs = AUTO_MAX_AGE_MS, keep = AUTO_KEEP, nowMs = Date.now() } = {}) {
  const latest = db().prepare('SELECT created_at FROM backups WHERE guild_id = ? AND created_by = ? ORDER BY id DESC LIMIT 1').get(guildId, AUTO_USER);
  if (latest && nowMs - latest.created_at < maxAgeMs) return { created: false, file: null };
  const data = exportGuild(guildId);
  if (!validate(data)) throw new Error('AUTO_BACKUP_INVALID');
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-');
  const file = `guild-${guildId}-auto-${stamp}.json`;
  run('INSERT INTO backups (guild_id, file, created_by, created_at, data) VALUES (?,?,?,?,?)',
    guildId, file, AUTO_USER, nowMs, JSON.stringify(data));
  run(`DELETE FROM backups WHERE guild_id = ? AND created_by = ? AND id NOT IN
       (SELECT id FROM backups WHERE guild_id = ? AND created_by = ? ORDER BY id DESC LIMIT ?)`,
    guildId, AUTO_USER, guildId, AUTO_USER, keep);
  return { created: true, file };
}

function list(guildId) { return all('SELECT id, guild_id, file, created_by, created_at FROM backups WHERE guild_id = ? ORDER BY id DESC LIMIT 15', guildId); }
function readFile(name) {
  const safe = path.basename(String(name || ''));
  if (!safe) return null;
  const file = path.join(config.backupDir, safe);
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* fall through to the DB copy */ }
  const row = db().prepare('SELECT data FROM backups WHERE file = ? AND data IS NOT NULL ORDER BY id DESC LIMIT 1').get(safe);
  if (!row) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}

module.exports = { exportGuild, importGuild, validate, createBackup, autoBackupIfDue, AUTO_USER, list, readFile, guildTables, CHILD_TABLES };
