'use strict';
const { one, all, run, now } = require('./_base');

/** eFootball ranking: review submissions + one verified rank per player. */
module.exports = {
  // ---- submissions ----
  addSubmission: (g, f) => Number(run('INSERT INTO efootball_submissions (guild_id, user_id, division, points, screenshot_url, status, created_at, ingame_name, ingame_id) VALUES (?,?,?,?,?,?,?,?,?)',
    g, f.userId, f.division, f.points, f.screenshotUrl || null, 'pending', now(), f.ingameName || null, f.ingameId || null).lastInsertRowid),
  markProofRequested: (id) => run("UPDATE efootball_submissions SET proof_requested_at = ? WHERE id = ? AND status = 'pending'", now(), id).changes,
  setSubmissionMessage: (id, channelId, messageId) => run('UPDATE efootball_submissions SET channel_id = ?, message_id = ? WHERE id = ?', channelId, messageId, id),
  deleteSubmission: (id) => run('DELETE FROM efootball_submissions WHERE id = ?', id).changes,
  submission: (id) => one('SELECT * FROM efootball_submissions WHERE id = ?', id),
  pendingFor: (g, userId) => one("SELECT * FROM efootball_submissions WHERE guild_id = ? AND user_id = ? AND status = 'pending' ORDER BY id DESC", g, userId),
  /** Atomically move a pending submission to approved/rejected. Returns 1 only for the first staff member who clicks. */
  handle: (id, status, by, reason) => run("UPDATE efootball_submissions SET status = ?, handled_by = ?, handled_at = ?, reason = ? WHERE id = ? AND status = 'pending'", status, by, now(), reason || null, id).changes,
  pendingList: (g) => all("SELECT * FROM efootball_submissions WHERE guild_id = ? AND status = 'pending' ORDER BY id", g),
  // ---- account links (one eFootball ID ↔ one Discord account) ----
  getLink: (g, userId) => one('SELECT * FROM efootball_links WHERE guild_id = ? AND user_id = ?', g, userId),
  linkByGameId: (g, ingameId) => one('SELECT * FROM efootball_links WHERE guild_id = ? AND ingame_id = ?', g, ingameId),
  /** Insert a link. Returns false if the ID or the Discord account is already linked (unique constraints). */
  addLink: (g, f) => { try { run('INSERT INTO efootball_links (guild_id, user_id, ingame_name, ingame_id, linked_at, linked_by) VALUES (?,?,?,?,?,?)', g, f.userId, f.ingameName, f.ingameId, now(), f.linkedBy || f.userId); return true; } catch (e) { if (/UNIQUE|constraint/i.test(String(e.message))) return false; throw e; } },
  removeLink: (g, userId) => run('DELETE FROM efootball_links WHERE guild_id = ? AND user_id = ?', g, userId).changes,
  // ---- verified ranks ----
  /** Replace the player's current verified rank. */
  setRank: (g, f) => run(`INSERT INTO efootball_ranks (guild_id, user_id, division, points, approved_at, approved_by, submission_id, proof_channel_id, proof_message_id) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET division = excluded.division, points = excluded.points, approved_at = excluded.approved_at, approved_by = excluded.approved_by,
      submission_id = excluded.submission_id, proof_channel_id = excluded.proof_channel_id, proof_message_id = excluded.proof_message_id`,
  g, f.userId, f.division, f.points, f.approvedAt || now(), f.approvedBy || null, f.submissionId || null, f.proofChannelId || null, f.proofMessageId || null).changes,
  getRank: (g, userId) => one('SELECT * FROM efootball_ranks WHERE guild_id = ? AND user_id = ?', g, userId),
  removeRank: (g, userId) => run('DELETE FROM efootball_ranks WHERE guild_id = ? AND user_id = ?', g, userId).changes,
  ranks: (g) => all('SELECT * FROM efootball_ranks WHERE guild_id = ?', g),
};
