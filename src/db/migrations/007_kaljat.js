'use strict';
// دفتر كلجات (kalja log). Additive only: one new table.
//  - kaljat: every funny slip of the tongue caught in the server (who said it, the quote, what they meant, who caught it, the posted log message)
module.exports = {
  version: 7,
  name: 'kaljat (دفتر كلجات)',
  up: `CREATE TABLE IF NOT EXISTS kaljat (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
         quote TEXT NOT NULL, meant TEXT, added_by TEXT NOT NULL,
         channel_id TEXT, message_id TEXT, created_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_kaljat_guild_user ON kaljat (guild_id, user_id);`,
};
