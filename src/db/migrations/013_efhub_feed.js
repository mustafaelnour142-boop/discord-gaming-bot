'use strict';
// eFHUB feed (new packs + articles auto-posted in the eFootball channel). Additive only: one dedupe table.
//  - efhub_posted: one row per guild + eFHUB URL slug. posted=0 rows are "seeded" items (known on first run, never posted).
module.exports = {
  version: 13,
  name: 'efhub feed (efhub_posted)',
  up: `CREATE TABLE IF NOT EXISTS efhub_posted (
         guild_id TEXT NOT NULL, kind TEXT NOT NULL, slug TEXT NOT NULL, title TEXT, url TEXT,
         posted INTEGER NOT NULL DEFAULT 1, channel_id TEXT, message_id TEXT, created_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, kind, slug));
       CREATE INDEX IF NOT EXISTS idx_efhub_posted_time ON efhub_posted (guild_id, kind, created_at);`,
};
