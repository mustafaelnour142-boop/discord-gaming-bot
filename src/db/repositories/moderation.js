'use strict';
const { one, all, run, now } = require('./_base');
module.exports = {
  addWarn: (g, u, mod, reason) => run('INSERT INTO warns (guild_id, user_id, mod_id, reason, created_at) VALUES (?,?,?,?,?)', g, u, mod, reason, now()).lastInsertRowid,
  listWarns: (g, u) => all('SELECT * FROM warns WHERE guild_id = ? AND user_id = ? ORDER BY id DESC', g, u),
  countWarns: (g, u) => one('SELECT COUNT(*) c FROM warns WHERE guild_id = ? AND user_id = ?', g, u).c,
  removeWarn: (g, id) => run('DELETE FROM warns WHERE guild_id = ? AND id = ?', g, id).changes,
  clearWarns: (g, u) => run('DELETE FROM warns WHERE guild_id = ? AND user_id = ?', g, u).changes,
  addCase: (g, action, u, mod, reason, duration = null) => run('INSERT INTO mod_cases (guild_id, action, user_id, mod_id, reason, duration, created_at) VALUES (?,?,?,?,?,?,?)', g, action, u, mod, reason, duration, now()).lastInsertRowid,
  recentCases: (g, limit = 30) => all('SELECT * FROM mod_cases WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  recentWarns: (g, limit = 50) => all('SELECT * FROM warns WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  warnCounts: (g, limit = 20) => all('SELECT user_id, COUNT(*) c FROM warns WHERE guild_id = ? GROUP BY user_id ORDER BY c DESC LIMIT ?', g, limit),
  listCases: (g, u, limit = 15) => all('SELECT * FROM mod_cases WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?', g, u, limit),
  // scheduled actions (temp ban / temp mute) — survive restarts
  schedule: (g, u, action, runAt) => run('INSERT INTO scheduled_actions (guild_id, user_id, action, run_at, created_at) VALUES (?,?,?,?,?)', g, u, action, runAt, now()),
  dueActions: (ts = now()) => all('SELECT * FROM scheduled_actions WHERE run_at <= ?', ts),
  cancelActions: (g, u, action) => run('DELETE FROM scheduled_actions WHERE guild_id = ? AND user_id = ? AND action = ?', g, u, action),
  doneAction: (id) => run('DELETE FROM scheduled_actions WHERE id = ?', id),
  // reports (feature 26)
  addReport: (r) => run('INSERT INTO reports (guild_id, reporter_id, target_id, reason, evidence, created_at) VALUES (?,?,?,?,?,?)', r.guildId, r.reporterId, r.targetId, r.reason, r.evidence, now()).lastInsertRowid,
  getReport: (id) => one('SELECT * FROM reports WHERE id = ?', id),
  updateReport: (id, f) => run('UPDATE reports SET status = COALESCE(@status, status), handled_by = COALESCE(@handled_by, handled_by), channel_id = COALESCE(@channel_id, channel_id), message_id = COALESCE(@message_id, message_id), handled_at = COALESCE(@handled_at, handled_at) WHERE id = @id',
    { status: null, handled_by: null, channel_id: null, message_id: null, handled_at: null, ...f, id }),
  listReports: (g, status = 'pending') => all('SELECT * FROM reports WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT 20', g, status),
  recentReportBy: (g, reporter, target, since) => one('SELECT * FROM reports WHERE guild_id = ? AND reporter_id = ? AND target_id = ? AND created_at > ?', g, reporter, target, since),
};
