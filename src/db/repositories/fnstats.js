'use strict';
const { one, all, run, now } = require('./_base');

const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const COLS = new Set(['mode', 'epic_name', 'status', 'active', 'staff_channel_id', 'staff_message_id', 'reply_message_id', 'flags', 'score', 'tier']);

const entries = {
  add: (g, f) => Number(run(`INSERT INTO fn_stats_entries (guild_id, user_id, mode, epic_name, linked_name, wins, win_rate, top10, top25, matches, avg_elims, total_elims, level,
      score, tier, confidence, flags, status, active, image_hash, image_dhash, image_url, comment, model, channel_id, message_id, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?)`,
  g, f.userId, f.mode || 'unknown', clip(f.epicName, 60), clip(f.linkedName, 60), f.wins ?? null, f.winRate ?? null, f.top10 ?? null, f.top25 ?? null, f.matches ?? null,
  f.avgElims ?? null, f.totalElims ?? null, f.level ?? null, f.score ?? null, f.tier || null, f.confidence ?? null, JSON.stringify(f.flags || []), f.status || 'pending',
  f.imageHash || null, f.imageDhash || null, f.imageUrl || null, clip(f.comment, 300), f.model || null, f.channelId || null, f.messageId || null, now(), now()).lastInsertRowid),
  get: (g, id) => one('SELECT * FROM fn_stats_entries WHERE guild_id = ? AND id = ?', g, id),
  update: (g, id, fields) => {
    const keys = Object.keys(fields).filter((k) => COLS.has(k));
    if (!keys.length) return 0;
    return run(`UPDATE fn_stats_entries SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE guild_id = ? AND id = ?`, ...keys.map((k) => fields[k]), now(), g, id).changes;
  },
  /** Atomic staff decision: only one decision wins. */
  decide: (g, id, from, to, by) => run('UPDATE fn_stats_entries SET status = ?, handled_by = ?, handled_at = ?, updated_at = ? WHERE guild_id = ? AND id = ? AND status = ?', to, by, now(), now(), g, id, from).changes > 0,
  countSince: (g, userId, since) => one('SELECT COUNT(*) n FROM fn_stats_entries WHERE guild_id = ? AND user_id = ? AND created_at >= ?', g, userId, since).n,
  /** Earlier submissions with the same image (exact hash or near-duplicate perceptual hash candidates are filtered by the caller). */
  byHash: (g, hash) => all("SELECT * FROM fn_stats_entries WHERE guild_id = ? AND image_hash = ? AND status IN ('counted','pending') ORDER BY id", g, hash),
  withDhash: (g) => all("SELECT id, user_id, image_dhash, status FROM fn_stats_entries WHERE guild_id = ? AND image_dhash IS NOT NULL AND status IN ('counted','pending') ORDER BY id DESC LIMIT 2000", g),
  activeOf: (g, userId, mode) => one("SELECT * FROM fn_stats_entries WHERE guild_id = ? AND user_id = ? AND mode = ? AND status = 'counted' AND active = 1", g, userId, mode),
  /** Current leaderboard entries of a mode (or all modes), best score first. */
  board: (g, mode = null) => all(`SELECT * FROM fn_stats_entries WHERE guild_id = ? AND status = 'counted' AND active = 1 ${mode ? 'AND mode = ?' : ''} ORDER BY score DESC, wins DESC, id ASC`, ...(mode ? [g, mode] : [g])),
  modes: (g) => all("SELECT mode, COUNT(*) n FROM fn_stats_entries WHERE guild_id = ? AND status = 'counted' AND active = 1 GROUP BY mode ORDER BY n DESC", g),
  pending: (g, limit = 30) => all("SELECT * FROM fn_stats_entries WHERE guild_id = ? AND status = 'pending' ORDER BY id DESC LIMIT ?", g, limit),
  recent: (g, limit = 30) => all('SELECT * FROM fn_stats_entries WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
};

module.exports = { entries };
