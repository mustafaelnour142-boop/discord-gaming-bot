'use strict';
// Live-stream / upload alerts (YouTube RSS + optional Twitch Helix). Additive only: one new table.
// Duplicate protection reuses news_seen (source_key = 'stream:<platform>:<channel>').
module.exports = {
  version: 5,
  name: 'stream creators for live/upload alerts',
  up: `CREATE TABLE IF NOT EXISTS stream_creators (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, platform TEXT NOT NULL, channel_id TEXT NOT NULL,
         name TEXT, announce_channel TEXT, ping_role TEXT, added_by TEXT, created_at INTEGER,
         UNIQUE (guild_id, platform, channel_id));
       CREATE INDEX IF NOT EXISTS idx_stream_creators_platform ON stream_creators (platform, channel_id);`,
};
