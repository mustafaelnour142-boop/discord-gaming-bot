'use strict';
const { one, all, run, now } = require('./_base');

/** Dedupe table for posted free games (one row per guild + offer). */
module.exports = {
  /** Reserve an offer before posting. true = reserved (go and post), false = already posted/reserved. */
  claim: (g, key, { titleKey, title, source, channelId = null, endTs = null }) => run(
    'INSERT OR IGNORE INTO free_games_posted (guild_id, game_key, title_key, title, source, channel_id, end_ts, posted_at) VALUES (?,?,?,?,?,?,?,?)',
    g, key, titleKey, title, source, channelId, endTs, now()).changes === 1,
  setMessage: (g, key, messageId) => run('UPDATE free_games_posted SET message_id = ? WHERE guild_id = ? AND game_key = ?', messageId, g, key).changes,
  /** Give the reservation back (posting failed → retry on the next poll). */
  release: (g, key) => run('DELETE FROM free_games_posted WHERE guild_id = ? AND game_key = ?', g, key).changes,
  has: (g, key) => Boolean(one('SELECT 1 AS x FROM free_games_posted WHERE guild_id = ? AND game_key = ?', g, key)),
  /** Was a game with this normalized title posted since `since` (ms)? Dedupes the same game across Epic API and GamerPower. */
  recentTitle: (g, titleKey, since) => Boolean(one('SELECT 1 AS x FROM free_games_posted WHERE guild_id = ? AND title_key = ? AND posted_at >= ?', g, titleKey, since)),
  latest: (g, limit = 10) => all('SELECT * FROM free_games_posted WHERE guild_id = ? ORDER BY posted_at DESC LIMIT ?', g, limit),
  count: (g) => one('SELECT COUNT(*) AS n FROM free_games_posted WHERE guild_id = ?', g).n,
  prune: (before) => run('DELETE FROM free_games_posted WHERE posted_at < ?', before).changes,
};
