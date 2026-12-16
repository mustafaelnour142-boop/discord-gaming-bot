'use strict';
const { one, all, run, now } = require('./_base');

const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const OPEN = "('draft', 'pending')";
const COLS = new Set(['game', 'mode', 'rank', 'points', 'claimed_text', 'status', 'proof_url', 'proof_mime', 'ai_note', 'confidence', 'source', 'model', 'channel_id', 'message_id', 'staff_channel_id', 'staff_message_id', 'reason', 'edited_by']);

const requests = {
  add: (g, f) => Number(run(`INSERT INTO ai_rank_requests (guild_id, user_id, game, mode, rank, points, claimed_text, status, proof_url, proof_mime, ai_note, confidence, source, model, channel_id, message_id, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  g, f.userId, f.game || null, f.mode || 'role', f.rank || null, f.points ?? null, clip(f.claimedText, 500), f.status || 'draft', f.proofUrl || null, f.proofMime || null,
  clip(f.aiNote, 400), f.confidence ?? null, f.source || null, f.model || null, f.channelId || null, f.messageId || null, now(), now()).lastInsertRowid),
  get: (g, id) => one('SELECT * FROM ai_rank_requests WHERE guild_id = ? AND id = ?', g, id),
  update: (g, id, fields) => {
    const keys = Object.keys(fields).filter((k) => COLS.has(k));
    if (!keys.length) return 0;
    return run(`UPDATE ai_rank_requests SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE guild_id = ? AND id = ?`, ...keys.map((k) => fields[k]), now(), g, id).changes;
  },
  /** Open (draft or pending) requests of a member. */
  openFor: (g, userId) => all(`SELECT * FROM ai_rank_requests WHERE guild_id = ? AND user_id = ? AND status IN ${OPEN} ORDER BY id DESC`, g, userId),
  draftFor: (g, userId) => one("SELECT * FROM ai_rank_requests WHERE guild_id = ? AND user_id = ? AND status = 'draft' ORDER BY id DESC", g, userId),
  pendingFor: (g, userId, game) => one("SELECT * FROM ai_rank_requests WHERE guild_id = ? AND user_id = ? AND game = ? AND status = 'pending' ORDER BY id DESC", g, userId, game),
  /** Atomic claim: only one staff decision wins. Returns true if this call moved it out of pending. */
  claim: (g, id, status, by, reason = null) => run("UPDATE ai_rank_requests SET status = ?, handled_by = ?, handled_at = ?, reason = ?, updated_at = ? WHERE guild_id = ? AND id = ? AND status = 'pending'", status, by, now(), clip(reason, 300), now(), g, id).changes > 0,
  /** Undo a claim when applying the rank failed, so staff can try again. */
  unclaim: (g, id) => run("UPDATE ai_rank_requests SET status = 'pending', handled_by = NULL, handled_at = NULL, updated_at = ? WHERE guild_id = ? AND id = ? AND status = 'approved'", now(), g, id).changes > 0,
  setStatus: (g, id, from, to) => run('UPDATE ai_rank_requests SET status = ?, updated_at = ? WHERE guild_id = ? AND id = ? AND status = ?', to, now(), g, id, from).changes > 0,
  countSince: (g, userId, since) => one('SELECT COUNT(*) n FROM ai_rank_requests WHERE guild_id = ? AND user_id = ? AND created_at >= ?', g, userId, since).n,
  recent: (g, limit = 30) => all('SELECT * FROM ai_rank_requests WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  stats: (g, since) => all('SELECT status, COUNT(*) n FROM ai_rank_requests WHERE guild_id = ? AND created_at >= ? GROUP BY status', g, since),
  expireDrafts: (g, before) => run("UPDATE ai_rank_requests SET status = 'expired', updated_at = ? WHERE guild_id = ? AND status = 'draft' AND updated_at < ?", now(), g, before).changes,
};

module.exports = { requests };
