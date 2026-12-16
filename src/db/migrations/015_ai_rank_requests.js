'use strict';
// AI rank requests. Additive only: one new table.
//  - ai_rank_requests: a member asks the AI (in natural language) to set their rank in a game. status:
//      draft     → the AI is still asking a follow-up (game / rank / proof / points missing), expires after a while
//      pending   → posted to the staff channel with Approve / Reject / Edit buttons
//      approved | rejected → handled by a staff member (handled_by), rank applied only on approval
//      cancelled | expired → closed without a staff decision
//    Doubles as the per-member daily counter. Every step is also written to ai_audit.
module.exports = {
  version: 15,
  name: 'ai rank requests',
  up: `CREATE TABLE IF NOT EXISTS ai_rank_requests (
         id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, game TEXT, mode TEXT NOT NULL DEFAULT 'role',
         rank TEXT, points INTEGER, claimed_text TEXT, status TEXT NOT NULL DEFAULT 'draft', proof_url TEXT, proof_mime TEXT,
         ai_note TEXT, confidence REAL, source TEXT, model TEXT, channel_id TEXT, message_id TEXT,
         staff_channel_id TEXT, staff_message_id TEXT, handled_by TEXT, handled_at INTEGER, reason TEXT, edited_by TEXT,
         created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
       CREATE INDEX IF NOT EXISTS idx_ai_rank_requests_user ON ai_rank_requests (guild_id, user_id, status);
       CREATE INDEX IF NOT EXISTS idx_ai_rank_requests_time ON ai_rank_requests (guild_id, created_at);`,
};
