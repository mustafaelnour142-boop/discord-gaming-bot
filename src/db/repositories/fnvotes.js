'use strict';
const { one, all, run, tx, now } = require('./_base');

/** Fortnite server voting: one vote per (guild, voter, category) where category is 'aim' | 'edit'. */
module.exports = {
  CATEGORIES: ['aim', 'edit'],
  /** Upsert a vote. Returns { previous, changed, isNew } — `previous` is the old target id when it was replaced by a different one. */
  vote: (g, voter, category, target) => tx(() => {
    const old = one('SELECT target_id FROM fortnite_votes WHERE guild_id = ? AND voter_id = ? AND category = ?', g, voter, category);
    if (old && old.target_id === target) return { previous: null, changed: false, isNew: false, same: true };
    run('INSERT INTO fortnite_votes (guild_id, voter_id, category, target_id, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(guild_id, voter_id, category) DO UPDATE SET target_id = excluded.target_id, updated_at = excluded.updated_at',
      g, voter, category, target, now());
    return { previous: old ? old.target_id : null, changed: Boolean(old), isNew: !old, same: false };
  })(),
  /** Votes per target, best first. Ties → whoever reached that count earliest (lowest MAX(updated_at)), then target id. */
  tally: (g, category, limit = 1000) => all(
    'SELECT target_id, COUNT(*) AS votes, MAX(updated_at) AS last_at FROM fortnite_votes WHERE guild_id = ? AND category = ? GROUP BY target_id ORDER BY votes DESC, last_at ASC, target_id ASC LIMIT ?', g, category, limit),
  /** Votes cast BY a member (one per category). */
  votesBy: (g, voter) => all('SELECT category, target_id, updated_at FROM fortnite_votes WHERE guild_id = ? AND voter_id = ?', g, voter),
  /** Votes received BY a member, per category: [{ category, votes }]. */
  votesFor: (g, target) => all('SELECT category, COUNT(*) AS votes FROM fortnite_votes WHERE guild_id = ? AND target_id = ? GROUP BY category', g, target),
  total: (g, category = null) => (category
    ? one('SELECT COUNT(*) AS n FROM fortnite_votes WHERE guild_id = ? AND category = ?', g, category).n
    : one('SELECT COUNT(*) AS n FROM fortnite_votes WHERE guild_id = ?', g).n),
  /** Clear votes for a new round (optionally one category). Returns the number of deleted votes. */
  reset: (g, category = null) => (category
    ? run('DELETE FROM fortnite_votes WHERE guild_id = ? AND category = ?', g, category).changes
    : run('DELETE FROM fortnite_votes WHERE guild_id = ?', g).changes),
  /** Remove every vote cast by or for a member (when they leave). */
  purgeUser: (g, userId) => run('DELETE FROM fortnite_votes WHERE guild_id = ? AND (voter_id = ? OR target_id = ?)', g, userId, userId).changes,
};
