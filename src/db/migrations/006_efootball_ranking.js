'use strict';
// eFootball (Konami) server ranking. Additive only: two new tables.
//  - efootball_submissions: every screenshot submitted for staff review (pending/approved/rejected)
//  - efootball_ranks: ONE current verified rank per player (replaced on every approval)
//  - efootball_links: in-game name + eFootball user ID per Discord account; an ID can belong to ONE account only (anti-cheat)
module.exports = {
  version: 6,
  name: 'efootball ranking (submissions + verified ranks)',
  up: `CREATE TABLE IF NOT EXISTS efootball_submissions (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
         division INTEGER NOT NULL, points INTEGER NOT NULL, screenshot_url TEXT,
         status TEXT NOT NULL DEFAULT 'pending', channel_id TEXT, message_id TEXT,
         created_at INTEGER, handled_by TEXT, handled_at INTEGER, reason TEXT, ingame_name TEXT, ingame_id TEXT, proof_requested_at INTEGER);
       CREATE INDEX IF NOT EXISTS idx_efb_sub_user ON efootball_submissions (guild_id, user_id, status);
       CREATE TABLE IF NOT EXISTS efootball_ranks (
         guild_id TEXT NOT NULL, user_id TEXT NOT NULL, division INTEGER NOT NULL, points INTEGER NOT NULL,
         approved_at INTEGER NOT NULL, approved_by TEXT, submission_id INTEGER, proof_channel_id TEXT, proof_message_id TEXT,
         PRIMARY KEY (guild_id, user_id));
       CREATE TABLE IF NOT EXISTS efootball_links (
         guild_id TEXT NOT NULL, user_id TEXT NOT NULL, ingame_name TEXT NOT NULL, ingame_id TEXT NOT NULL, linked_at INTEGER NOT NULL, linked_by TEXT,
         PRIMARY KEY (guild_id, user_id), UNIQUE (guild_id, ingame_id));`,
};
