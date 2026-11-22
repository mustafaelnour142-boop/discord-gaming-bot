'use strict';
const { one, all, run, now, tx } = require('./_base');
const api = {
  create: (g, c) => tx(() => {
    const id = run('INSERT INTO clans (guild_id, name, tag, game, leader_id, description, created_at) VALUES (?,?,?,?,?,?,?)', g, c.name, c.tag, c.game, c.leaderId, c.description || null, now()).lastInsertRowid;
    run("INSERT INTO clan_members (clan_id, guild_id, user_id, role, joined_at) VALUES (?,?,?,'leader',?)", id, g, c.leaderId, now());
    return id;
  })(),
  update: (id, f) => { const k = Object.keys(f); if (k.length) run(`UPDATE clans SET ${k.map((x) => `${x} = @${x}`).join(', ')} WHERE id = @id`, { ...f, id }); },
  get: (id) => one('SELECT * FROM clans WHERE id = ?', id),
  byName: (g, name) => one('SELECT * FROM clans WHERE guild_id = ? AND (name = ? COLLATE NOCASE OR tag = ? COLLATE NOCASE)', g, name, name),
  list: (g) => all('SELECT c.*, (SELECT COUNT(*) FROM clan_members m WHERE m.clan_id = c.id) members FROM clans c WHERE guild_id = ? ORDER BY points DESC', g),
  search: (g, q) => all("SELECT id, name, tag FROM clans WHERE guild_id = ? AND (name LIKE ? OR tag LIKE ?) LIMIT 25", g, `%${q}%`, `%${q}%`),
  remove: (id) => tx(() => { run('DELETE FROM clan_members WHERE clan_id = ?', id); run('DELETE FROM clan_invites WHERE clan_id = ?', id); run('DELETE FROM clans WHERE id = ?', id); })(),
  memberClan: (g, u) => one('SELECT c.*, m.role AS member_role FROM clan_members m JOIN clans c ON c.id = m.clan_id WHERE m.guild_id = ? AND m.user_id = ?', g, u),
  members: (id) => all('SELECT * FROM clan_members WHERE clan_id = ? ORDER BY joined_at', id),
  addMember: (id, g, u, role = 'member') => run('INSERT OR IGNORE INTO clan_members (clan_id, guild_id, user_id, role, joined_at) VALUES (?,?,?,?,?)', id, g, u, role, now()),
  removeMember: (id, u) => run('DELETE FROM clan_members WHERE clan_id = ? AND user_id = ?', id, u).changes,
  setMemberRole: (id, u, role) => run('UPDATE clan_members SET role = ? WHERE clan_id = ? AND user_id = ?', role, id, u),
  invite: (id, u, by) => run('INSERT OR REPLACE INTO clan_invites (clan_id, user_id, invited_by, created_at) VALUES (?,?,?,?)', id, u, by, now()),
  getInvite: (id, u) => one('SELECT * FROM clan_invites WHERE clan_id = ? AND user_id = ?', id, u),
  deleteInvite: (id, u) => run('DELETE FROM clan_invites WHERE clan_id = ? AND user_id = ?', id, u),
  // clan wars (feature 35)
  createWar: (g, w) => run('INSERT INTO clan_wars (guild_id, clan_a, clan_b, game, format, scheduled_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', g, w.clanA, w.clanB, w.game, w.format, w.scheduledAt || null, w.createdBy, now()).lastInsertRowid,
  getWar: (id) => one('SELECT * FROM clan_wars WHERE id = ?', id),
  setWarStatus: (id, status) => run('UPDATE clan_wars SET status = ? WHERE id = ?', status, id),
  finishWar: (id, a, b, winner) => run("UPDATE clan_wars SET status = 'finished', score_a = ?, score_b = ?, winner = ? WHERE id = ?", a, b, winner, id),
  wars: (g, clanId = null, limit = 10) => clanId
    ? all('SELECT * FROM clan_wars WHERE guild_id = ? AND (clan_a = ? OR clan_b = ?) ORDER BY id DESC LIMIT ?', g, clanId, clanId, limit)
    : all('SELECT * FROM clan_wars WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  addPoints: (id, pts, win) => run(`UPDATE clans SET points = MAX(0, points + ?), ${win ? 'wins = wins + 1' : 'losses = losses + 1'} WHERE id = ?`, pts, id),
};
module.exports = api;
