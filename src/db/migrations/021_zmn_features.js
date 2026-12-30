'use strict';
// ZMN-parity features: anti-nuke watchlist, staff recruitment/applications/
// attendance, reaction roles, role snapshots, server templates, embed
// builder, adhkar log, ticket priority/rating, temp-voice password.
module.exports = { version: 21, name: 'zmn features', up: `
CREATE TABLE IF NOT EXISTS zmn_watchlist (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, added_by TEXT, reason TEXT,
  created_at INTEGER, PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS zmn_staff_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
  action TEXT NOT NULL, role_id TEXT, by_id TEXT, reason TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS zmn_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
  form TEXT, answers TEXT, status TEXT NOT NULL DEFAULT 'pending', score INTEGER,
  reviewer_id TEXT, created_at INTEGER, decided_at INTEGER);
CREATE TABLE IF NOT EXISTS zmn_attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
  clock_in INTEGER NOT NULL, clock_out INTEGER, note TEXT);
CREATE TABLE IF NOT EXISTS zmn_reaction_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL, emoji TEXT NOT NULL, role_id TEXT NOT NULL, created_at INTEGER);
CREATE TABLE IF NOT EXISTS zmn_role_snapshots (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, roles TEXT, left_at INTEGER,
  PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS zmn_server_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, name TEXT NOT NULL,
  data TEXT NOT NULL, created_by TEXT, created_at INTEGER, UNIQUE (guild_id, name));
CREATE TABLE IF NOT EXISTS zmn_embeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, name TEXT NOT NULL,
  data TEXT NOT NULL, channel_id TEXT, message_id TEXT, updated_at INTEGER,
  UNIQUE (guild_id, name));
CREATE TABLE IF NOT EXISTS zmn_adhkar_log (
  guild_id TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (guild_id, day));
ALTER TABLE tickets ADD COLUMN priority TEXT DEFAULT 'normal';
ALTER TABLE tickets ADD COLUMN rating INTEGER;
ALTER TABLE tickets ADD COLUMN last_activity INTEGER;
ALTER TABLE temp_voice ADD COLUMN password_hash TEXT;
ALTER TABLE temp_voice ADD COLUMN waiting_channel_id TEXT;` };
