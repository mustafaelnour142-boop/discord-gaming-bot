'use strict';
// LFG, giveaways, polls, events, potw, autopin, temp voice, matches, challenges
const { one, all, run, now, parse } = require('./_base');

const lfg = {
  create: (p) => run('INSERT INTO lfg_posts (guild_id, channel_id, author_id, game, mode, rank, slots, members, note, mic, start_at, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    p.guildId, p.channelId, p.authorId, p.game, p.mode, p.rank, p.slots, JSON.stringify([p.authorId]), p.note, p.mic ? 1 : 0, p.startAt || null, now(), p.expiresAt).lastInsertRowid,
  get: (id) => { const r = one('SELECT * FROM lfg_posts WHERE id = ?', id); return r && { ...r, members: parse(r.members, []) }; },
  update: (id, f) => { const d = { ...f }; if (d.members) d.members = JSON.stringify(d.members); const k = Object.keys(d); run(`UPDATE lfg_posts SET ${k.map((x) => `${x} = @${x}`).join(', ')} WHERE id = @id`, { ...d, id }); },
  open: (g, game = null) => all("SELECT * FROM lfg_posts WHERE guild_id = ? AND status = 'open' AND (? IS NULL OR game = ?) ORDER BY id DESC LIMIT 25", g, game, game).map((r) => ({ ...r, members: parse(r.members, []) })),
  expired: (ts = now()) => all("SELECT * FROM lfg_posts WHERE status IN ('open','full') AND expires_at < ?", ts).map((r) => ({ ...r, members: parse(r.members, []) })),
  byAuthorOpen: (g, u) => all("SELECT * FROM lfg_posts WHERE guild_id = ? AND author_id = ? AND status IN ('open','full')", g, u),
};

const giveaways = {
  create: (x) => run('INSERT INTO giveaways (guild_id, channel_id, prize, winners, ends_at, host_id, required_role, min_level, created_at) VALUES (?,?,?,?,?,?,?,?,?)', x.guildId, x.channelId, x.prize, x.winners, x.endsAt, x.hostId, x.requiredRole || null, x.minLevel || 0, now()).lastInsertRowid,
  get: (id) => one('SELECT * FROM giveaways WHERE id = ?', id),
  setMessage: (id, mid) => run('UPDATE giveaways SET message_id = ? WHERE id = ?', mid, id),
  due: (ts = now()) => all('SELECT * FROM giveaways WHERE ended = 0 AND ends_at <= ?', ts),
  active: (g) => all('SELECT * FROM giveaways WHERE guild_id = ? AND ended = 0 ORDER BY ends_at', g),
  recent: (g, limit = 20) => all('SELECT g.*, (SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id = g.id) entries FROM giveaways g WHERE guild_id = ? ORDER BY ended ASC, id DESC LIMIT ?', g, limit),
  end: (id, winners) => run('UPDATE giveaways SET ended = 1, winner_ids = ? WHERE id = ?', JSON.stringify(winners), id),
  enter: (id, u) => run('INSERT OR IGNORE INTO giveaway_entries (giveaway_id, user_id) VALUES (?,?)', id, u).changes,
  leave: (id, u) => run('DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?', id, u).changes,
  entries: (id) => all('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?', id).map((r) => r.user_id),
};

const polls = {
  create: (p) => run('INSERT INTO polls (guild_id, channel_id, question, options, multiple, anonymous, role_id, ends_at, author_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    p.guildId, p.channelId, p.question, JSON.stringify(p.options), p.multiple ? 1 : 0, p.anonymous ? 1 : 0, p.roleId || null, p.endsAt || null, p.authorId, now()).lastInsertRowid,
  get: (id) => { const r = one('SELECT * FROM polls WHERE id = ?', id); return r && { ...r, options: parse(r.options, []) }; },
  setMessage: (id, mid) => run('UPDATE polls SET message_id = ? WHERE id = ?', mid, id),
  due: (ts = now()) => all('SELECT id FROM polls WHERE ended = 0 AND ends_at IS NOT NULL AND ends_at <= ?', ts),
  end: (id) => run('UPDATE polls SET ended = 1 WHERE id = ?', id),
  votesOf: (id, u) => all('SELECT option_idx FROM poll_votes WHERE poll_id = ? AND user_id = ?', id, u).map((r) => r.option_idx),
  vote: (id, u, idx) => run('INSERT OR IGNORE INTO poll_votes (poll_id, user_id, option_idx) VALUES (?,?,?)', id, u, idx),
  unvote: (id, u, idx = null) => idx === null ? run('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?', id, u) : run('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option_idx = ?', id, u, idx),
  recent: (g, limit = 20) => all('SELECT p.*, (SELECT COUNT(DISTINCT user_id) FROM poll_votes v WHERE v.poll_id = p.id) voters FROM polls p WHERE guild_id = ? ORDER BY ended ASC, id DESC LIMIT ?', g, limit).map((r) => ({ ...r, options: parse(r.options, []) })),
  tally: (id) => all('SELECT option_idx, COUNT(*) c FROM poll_votes WHERE poll_id = ? GROUP BY option_idx', id),
  voters: (id) => one('SELECT COUNT(DISTINCT user_id) c FROM poll_votes WHERE poll_id = ?', id).c,
};

const events = {
  create: (e) => run('INSERT INTO events (guild_id, name, game, description, channel_id, starts_at, ends_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', e.guildId, e.name, e.game, e.description, e.channelId, e.startsAt, e.endsAt, e.createdBy, now()).lastInsertRowid,
  get: (id) => one('SELECT * FROM events WHERE id = ?', id),
  list: (g) => all("SELECT * FROM events WHERE guild_id = ? AND status != 'closed' ORDER BY starts_at LIMIT 25", g),
  search: (g, q) => all('SELECT id, name, status FROM events WHERE guild_id = ? AND name LIKE ? ORDER BY id DESC LIMIT 25', g, `%${q}%`),
  setStatus: (id, s) => run('UPDATE events SET status = ? WHERE id = ?', s, id),
  setMessage: (id, mid) => run('UPDATE events SET message_id = ? WHERE id = ?', mid, id),
  dueOpen: (ts = now()) => all("SELECT * FROM events WHERE status = 'scheduled' AND starts_at <= ?", ts),
  dueClose: (ts = now()) => all("SELECT * FROM events WHERE status = 'open' AND ends_at IS NOT NULL AND ends_at <= ?", ts),
  join: (id, u) => run('INSERT OR IGNORE INTO event_participants (event_id, user_id) VALUES (?,?)', id, u).changes,
  leave: (id, u) => run('DELETE FROM event_participants WHERE event_id = ? AND user_id = ?', id, u).changes,
  participants: (id) => all('SELECT user_id FROM event_participants WHERE event_id = ?', id).map((r) => r.user_id),
};

const potw = {
  nominate: (g, week, nominee, nominator, reason) => run('INSERT INTO potw_nominations (guild_id, week_key, nominee_id, nominator_id, reason) VALUES (?,?,?,?,?) ON CONFLICT(guild_id, week_key, nominator_id) DO UPDATE SET nominee_id = excluded.nominee_id, reason = excluded.reason', g, week, nominee, nominator, reason),
  topNominees: (g, week, limit = 10) => all('SELECT nominee_id, COUNT(*) c FROM potw_nominations WHERE guild_id = ? AND week_key = ? GROUP BY nominee_id ORDER BY c DESC LIMIT ?', g, week, limit),
  create: (g, week, candidates, channelId, endsAt) => run('INSERT INTO potw (guild_id, week_key, candidates, channel_id, ends_at, created_at) VALUES (?,?,?,?,?,?)', g, week, JSON.stringify(candidates), channelId, endsAt, now()).lastInsertRowid,
  get: (id) => { const r = one('SELECT * FROM potw WHERE id = ?', id); return r && { ...r, candidates: parse(r.candidates, []) }; },
  current: (g) => { const r = one("SELECT * FROM potw WHERE guild_id = ? AND status = 'open' ORDER BY id DESC", g); return r && { ...r, candidates: parse(r.candidates, []) }; },
  setMessage: (id, mid) => run('UPDATE potw SET message_id = ? WHERE id = ?', mid, id),
  vote: (id, voter, cand) => run('INSERT INTO potw_votes (potw_id, voter_id, candidate_id) VALUES (?,?,?) ON CONFLICT(potw_id, voter_id) DO UPDATE SET candidate_id = excluded.candidate_id', id, voter, cand),
  tally: (id) => all('SELECT candidate_id, COUNT(*) c FROM potw_votes WHERE potw_id = ? GROUP BY candidate_id ORDER BY c DESC', id),
  close: (id, winner) => run("UPDATE potw SET status = 'closed', winner_id = ? WHERE id = ?", winner, id),
  due: (ts = now()) => all("SELECT id FROM potw WHERE status = 'open' AND ends_at <= ?", ts),
  history: (g, limit = 10) => all("SELECT * FROM potw WHERE guild_id = ? AND status = 'closed' ORDER BY id DESC LIMIT ?", g, limit),
};

const autopin = {
  add: (g, ch, type, value, by) => run('INSERT INTO autopin_rules (guild_id, channel_id, type, value, created_by, created_at) VALUES (?,?,?,?,?,?)', g, ch, type, value, by, now()).lastInsertRowid,
  remove: (g, id) => run('DELETE FROM autopin_rules WHERE guild_id = ? AND id = ?', g, id).changes,
  list: (g) => all('SELECT * FROM autopin_rules WHERE guild_id = ?', g),
  forChannel: (g, ch) => all('SELECT * FROM autopin_rules WHERE guild_id = ? AND (channel_id = ? OR channel_id IS NULL)', g, ch),
};

const tempVoice = {
  add: (ch, g, owner) => run('INSERT OR REPLACE INTO temp_voice (channel_id, guild_id, owner_id, created_at) VALUES (?,?,?,?)', ch, g, owner, now()),
  get: (ch) => one('SELECT * FROM temp_voice WHERE channel_id = ?', ch),
  byOwner: (g, owner) => one('SELECT * FROM temp_voice WHERE guild_id = ? AND owner_id = ?', g, owner),
  setOwner: (ch, owner) => run('UPDATE temp_voice SET owner_id = ? WHERE channel_id = ?', owner, ch),
  setPassword: (ch, hash) => run('UPDATE temp_voice SET password_hash = ? WHERE channel_id = ?', hash, ch),
  setWaiting: (ch, waitingId) => run('UPDATE temp_voice SET waiting_channel_id = ? WHERE channel_id = ?', waitingId, ch),
  byWaiting: (waitingId) => one('SELECT * FROM temp_voice WHERE waiting_channel_id = ?', waitingId),
  remove: (ch) => run('DELETE FROM temp_voice WHERE channel_id = ?', ch),
  all: () => all('SELECT * FROM temp_voice'),
};

const matches = {
  create: (m) => run('INSERT INTO matches (guild_id, game, type, p1, p2, score1, score2, winner, ref_id, status, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    m.guildId, m.game, m.type, m.p1, m.p2, m.score1, m.score2, m.winner, m.refId || null, m.status || 'confirmed', m.createdBy, now()).lastInsertRowid,
  get: (id) => one('SELECT * FROM matches WHERE id = ?', id),
  setStatus: (id, s) => run('UPDATE matches SET status = ? WHERE id = ?', s, id),
  history: (g, u = null, game = null, limit = 10) => all(`SELECT * FROM matches WHERE guild_id = ? AND status = 'confirmed' AND (? IS NULL OR p1 = ? OR p2 = ?) AND (? IS NULL OR game = ?) ORDER BY id DESC LIMIT ?`, g, u, u, u, game, game, limit),
  h2h: (g, a, b) => all("SELECT * FROM matches WHERE guild_id = ? AND status = 'confirmed' AND ((p1 = ? AND p2 = ?) OR (p1 = ? AND p2 = ?)) ORDER BY id DESC LIMIT 10", g, a, b, b, a),
  userStats: (g, u, game = null) => one(`SELECT COUNT(*) played, SUM(winner = ?) wins, SUM(winner IS NOT NULL AND winner != ?) losses, SUM(winner IS NULL) draws,
      SUM(CASE WHEN p1 = ? THEN score1 ELSE score2 END) goals_for, SUM(CASE WHEN p1 = ? THEN score2 ELSE score1 END) goals_against
      FROM matches WHERE guild_id = ? AND status = 'confirmed' AND (p1 = ? OR p2 = ?) AND (? IS NULL OR game = ?)`, u, u, u, u, g, u, u, game, game),
};

const challenges = {
  addCustom: (g, c) => run('INSERT INTO custom_challenges (guild_id, game, period, title, kind, target, reward, created_at) VALUES (?,?,?,?,?,?,?,?)', g, c.game, c.period, c.title, c.kind, c.target, c.reward, now()).lastInsertRowid,
  removeCustom: (g, id) => run('DELETE FROM custom_challenges WHERE guild_id = ? AND id = ?', g, id).changes,
  listCustom: (g, period = null) => all('SELECT * FROM custom_challenges WHERE guild_id = ? AND active = 1 AND (? IS NULL OR period = ?)', g, period, period),
  getProgress: (g, u, pk, ck) => one('SELECT * FROM challenge_progress WHERE guild_id = ? AND user_id = ? AND period_key = ? AND challenge_key = ?', g, u, pk, ck),
  addProgress: (g, u, pk, ck, n) => run(`INSERT INTO challenge_progress (guild_id, user_id, period_key, challenge_key, progress, updated_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(guild_id, user_id, period_key, challenge_key) DO UPDATE SET progress = progress + excluded.progress, updated_at = excluded.updated_at`, g, u, pk, ck, n, now()),
  setStatus: (g, u, pk, ck, status, proof = null) => run(`INSERT INTO challenge_progress (guild_id, user_id, period_key, challenge_key, status, proof, updated_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(guild_id, user_id, period_key, challenge_key) DO UPDATE SET status = excluded.status, proof = COALESCE(excluded.proof, proof), updated_at = excluded.updated_at`, g, u, pk, ck, status, proof, now()),
};

const stats = {
  commandUsed: (g, cmd) => run('INSERT INTO command_stats (guild_id, command, uses) VALUES (?,?,1) ON CONFLICT(guild_id, command) DO UPDATE SET uses = uses + 1', g, cmd),
  topCommands: (g, limit = 5) => all('SELECT * FROM command_stats WHERE guild_id = ? ORDER BY uses DESC LIMIT ?', g, limit),
  gameActivity: (g, game, kind, n = 1) => run(`INSERT INTO game_activity (guild_id, game, kind, day, count) VALUES (?,?,?,?,?)
     ON CONFLICT(guild_id, game, kind, day) DO UPDATE SET count = count + excluded.count`, g, game, kind, new Date().toISOString().slice(0, 10), n),
  gamesRanking: (g, sinceDay) => all('SELECT game, SUM(count) total FROM game_activity WHERE guild_id = ? AND day >= ? GROUP BY game ORDER BY total DESC', g, sinceDay),
  activePlayers: (g, sinceDay) => one('SELECT COUNT(DISTINCT user_id) c, SUM(messages) msgs, SUM(voice_minutes) vm FROM activity_daily WHERE guild_id = ? AND day >= ?', g, sinceDay),
  topActive: (g, sinceDay, limit = 5) => all('SELECT user_id, SUM(messages) msgs, SUM(voice_minutes) vm FROM activity_daily WHERE guild_id = ? AND day >= ? GROUP BY user_id ORDER BY msgs + vm DESC LIMIT ?', g, sinceDay, limit),
  newsSeen: (src, id) => !!one('SELECT 1 FROM news_seen WHERE source_key = ? AND item_id = ?', src, id),
  markNews: (src, id) => run('INSERT OR IGNORE INTO news_seen (source_key, item_id, seen_at) VALUES (?,?,?)', src, id, now()),
  sourceKnown: (src) => !!one('SELECT 1 FROM news_seen WHERE source_key = ? LIMIT 1', src),
};

module.exports = { lfg, giveaways, polls, events, potw, autopin, tempVoice, matches, challenges, stats };
