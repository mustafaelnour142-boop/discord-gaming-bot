'use strict';
const { run, tx } = require('./_base');
const backup = require('./backup');

/**
 * Delete every row belonging to a guild (bot removed from the server).
 * Table discovery mirrors backup.js: every table with a guild_id column, plus
 * child tables scoped through a parent id, so new migrations are covered
 * automatically. Unlike backups, this also removes the guild's stored backups
 * and dashboard audit rows — data deletion must not leave copies behind.
 * Dashboard sessions are per-user (not guild-scoped) and global caches/meta
 * have no guild_id, so they are untouched.
 * Returns { tables, rows } counts for logging.
 */
function deleteGuildData(guildId) {
  let rows = 0;
  let tables = 0;
  tx(() => {
    for (const [t, [fk, parent]] of Object.entries(backup.CHILD_TABLES)) {
      rows += run(`DELETE FROM ${t} WHERE ${fk} IN (SELECT id FROM ${parent} WHERE guild_id = ?)`, guildId).changes;
      tables++;
    }
    for (const t of backup.guildTables()) {
      rows += run(`DELETE FROM ${t} WHERE guild_id = ?`, guildId).changes;
      tables++;
    }
    for (const t of ['backups', 'dashboard_audit']) {
      try { rows += run(`DELETE FROM ${t} WHERE guild_id = ?`, guildId).changes; tables++; } catch { /* table may not exist yet */ }
    }
  })();
  require('./settings').clearCache(guildId);
  return { tables, rows };
}

module.exports = { deleteGuildData };
