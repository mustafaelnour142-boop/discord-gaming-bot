'use strict';
const { one, all, run, now } = require('./_base');

/** Dedupe table for the eFHUB feed (kind = 'pack' | 'article'). posted=0 means "seeded on first run, never posted". */
module.exports = {
  /** Reserve an item before sending. true = reserved (go and post), false = already known. */
  claim: (g, kind, slug, { title = null, url = null, channelId = null, posted = 1 } = {}) => run(
    'INSERT OR IGNORE INTO efhub_posted (guild_id, kind, slug, title, url, posted, channel_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
    g, kind, slug, title, url, posted ? 1 : 0, channelId, now()).changes === 1,
  setMessage: (g, kind, slug, messageId) => run('UPDATE efhub_posted SET message_id = ? WHERE guild_id = ? AND kind = ? AND slug = ?', messageId, g, kind, slug).changes,
  setInfo: (g, kind, slug, title, url) => run('UPDATE efhub_posted SET title = ?, url = ? WHERE guild_id = ? AND kind = ? AND slug = ?', title, url, g, kind, slug).changes,
  /** Give the reservation back (sending failed → retry on the next poll). */
  release: (g, kind, slug) => run('DELETE FROM efhub_posted WHERE guild_id = ? AND kind = ? AND slug = ?', g, kind, slug).changes,
  has: (g, kind, slug) => Boolean(one('SELECT 1 AS x FROM efhub_posted WHERE guild_id = ? AND kind = ? AND slug = ?', g, kind, slug)),
  /** Rows of this kind (seeded or posted): 0 means the first run for this guild. */
  count: (g, kind) => one('SELECT COUNT(*) AS n FROM efhub_posted WHERE guild_id = ? AND kind = ?', g, kind).n,
  latest: (g, limit = 5) => all('SELECT * FROM efhub_posted WHERE guild_id = ? AND posted = 1 ORDER BY created_at DESC LIMIT ?', g, limit),
  /** Keep the table small: drop old SEEDED markers only after a long time; posted rows are kept 1 year for dedupe. */
  prune: (before) => run('DELETE FROM efhub_posted WHERE created_at < ?', before).changes,
};
