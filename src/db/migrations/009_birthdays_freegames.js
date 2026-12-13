'use strict';
// Birthdays (/birthday) + free-game alerts (/freegames). Additive only: new tables.
//  - birthdays: one row per (guild, member). Day/month are public, year is optional and never shown publicly.
//    last_greeted = 'YYYY-MM-DD' (guild-timezone date) of the last congrats; gift_year = calendar year of the last coin gift (one gift per year).
//  - birthday_roles: temporary 🎂 role grants (removed after expires_at).
//  - free_games_posted: dedupe of posted free games per guild (game_key is unique per source/offer; title_key dedupes across sources).
module.exports = {
  version: 9,
  name: 'birthdays + free_games_posted',
  up: `CREATE TABLE IF NOT EXISTS birthdays (
         guild_id TEXT NOT NULL, user_id TEXT NOT NULL, day INTEGER NOT NULL, month INTEGER NOT NULL, year INTEGER,
         last_greeted TEXT, gift_year INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, user_id));
       CREATE INDEX IF NOT EXISTS idx_birthdays_date ON birthdays (guild_id, month, day);
       CREATE TABLE IF NOT EXISTS birthday_roles (
         guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT, expires_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, user_id));
       CREATE TABLE IF NOT EXISTS free_games_posted (
         guild_id TEXT NOT NULL, game_key TEXT NOT NULL, title_key TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL,
         channel_id TEXT, message_id TEXT, end_ts INTEGER, posted_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, game_key));
       CREATE INDEX IF NOT EXISTS idx_free_games_title ON free_games_posted (guild_id, title_key, posted_at);`,
};
