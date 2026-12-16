'use strict';
const { one, all, run, now } = require('./_base');

/** AI moderation + AI media data (migration 014). Bounded: prune() keeps 60 days of cases / media log, exceptions capped at 1000. */
const DAY = 86_400_000;
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));

const cases = {
  add: (c) => run(`INSERT INTO ai_mod_cases (guild_id, user_id, channel_id, message_id, content, source, model, prefilter_score, terms, violation, category, severity, confidence, rule_ref, reason, action, status, msg_key, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, c.guildId, c.userId, c.channelId || null, c.messageId || null, clip(c.content, 600), c.source, c.model || null, c.prefilterScore ?? null,
  clip((c.terms || []).join(', '), 200), c.violation == null ? null : (c.violation ? 1 : 0), c.category || null, c.severity || null, c.confidence ?? null, clip(c.ruleRef, 120), clip(c.reason, 300),
  c.action, c.status || 'open', clip(c.msgKey, 200), c.at || now()).lastInsertRowid,
  get: (g, id) => one('SELECT * FROM ai_mod_cases WHERE guild_id = ? AND id = ?', g, id),
  update: (g, id, f) => {
    const keys = Object.keys(f).filter((k) => ['status', 'warn_id', 'timed_out', 'report_channel_id', 'report_message_id', 'handled_by', 'handled_at', 'action'].includes(k));
    if (!keys.length) return 0;
    return run('UPDATE ai_mod_cases SET ' + keys.map((k) => k + ' = ?').join(', ') + ' WHERE guild_id = ? AND id = ?', ...keys.map((k) => f[k]), g, id).changes;
  },
  recent: (g, limit = 40) => all('SELECT * FROM ai_mod_cases WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  /** Gemini calls since a time (the daily budget). */
  aiCallsSince: (g, since) => one('SELECT COUNT(*) n FROM ai_mod_cases WHERE guild_id = ? AND created_at >= ? AND model IS NOT NULL', g, since).n,
  stats: (g, since) => ({
    byAction: all('SELECT action, COUNT(*) n FROM ai_mod_cases WHERE guild_id = ? AND created_at >= ? GROUP BY action', g, since),
    byStatus: all('SELECT status, COUNT(*) n FROM ai_mod_cases WHERE guild_id = ? AND created_at >= ? GROUP BY status', g, since),
    byCategory: all('SELECT category, COUNT(*) n FROM ai_mod_cases WHERE guild_id = ? AND created_at >= ? AND violation = 1 GROUP BY category ORDER BY n DESC', g, since),
    bySource: all('SELECT source, COUNT(*) n FROM ai_mod_cases WHERE guild_id = ? AND created_at >= ? GROUP BY source', g, since),
  }),
  lastForKey: (g, userId, msgKey, since) => one('SELECT * FROM ai_mod_cases WHERE guild_id = ? AND user_id = ? AND msg_key = ? AND created_at >= ? ORDER BY id DESC LIMIT 1', g, userId, msgKey, since),
};

const exceptions = {
  /** kind 'message' (value = normalized message key) or 'term' (value = wordlist term). Upsert increments hits. */
  add: (g, kind, value, sample = null, by = null) => run(`INSERT INTO ai_mod_exceptions (guild_id, kind, value, sample, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(guild_id, kind, value) DO UPDATE SET hits = hits + 1, updated_at = excluded.updated_at, sample = COALESCE(excluded.sample, sample)`, g, kind, clip(value, 200), clip(sample, 300), by, now(), now()).changes,
  hasMessage: (g, value) => Boolean(one("SELECT 1 x FROM ai_mod_exceptions WHERE guild_id = ? AND kind = 'message' AND value = ?", g, value)),
  termCounts: (g) => Object.fromEntries(all("SELECT value, hits FROM ai_mod_exceptions WHERE guild_id = ? AND kind = 'term'", g).map((r) => [r.value, r.hits])),
  examples: (g, limit = 8) => all("SELECT sample FROM ai_mod_exceptions WHERE guild_id = ? AND kind = 'message' AND sample IS NOT NULL ORDER BY updated_at DESC LIMIT ?", g, limit).map((r) => r.sample),
  list: (g, limit = 100) => all('SELECT * FROM ai_mod_exceptions WHERE guild_id = ? ORDER BY updated_at DESC LIMIT ?', g, limit),
  remove: (g, id) => run('DELETE FROM ai_mod_exceptions WHERE guild_id = ? AND id = ?', g, id).changes,
  count: (g) => one('SELECT COUNT(*) n FROM ai_mod_exceptions WHERE guild_id = ?', g).n,
};

const media = {
  add: (g, userId, kind, ok = true, model = null, note = null) => run('INSERT INTO ai_media_log (guild_id, user_id, kind, ok, model, note, at) VALUES (?,?,?,?,?,?,?)', g, userId, kind, ok ? 1 : 0, model, clip(note, 300), now()).lastInsertRowid,
  /** successful uses of one kind by one member (or the whole guild when userId is null) since a time */
  countSince: (g, userId, kind, since) => (userId
    ? one('SELECT COUNT(*) n FROM ai_media_log WHERE guild_id = ? AND user_id = ? AND kind = ? AND ok = 1 AND at >= ?', g, userId, kind, since).n
    : one('SELECT COUNT(*) n FROM ai_media_log WHERE guild_id = ? AND kind = ? AND ok = 1 AND at >= ?', g, kind, since).n),
  lastAt: (g, userId, kind) => one('SELECT MAX(at) at FROM ai_media_log WHERE guild_id = ? AND user_id = ? AND kind = ? AND ok = 1', g, userId, kind)?.at || 0,
  stats: (g, since) => all('SELECT kind, SUM(ok = 1) ok, SUM(ok = 0) failed FROM ai_media_log WHERE guild_id = ? AND at >= ? GROUP BY kind', g, since),
};

function prune({ days = 60, at = now() } = {}) {
  let n = run('DELETE FROM ai_mod_cases WHERE created_at < ?', at - days * DAY).changes;
  n += run('DELETE FROM ai_media_log WHERE at < ?', at - days * DAY).changes;
  n += run('DELETE FROM ai_mod_exceptions WHERE id NOT IN (SELECT id FROM ai_mod_exceptions ORDER BY updated_at DESC LIMIT 1000)').changes;
  return n;
}

module.exports = { cases, exceptions, media, prune };
