'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { db, all, run, now, tx } = require('./_base');
const config = require('../../config');

// Tables scoped directly by guild_id
const GUILD_TABLES = ['guild_settings', 'custom_messages', 'members', 'game_links', 'warns', 'mod_cases', 'tickets', 'level_roles', 'shop_items', 'inventory',
  'clans', 'clan_members', 'clan_wars', 'tournaments', 'matches', 'lfg_posts', 'availability', 'custom_challenges', 'challenge_progress', 'potw', 'potw_nominations',
  'reports', 'giveaways', 'polls', 'autopin_rules', 'events', 'temp_voice', 'command_stats', 'game_activity', 'activity_daily', 'scheduled_actions', 'stream_creators', 'efootball_submissions', 'efootball_ranks', 'efootball_links'];
// Child tables scoped through a parent id
const CHILD_TABLES = {
  clan_invites: ['clan_id', 'clans'], tournament_participants: ['tournament_id', 'tournaments'], tournament_matches: ['tournament_id', 'tournaments'],
  giveaway_entries: ['giveaway_id', 'giveaways'], poll_votes: ['poll_id', 'polls'], potw_votes: ['potw_id', 'potw'], event_participants: ['event_id', 'events'],
};

function exportGuild(guildId) {
  const data = { format: 'discord-gaming-bot-backup', version: 1, guildId, createdAt: new Date().toISOString(), tables: {} };
  for (const t of GUILD_TABLES) data.tables[t] = all(`SELECT * FROM ${t} WHERE guild_id = ?`, guildId);
  for (const [t, [fk, parent]] of Object.entries(CHILD_TABLES)) data.tables[t] = all(`SELECT * FROM ${t} WHERE ${fk} IN (SELECT id FROM ${parent} WHERE guild_id = ?)`, guildId);
  return data;
}

function validate(data) {
  if (!data || data.format !== 'discord-gaming-bot-backup' || typeof data.tables !== 'object') return false;
  const known = new Set([...GUILD_TABLES, ...Object.keys(CHILD_TABLES)]);
  return Object.keys(data.tables).every((t) => known.has(t) && Array.isArray(data.tables[t]));
}

function importGuild(guildId, data, { settingsOnly = false } = {}) {
  if (!validate(data)) throw new Error('INVALID_BACKUP');
  if (data.guildId !== guildId) throw new Error('GUILD_MISMATCH');
  const tables = settingsOnly ? ['guild_settings', 'custom_messages'] : Object.keys(data.tables);
  tx(() => {
    for (const [t, [fk, parent]] of Object.entries(CHILD_TABLES)) if (tables.includes(t)) run(`DELETE FROM ${t} WHERE ${fk} IN (SELECT id FROM ${parent} WHERE guild_id = ?)`, guildId);
    for (const t of GUILD_TABLES) if (tables.includes(t)) run(`DELETE FROM ${t} WHERE guild_id = ?`, guildId);
    for (const t of tables) {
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

module.exports = { exportGuild, importGuild, validate, createBackup, list, readFile, GUILD_TABLES, CHILD_TABLES };
