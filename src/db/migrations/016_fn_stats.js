'use strict';
// Fortnite career stats screenshots rated by the AI. Additive only: one new table.
//  - fn_stats_entries: one row per submitted screenshot.
//    status: counted   → approved (auto or by staff) and eligible for the leaderboard
//            pending   → flagged (low confidence / inconsistent / name mismatch / duplicate / review required) and waiting for staff
//            rejected  → staff rejected it
//            removed   → staff removed it from the leaderboard
//    active: 1 = this is the member's current entry for that mode (best or latest policy); older ones become history (active 0).
//    Every flag and decision is also written to ai_audit.
module.exports = {
  version: 16,
  name: 'fn stats rating',
  up: `CREATE TABLE IF NOT EXISTS fn_stats_entries (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'unknown',
         epic_name TEXT, linked_name TEXT, wins INTEGER, win_rate REAL, top10 INTEGER, top25 INTEGER, matches INTEGER,
         avg_elims REAL, total_elims INTEGER, level INTEGER, score REAL, tier TEXT, confidence REAL, flags TEXT,
         status TEXT NOT NULL DEFAULT 'pending', active INTEGER NOT NULL DEFAULT 0, image_hash TEXT, image_dhash TEXT,
         image_url TEXT, comment TEXT, model TEXT, channel_id TEXT, message_id TEXT, staff_channel_id TEXT, staff_message_id TEXT,
         reply_message_id TEXT, handled_by TEXT, handled_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_fn_stats_board ON fn_stats_entries (guild_id, mode, status, active);
       CREATE INDEX IF NOT EXISTS idx_fn_stats_user ON fn_stats_entries (guild_id, user_id, created_at);
       CREATE INDEX IF NOT EXISTS idx_fn_stats_hash ON fn_stats_entries (guild_id, image_hash);`,
};
