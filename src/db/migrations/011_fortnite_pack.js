'use strict';
// Fortnite pack. Additive only: new tables.
//  - fortnite_shop_posted: one row per guild + shop date (dedupe of the daily item shop post)
//  - fortnite_wishlist: cosmetics members want (item_id = cosmetic id); notified = shop entry (inDate) already DM'd about
//  - fortnite_snapshots: lifetime wins/kills/matches of linked members, the weekly leaderboard is the diff between snapshots
//  - fortnite_weekly: one row per guild + week key (posted weekly leaderboards + result JSON)
//  - kill_races / kill_race_members / kill_race_subs: /killrace (two teams, kills + screenshot, staff confirm)
//  - creative_maps: Creative map code library (/map)
module.exports = {
  version: 11,
  name: 'fortnite pack (shop, wishlist, weekly snapshots, killrace, maps)',
  up: `CREATE TABLE IF NOT EXISTS fortnite_shop_posted (
         guild_id TEXT NOT NULL, shop_date TEXT NOT NULL, hash TEXT, message_id TEXT, posted_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, shop_date));
       CREATE TABLE IF NOT EXISTS fortnite_wishlist (
         guild_id TEXT NOT NULL, user_id TEXT NOT NULL, item_id TEXT NOT NULL, item_name TEXT NOT NULL, added_at INTEGER NOT NULL, notified TEXT,
         PRIMARY KEY (guild_id, user_id, item_id));
       CREATE TABLE IF NOT EXISTS fortnite_snapshots (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
         wins INTEGER NOT NULL, kills INTEGER NOT NULL, matches INTEGER NOT NULL, taken_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_fortnite_snapshots ON fortnite_snapshots (guild_id, user_id, taken_at);
       CREATE TABLE IF NOT EXISTS fortnite_weekly (
         guild_id TEXT NOT NULL, week_key TEXT NOT NULL, posted_at INTEGER NOT NULL, result TEXT,
         PRIMARY KEY (guild_id, week_key));
       CREATE TABLE IF NOT EXISTS kill_races (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, team_a TEXT NOT NULL, team_b TEXT NOT NULL,
         reward INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', winner TEXT, created_by TEXT, created_at INTEGER NOT NULL, finished_at INTEGER);
       CREATE INDEX IF NOT EXISTS idx_kill_races_guild ON kill_races (guild_id, status);
       CREATE TABLE IF NOT EXISTS kill_race_members (
         race_id INTEGER NOT NULL, user_id TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('a','b')),
         PRIMARY KEY (race_id, user_id));
       CREATE TABLE IF NOT EXISTS kill_race_subs (
         race_id INTEGER NOT NULL, side TEXT NOT NULL CHECK (side IN ('a','b')), user_id TEXT NOT NULL, kills INTEGER NOT NULL,
         proof_url TEXT, proof_message_id TEXT, submitted_at INTEGER NOT NULL,
         PRIMARY KEY (race_id, side));
       CREATE TABLE IF NOT EXISTS creative_maps (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
         description TEXT, added_by TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (guild_id, code));
       CREATE INDEX IF NOT EXISTS idx_creative_maps_type ON creative_maps (guild_id, type);`,
};
