'use strict';
const { one, all, run, now } = require('./_base');

/** دفتر كلجات: funny slips recorded per guild. */
module.exports = {
  add: (g, f) => Number(run('INSERT INTO kaljat (guild_id, user_id, quote, meant, added_by, created_at) VALUES (?,?,?,?,?,?)',
    g, f.userId, f.quote, f.meant || null, f.addedBy, now()).lastInsertRowid),
  setMessage: (id, channelId, messageId) => run('UPDATE kaljat SET channel_id = ?, message_id = ? WHERE id = ?', channelId || null, messageId || null, id).changes,
  get: (g, id) => one('SELECT * FROM kaljat WHERE guild_id = ? AND id = ?', g, id),
  remove: (g, id) => run('DELETE FROM kaljat WHERE guild_id = ? AND id = ?', g, id).changes,
  /** Latest entries, newest first. Optionally filtered to one member. */
  latest: (g, { userId = null, limit = 10 } = {}) => (userId
    ? all('SELECT * FROM kaljat WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?', g, userId, limit)
    : all('SELECT * FROM kaljat WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit)),
  countFor: (g, userId) => one('SELECT COUNT(*) AS n FROM kaljat WHERE guild_id = ? AND user_id = ?', g, userId).n,
  count: (g) => one('SELECT COUNT(*) AS n FROM kaljat WHERE guild_id = ?', g).n,
  /** Members ranked by number of kaljat (most first; ties → whoever reached it first). */
  top: (g, limit = 10) => all('SELECT user_id, COUNT(*) AS n, MAX(id) AS last_id FROM kaljat WHERE guild_id = ? GROUP BY user_id ORDER BY n DESC, last_id ASC LIMIT ?', g, limit),
};
