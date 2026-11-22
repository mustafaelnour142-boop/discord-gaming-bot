'use strict';
module.exports = {
  version: 2,
  name: 'scheduled moderation actions (temp ban / temp mute)',
  up: `CREATE TABLE IF NOT EXISTS scheduled_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, user_id TEXT, action TEXT, run_at INTEGER, created_at INTEGER);
       CREATE INDEX IF NOT EXISTS idx_sched_run ON scheduled_actions (run_at);`,
};
