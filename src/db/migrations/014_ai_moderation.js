'use strict';
// AI moderation + AI media. Additive only: new tables, bounded by retention (repositories/aimod.js prune()).
//  - ai_mod_cases: one row per moderation decision on a suspicious message (prefilter hit): verdict, action taken, staff handling.
//                  Doubles as the audit log of every AI moderation decision and as the daily AI-call budget counter (model IS NOT NULL).
//  - ai_mod_exceptions: learned from staff "False alarm" clicks: kind 'message' (normalized message key → never flagged again)
//                       and kind 'term' (per-term false-alarm counter; non-strong terms with >= 3 lose weight).
//  - ai_media_log: image analysis / clip analysis / drawing / eFootball pre-checks per member (daily limits + dashboard stats).
module.exports = {
  version: 14,
  name: 'ai moderation (cases, exceptions) + ai media log',
  up: `CREATE TABLE IF NOT EXISTS ai_mod_cases (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, content TEXT,
         source TEXT NOT NULL, model TEXT, prefilter_score REAL, terms TEXT, violation INTEGER, category TEXT, severity TEXT, confidence REAL,
         rule_ref TEXT, reason TEXT, action TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', warn_id INTEGER, timed_out INTEGER NOT NULL DEFAULT 0,
         report_channel_id TEXT, report_message_id TEXT, handled_by TEXT, handled_at INTEGER, msg_key TEXT, created_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_mod_cases_guild ON ai_mod_cases (guild_id, id);
       CREATE INDEX IF NOT EXISTS idx_ai_mod_cases_time ON ai_mod_cases (guild_id, created_at);
       CREATE TABLE IF NOT EXISTS ai_mod_exceptions (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 1,
         sample TEXT, created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (guild_id, kind, value));
       CREATE TABLE IF NOT EXISTS ai_media_log (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT, kind TEXT NOT NULL, ok INTEGER NOT NULL DEFAULT 1, model TEXT, note TEXT, at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_media_log ON ai_media_log (guild_id, kind, at);`,
};
