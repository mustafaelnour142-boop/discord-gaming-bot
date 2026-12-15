'use strict';
// Web dashboard: server-side sessions and an audit log of changes made from the dashboard.
const { one, all, run, now, parse } = require('./_base');
module.exports = {
  getSession: (id) => { const r = one('SELECT data, expires_at FROM dashboard_sessions WHERE id = ?', id); return r && r.expires_at > now() ? parse(r.data, null) : null; },
  saveSession: (id, data, ttlMs) => run('INSERT INTO dashboard_sessions (id, data, expires_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at', id, JSON.stringify(data), now() + ttlMs),
  deleteSession: (id) => run('DELETE FROM dashboard_sessions WHERE id = ?', id),
  purgeSessions: () => run('DELETE FROM dashboard_sessions WHERE expires_at < ?', now()).changes,
  audit: (g, userId, userName, action, detail = null) => run('INSERT INTO dashboard_audit (guild_id, user_id, user_name, action, detail, created_at) VALUES (?,?,?,?,?,?)', g, userId, userName, action, detail == null ? null : String(detail).slice(0, 1000), now()),
  auditLog: (g, limit = 50) => all('SELECT * FROM dashboard_audit WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  // per-user dashboard preferences (theme, language…) — kept in the generic key/value table, no schema change
  getPrefs: (userId) => { const r = one('SELECT value FROM bot_meta WHERE key = ?', `dashprefs:${userId}`); return r ? parse(r.value, null) : null; },
  savePrefs: (userId, prefs) => run('INSERT INTO bot_meta (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', `dashprefs:${userId}`, JSON.stringify(prefs), now()),
};
