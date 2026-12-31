'use strict';
const { one, all, run, now } = require('./_base');
module.exports = {
  create: (g, channelId, userId, category, subject) => run('INSERT INTO tickets (guild_id, channel_id, user_id, category, subject, created_at) VALUES (?,?,?,?,?,?)', g, channelId, userId, category, subject, now()).lastInsertRowid,
  setChannel: (id, channelId) => run('UPDATE tickets SET channel_id = ? WHERE id = ?', channelId, id),
  byChannel: (channelId) => one('SELECT * FROM tickets WHERE channel_id = ?', channelId),
  get: (id) => one('SELECT * FROM tickets WHERE id = ?', id),
  openByUser: (g, u) => all("SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? AND status = 'open'", g, u),
  openInGuild: (g) => all("SELECT * FROM tickets WHERE guild_id = ? AND status = 'open'", g),
  remove: (id) => run('DELETE FROM tickets WHERE id = ?', id),
  closeByChannel: (channelId, by) => run("UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ? WHERE channel_id = ? AND status = 'open'", now(), by, channelId),
  claim: (id, userId) => run('UPDATE tickets SET claimed_by = ? WHERE id = ?', userId, id),
  close: (id, by) => run("UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?", now(), by, id),
  // Reopening starts a fresh assistant round (reply bound / escalation dedupe reset).
  reopen: (id) => run("UPDATE tickets SET status = 'open', closed_at = NULL, closed_by = NULL, ai_replies = 0, ai_escalated_severity = NULL, ai_escalated_at = NULL, ai_staff_joined = 0, ai_last_reply_at = NULL WHERE id = ?", id),
  stats: (g) => one("SELECT COUNT(*) total, SUM(status='open') open FROM tickets WHERE guild_id = ?", g),
  // Ticket-assistant state (migration 019): reply bound, escalation dedupe, staff takeover.
  markReplied: (id) => run('UPDATE tickets SET ai_replies = COALESCE(ai_replies, 0) + 1, ai_last_reply_at = ? WHERE id = ?', now(), id),
  markEscalated: (id, severity) => run('UPDATE tickets SET ai_escalated_severity = ?, ai_escalated_at = ? WHERE id = ?', severity, now(), id),
  markStaffJoined: (id) => run('UPDATE tickets SET ai_staff_joined = 1 WHERE id = ?', id),
  // ZMN parity: priority, post-close rating, idle auto-close.
  setPriority: (id, priority) => run('UPDATE tickets SET priority = ? WHERE id = ?', priority, id),
  setRating: (id, rating) => run('UPDATE tickets SET rating = ? WHERE id = ?', rating, id),
  touch: (id) => run('UPDATE tickets SET last_activity = ? WHERE id = ?', now(), id),
  idleOpen: (g, beforeMs) => all("SELECT * FROM tickets WHERE guild_id = ? AND status = 'open' AND COALESCE(last_activity, created_at) < ?", g, beforeMs),
  ratingStats: (g) => one('SELECT COUNT(rating) rated, AVG(rating) avg FROM tickets WHERE guild_id = ? AND rating IS NOT NULL', g),
};
