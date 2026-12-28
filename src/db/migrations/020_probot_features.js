'use strict';
// ProBot-inspired features: server directory + bump/vote, Battles cards +
// seasonal pass, reputation, backgrounds/gifts/redeem codes, tags library,
// and the monthly reward timestamp.
module.exports = { version: 20, name: 'probot features', up: `
ALTER TABLE members ADD COLUMN monthly_last INTEGER;
ALTER TABLE members ADD COLUMN background TEXT;
CREATE TABLE IF NOT EXISTS server_directory (
  guild_id TEXT PRIMARY KEY, name TEXT, description TEXT, category TEXT,
  language TEXT, invite TEXT, icon TEXT, members INTEGER DEFAULT 0,
  votes INTEGER DEFAULT 0, bumps INTEGER DEFAULT 0, bump_last INTEGER,
  listed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS directory_votes (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, voted_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS reputation (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, rep INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS rep_gives (
  guild_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, day TEXT NOT NULL,
  PRIMARY KEY (guild_id, from_id, to_id, day));
CREATE TABLE IF NOT EXISTS battle_cards (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, card_id TEXT NOT NULL,
  copies INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (guild_id, user_id, card_id));
CREATE TABLE IF NOT EXISTS battle_profiles (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0, pass_xp INTEGER NOT NULL DEFAULT 0,
  pass_claimed INTEGER NOT NULL DEFAULT 0, season TEXT,
  PRIMARY KEY (guild_id, user_id));
CREATE TABLE IF NOT EXISTS backgrounds_owned (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, bg_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id, bg_id));
CREATE TABLE IF NOT EXISTS redeem_codes (
  guild_id TEXT NOT NULL, code TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0,
  uses_left INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at INTEGER,
  PRIMARY KEY (guild_id, code));
CREATE TABLE IF NOT EXISTS redeem_uses (
  guild_id TEXT NOT NULL, code TEXT NOT NULL, user_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, code, user_id));
CREATE TABLE IF NOT EXISTS tags (
  guild_id TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL,
  category TEXT, created_by TEXT, uses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, name));` };
