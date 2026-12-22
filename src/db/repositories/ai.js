'use strict';
const { one, all, run, tx, now, parse } = require('./_base');

/** AI intelligence data (see migration 012). Everything here is bounded: prune() enforces retention and row caps. */
const DAY = 86_400_000;
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));

const kb = {
  list: (g) => all('SELECT * FROM ai_kb WHERE guild_id = ? ORDER BY id DESC', g),
  get: (g, id) => one('SELECT * FROM ai_kb WHERE guild_id = ? AND id = ?', g, id),
  count: (g) => one('SELECT COUNT(*) n FROM ai_kb WHERE guild_id = ?', g).n,
  add: (g, { title, content, tags = null, source = 'manual' }, by = null) => run('INSERT INTO ai_kb (guild_id, title, content, tags, source, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', g, clip(title, 120), clip(content, 20000), clip(tags, 200), source, by, now(), now()).lastInsertRowid,
  update: (g, id, { title, content, tags = null }) => run('UPDATE ai_kb SET title = ?, content = ?, tags = ?, updated_at = ? WHERE guild_id = ? AND id = ?', clip(title, 120), clip(content, 20000), clip(tags, 200), now(), g, id).changes,
  remove: (g, id) => run('DELETE FROM ai_kb WHERE guild_id = ? AND id = ?', g, id).changes,
};

const chunks = {
  list: (g, source = null) => (source ? all('SELECT * FROM ai_chunks WHERE guild_id = ? AND source = ?', g, source) : all('SELECT * FROM ai_chunks WHERE guild_id = ?', g)),
  /** Replace all chunks of one source (keeps embeddings of unchanged texts by hash). rows: [{ ref, title, text, hash, embedding }] */
  replaceSource: (g, source, rows) => tx(() => {
    run('DELETE FROM ai_chunks WHERE guild_id = ? AND source = ?', g, source);
    for (const r of rows) run('INSERT INTO ai_chunks (guild_id, source, ref, title, text, hash, embedding, updated_at) VALUES (?,?,?,?,?,?,?,?)', g, source, clip(r.ref, 100), clip(r.title, 160), clip(r.text, 4000), r.hash, r.embedding ? JSON.stringify(r.embedding) : null, now());
  })(),
  stats: (g) => all('SELECT source, COUNT(*) n, SUM(embedding IS NOT NULL) embedded, MAX(updated_at) updated_at FROM ai_chunks WHERE guild_id = ? GROUP BY source', g),
  clear: (g) => run('DELETE FROM ai_chunks WHERE guild_id = ?', g).changes,
};

const memory = {
  /** The last n exchanges of a scope younger than ttlMs (null ttl = no age cutoff), oldest first. */
  recent: (g, scope, n, ttlMs, at = now()) => (ttlMs == null
    ? all('SELECT q, a, at FROM ai_memory WHERE guild_id = ? AND scope = ? ORDER BY id DESC LIMIT ?', g, scope, n)
    : all('SELECT q, a, at FROM ai_memory WHERE guild_id = ? AND scope = ? AND at > ? ORDER BY id DESC LIMIT ?', g, scope, at - ttlMs, n)).reverse(),
  add: (g, scope, userId, q, a, keep = 6) => {
    run('INSERT INTO ai_memory (guild_id, scope, user_id, q, a, at) VALUES (?,?,?,?,?,?)', g, scope, userId, clip(q, 700), clip(a, 1500), now());
    run('DELETE FROM ai_memory WHERE guild_id = ? AND scope = ? AND id NOT IN (SELECT id FROM ai_memory WHERE guild_id = ? AND scope = ? ORDER BY id DESC LIMIT ?)', g, scope, g, scope, keep);
  },
  scopes: (g, limit = 100) => all('SELECT scope, user_id, COUNT(*) n, MAX(at) last_at FROM ai_memory WHERE guild_id = ? GROUP BY scope ORDER BY last_at DESC LIMIT ?', g, limit),
  clearScope: (g, scope) => run('DELETE FROM ai_memory WHERE guild_id = ? AND scope = ?', g, scope).changes,
  clearUser: (g, userId) => run('DELETE FROM ai_memory WHERE guild_id = ? AND user_id = ?', g, userId).changes,
  clearAll: (g) => run('DELETE FROM ai_memory WHERE guild_id = ?', g).changes,
  count: (g) => one('SELECT COUNT(*) n FROM ai_memory WHERE guild_id = ?', g).n,
};

const audit = {
  add: (g, userId, tool, args, allowed, note = null) => run('INSERT INTO ai_audit (guild_id, user_id, tool, args, allowed, note, at) VALUES (?,?,?,?,?,?,?)', g, userId, tool, clip(typeof args === 'string' ? args : JSON.stringify(args || {}), 300), allowed ? 1 : 0, clip(note, 300), now()).lastInsertRowid,
  recent: (g, limit = 50) => all('SELECT * FROM ai_audit WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  toolCounts: (g, since) => all('SELECT tool, COUNT(*) n, SUM(allowed = 0) refused FROM ai_audit WHERE guild_id = ? AND at > ? GROUP BY tool ORDER BY n DESC', g, since),
};

const feedback = {
  add: (g, userId, messageId, question, answer, rating, note = null) => run('INSERT INTO ai_feedback (guild_id, user_id, message_id, question, answer, rating, note, at) VALUES (?,?,?,?,?,?,?,?)', g, userId, messageId, clip(question, 700), clip(answer, 1500), rating, clip(note, 300), now()).lastInsertRowid,
  byUserMessage: (g, userId, messageId) => one('SELECT * FROM ai_feedback WHERE guild_id = ? AND user_id = ? AND message_id = ?', g, userId, messageId),
  recent: (g, limit = 50) => all('SELECT * FROM ai_feedback WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  summary: (g, since) => one('SELECT SUM(rating > 0) up, SUM(rating < 0 AND note IS NULL) down, SUM(note IS NOT NULL) reports FROM ai_feedback WHERE guild_id = ? AND at > ?', g, since) || {},
};

const gaps = {
  /** Record an unanswered / badly answered question (deduped by a normalised form). */
  hit: (g, question, norm, kind = null) => run('INSERT INTO ai_gaps (guild_id, question, norm, kind, first_at, last_at) VALUES (?,?,?,?,?,?) ON CONFLICT(guild_id, norm) DO UPDATE SET hits = hits + 1, last_at = excluded.last_at, question = excluded.question', g, clip(question, 500), clip(norm, 200), kind, now(), now()).changes,
  list: (g, status = 'open', limit = 50) => all('SELECT * FROM ai_gaps WHERE guild_id = ? AND status = ? ORDER BY hits DESC, last_at DESC LIMIT ?', g, status, limit),
  get: (g, id) => one('SELECT * FROM ai_gaps WHERE guild_id = ? AND id = ?', g, id),
  setSuggestion: (g, id, text) => run('UPDATE ai_gaps SET suggestion = ? WHERE guild_id = ? AND id = ?', clip(text, 4000), g, id).changes,
  setStatus: (g, id, status) => run('UPDATE ai_gaps SET status = ? WHERE guild_id = ? AND id = ?', status, g, id).changes,
};

const usage = {
  /** delta: { requests, answered, errors, tokensIn, tokensOut, searches, provider, kind } */
  bump: (g, day, d = {}) => tx(() => {
    const row = one('SELECT providers, kinds FROM ai_usage WHERE guild_id = ? AND day = ?', g, day);
    const providers = parse(row?.providers, {}); const kinds = parse(row?.kinds, {});
    if (d.provider) providers[d.provider] = (providers[d.provider] || 0) + 1;
    if (d.kind) kinds[d.kind] = (kinds[d.kind] || 0) + 1;
    run('INSERT INTO ai_usage (guild_id, day, requests, answered, errors, tokens_in, tokens_out, searches, providers, kinds) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(guild_id, day) DO UPDATE SET requests = requests + excluded.requests, answered = answered + excluded.answered, errors = errors + excluded.errors, tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out, searches = searches + excluded.searches, providers = excluded.providers, kinds = excluded.kinds',
      g, day, d.requests || 0, d.answered || 0, d.errors || 0, d.tokensIn || 0, d.tokensOut || 0, d.searches || 0, JSON.stringify(providers), JSON.stringify(kinds));
  })(),
  get: (g, day) => { const r = one('SELECT * FROM ai_usage WHERE guild_id = ? AND day = ?', g, day); return r ? { ...r, providers: parse(r.providers, {}), kinds: parse(r.kinds, {}) } : null; },
  range: (g, fromDay) => all('SELECT * FROM ai_usage WHERE guild_id = ? AND day >= ? ORDER BY day ASC', g, fromDay).map((r) => ({ ...r, providers: parse(r.providers, {}), kinds: parse(r.kinds, {}) })),
};

const errors = {
  add: (g, source, message) => run('INSERT INTO ai_errors (guild_id, source, message, at) VALUES (?,?,?,?)', g, clip(source, 40), clip(message, 300), now()).lastInsertRowid,
  recent: (g, limit = 30) => all('SELECT * FROM ai_errors WHERE guild_id = ? OR guild_id IS NULL ORDER BY id DESC LIMIT ?', g, limit),
};

const log = {
  add: (g, userId, question, answer, kind, model, tools) => run('INSERT INTO ai_log (guild_id, user_id, question, answer, kind, model, tools, at) VALUES (?,?,?,?,?,?,?,?)', g, userId, clip(question, 700), clip(answer, 2000), kind, model, clip(tools, 200), now()).lastInsertRowid,
  recent: (g, limit = 50) => all('SELECT * FROM ai_log WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  clear: (g) => run('DELETE FROM ai_log WHERE guild_id = ?', g).changes,
};

const searchCache = {
  get: (key, ttlMs) => { const r = one('SELECT * FROM ai_search_cache WHERE key = ?', key); return r && now() - r.at < ttlMs ? { provider: r.provider, result: parse(r.result, null), at: r.at } : null; },
  set: (key, provider, result) => run('INSERT INTO ai_search_cache (key, provider, result, at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET provider = excluded.provider, result = excluded.result, at = excluded.at', clip(key, 300), provider, JSON.stringify(result).slice(0, 60000), now()).changes,
  count: () => one('SELECT COUNT(*) n FROM ai_search_cache').n,
  clear: () => run('DELETE FROM ai_search_cache').changes,
};

/** Retention: memory 7 days (or less), conversation log per setting, audit/errors/feedback 30-90 days, search cache 1 day. Returns rows removed. */
function prune({ memoryDays = 7, logDays = 7, at = now() } = {}) {
  let n = 0;
  // «مساعد-الإدارة» channel memory (scope aiadmin:*) is permanent by design; row count is
  // bounded per channel at insert time instead of by age.
  n += run("DELETE FROM ai_memory WHERE at < ? AND scope NOT LIKE 'aiadmin:%'", at - memoryDays * DAY).changes;
  n += run('DELETE FROM ai_log WHERE at < ?', at - logDays * DAY).changes;
  n += run('DELETE FROM ai_audit WHERE at < ?', at - 30 * DAY).changes;
  n += run('DELETE FROM ai_errors WHERE at < ?', at - 14 * DAY).changes;
  n += run('DELETE FROM ai_feedback WHERE at < ?', at - 90 * DAY).changes;
  n += run('DELETE FROM ai_search_cache WHERE at < ?', at - DAY).changes;
  n += run("DELETE FROM ai_gaps WHERE status != 'open' AND last_at < ?", at - 30 * DAY).changes;
  n += run('DELETE FROM ai_usage WHERE day < ?', new Date(at - 120 * DAY).toISOString().slice(0, 10)).changes;
  return n;
}

module.exports = { kb, chunks, memory, audit, feedback, gaps, usage, errors, log, searchCache, prune };
