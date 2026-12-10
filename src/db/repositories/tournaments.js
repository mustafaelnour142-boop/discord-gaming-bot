'use strict';
const { one, all, run, now, tx } = require('./_base');
module.exports = {
  create: (g, t) => run('INSERT INTO tournaments (guild_id, name, game, max_players, prize, channel_id, created_by, created_at, starts_at, rules) VALUES (?,?,?,?,?,?,?,?,?,?)',
    g, t.name, t.game, t.maxPlayers, t.prize || null, t.channelId, t.createdBy, now(), t.startsAt || null, t.rules || null).lastInsertRowid,
  get: (id) => one('SELECT * FROM tournaments WHERE id = ?', id),
  list: (g, status = null) => status ? all('SELECT * FROM tournaments WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT 25', g, status) : all('SELECT * FROM tournaments WHERE guild_id = ? ORDER BY id DESC LIMIT 25', g),
  search: (g, q) => all("SELECT id, name, status FROM tournaments WHERE guild_id = ? AND name LIKE ? ORDER BY id DESC LIMIT 25", g, `%${q}%`),
  update: (id, f) => { const k = Object.keys(f); if (k.length) run(`UPDATE tournaments SET ${k.map((x) => `${x} = @${x}`).join(', ')} WHERE id = @id`, { ...f, id }); },
  participants: (id) => all('SELECT * FROM tournament_participants WHERE tournament_id = ? ORDER BY joined_at', id),
  isParticipant: (id, u) => !!one('SELECT 1 FROM tournament_participants WHERE tournament_id = ? AND user_id = ?', id, u),
  join: (id, u) => run('INSERT OR IGNORE INTO tournament_participants (tournament_id, user_id, joined_at) VALUES (?,?,?)', id, u, now()).changes,
  setSeed: (id, u, seed) => run('UPDATE tournament_participants SET seed = ? WHERE tournament_id = ? AND user_id = ?', seed, id, u).changes,
  leave: (id, u) => run('DELETE FROM tournament_participants WHERE tournament_id = ? AND user_id = ?', id, u).changes,
  insertMatches: (id, matches) => tx(() => { for (const m of matches) run('INSERT INTO tournament_matches (tournament_id, round, position, p1, p2, winner, status) VALUES (?,?,?,?,?,?,?)', id, m.round, m.position, m.p1, m.p2, m.winner || null, m.status || 'pending'); })(),
  matches: (id) => all('SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY round, position', id),
  match: (id) => one('SELECT * FROM tournament_matches WHERE id = ?', id),
  findMatch: (tid, round, position) => one('SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? AND position = ?', tid, round, position),
  setMatchResult: (mid, s1, s2, winner) => run("UPDATE tournament_matches SET score1 = ?, score2 = ?, winner = ?, status = 'done' WHERE id = ?", s1, s2, winner, mid),
  setMatchSlot: (mid, slot, userId) => run(`UPDATE tournament_matches SET ${slot === 1 ? 'p1' : 'p2'} = ? WHERE id = ?`, userId, mid),
};
