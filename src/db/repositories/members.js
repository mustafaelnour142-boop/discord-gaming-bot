'use strict';
const { one, all, run, now } = require('./_base');

function ensure(guildId, userId) {
  run('INSERT OR IGNORE INTO members (guild_id, user_id) VALUES (?, ?)', guildId, userId);
  return one('SELECT * FROM members WHERE guild_id = ? AND user_id = ?', guildId, userId);
}
const get = ensure;
function update(guildId, userId, fields) {
  ensure(guildId, userId);
  const keys = Object.keys(fields);
  if (!keys.length) return get(guildId, userId);
  run(`UPDATE members SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE guild_id = @g AND user_id = @u`, { ...fields, g: guildId, u: userId });
  return get(guildId, userId);
}
function addCoins(guildId, userId, amount) {
  ensure(guildId, userId);
  run('UPDATE members SET coins = MAX(0, coins + ?) WHERE guild_id = ? AND user_id = ?', amount, guildId, userId);
  return get(guildId, userId).coins;
}
/** Atomically remove coins only if balance allows. Returns true on success. */
function spendCoins(guildId, userId, amount) {
  ensure(guildId, userId);
  return run('UPDATE members SET coins = coins - ? WHERE guild_id = ? AND user_id = ? AND coins >= ?', amount, guildId, userId, amount).changes === 1;
}
function touchActivity(guildId, userId, { messages = 0, voiceMinutes = 0 } = {}) {
  ensure(guildId, userId);
  const day = new Date().toISOString().slice(0, 10);
  run('UPDATE members SET last_active = ?, messages = messages + ?, voice_minutes = voice_minutes + ? WHERE guild_id = ? AND user_id = ?', now(), messages, voiceMinutes, guildId, userId);
  run(`INSERT INTO activity_daily (guild_id, user_id, day, messages, voice_minutes) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, day) DO UPDATE SET messages = messages + excluded.messages, voice_minutes = voice_minutes + excluded.voice_minutes`, guildId, userId, day, messages, voiceMinutes);
}
function top(guildId, field = 'xp', limit = 10, offset = 0) {
  const allowed = ['xp', 'coins', 'wins', 'messages', 'voice_minutes'];
  const col = allowed.includes(field) ? field : 'xp';
  return all(`SELECT * FROM members WHERE guild_id = ? AND ${col} > 0 ORDER BY ${col} DESC LIMIT ? OFFSET ?`, guildId, limit, offset);
}
function rankOf(guildId, userId, field = 'xp') {
  const m = get(guildId, userId);
  return one(`SELECT COUNT(*) + 1 AS r FROM members WHERE guild_id = ? AND ${field === 'coins' ? 'coins' : 'xp'} > ?`, guildId, field === 'coins' ? m.coins : m.xp).r;
}
function inactiveSince(guildId, ts) { return all('SELECT * FROM members WHERE guild_id = ? AND (last_active IS NULL OR last_active < ?)', guildId, ts); }
function afkUsers(guildId, ids) {
  if (!ids.length) return [];
  return all(`SELECT * FROM members WHERE guild_id = ? AND afk_since IS NOT NULL AND user_id IN (${ids.map(() => '?').join(',')})`, guildId, ...ids);
}
function expiredVip(ts = now()) { return all('SELECT * FROM members WHERE vip_tier IS NOT NULL AND vip_expires IS NOT NULL AND vip_expires < ?', ts); }
function recordResult(guildId, userId, result) {
  const col = result === 'win' ? 'wins' : result === 'loss' ? 'losses' : 'draws';
  ensure(guildId, userId);
  run(`UPDATE members SET ${col} = ${col} + 1 WHERE guild_id = ? AND user_id = ?`, guildId, userId);
}

// ---- game account links (feature 38) ----
function setLink(guildId, userId, game, account, rank = null, platform = null) {
  run(`INSERT INTO game_links (guild_id, user_id, game, account, rank, platform, linked_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, game) DO UPDATE SET account = excluded.account, rank = COALESCE(excluded.rank, rank), platform = COALESCE(excluded.platform, platform), linked_at = excluded.linked_at`,
  guildId, userId, game, account, rank, platform, now());
}
function setLinkRank(guildId, userId, game, rank) {
  run(`INSERT INTO game_links (guild_id, user_id, game, rank, linked_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, game) DO UPDATE SET rank = excluded.rank`, guildId, userId, game, rank, now());
}
function getLinks(guildId, userId) { return all('SELECT * FROM game_links WHERE guild_id = ? AND user_id = ?', guildId, userId); }
function getLink(guildId, userId, game) { return one('SELECT * FROM game_links WHERE guild_id = ? AND user_id = ? AND game = ?', guildId, userId, game); }
function removeLink(guildId, userId, game) { return run('DELETE FROM game_links WHERE guild_id = ? AND user_id = ? AND game = ?', guildId, userId, game).changes; }

// ---- availability for squad search (feature 25) ----
function setAvailability(guildId, userId, a) {
  run(`INSERT INTO availability (guild_id, user_id, game, mode, rank, from_hour, to_hour, note, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(guild_id, user_id, game) DO UPDATE SET mode=excluded.mode, rank=excluded.rank, from_hour=excluded.from_hour, to_hour=excluded.to_hour, note=excluded.note, updated_at=excluded.updated_at`,
  guildId, userId, a.game, a.mode, a.rank, a.fromHour, a.toHour, a.note, now());
}
function findAvailable(guildId, { game, mode, rank, hour }) {
  return all(`SELECT * FROM availability WHERE guild_id = ? AND game = ? AND (? IS NULL OR mode IS NULL OR mode = ?) AND (? IS NULL OR rank IS NULL OR rank = ?)
              AND (? IS NULL OR (from_hour <= to_hour AND ? BETWEEN from_hour AND to_hour) OR (from_hour > to_hour AND (? >= from_hour OR ? <= to_hour)))
              ORDER BY updated_at DESC LIMIT 15`, guildId, game, mode, mode, rank, rank, hour, hour, hour, hour);
}
function removeAvailability(guildId, userId, game) { return run('DELETE FROM availability WHERE guild_id = ? AND user_id = ? AND game = ?', guildId, userId, game).changes; }

const guildsOf = (userId) => all('SELECT * FROM members WHERE user_id = ? ORDER BY xp DESC', userId);
const activityOf = (userId, sinceDay) => all('SELECT day, SUM(messages) messages, SUM(voice_minutes) voice_minutes FROM activity_daily WHERE user_id = ? AND day >= ? GROUP BY day ORDER BY day', userId, sinceDay);
module.exports = { ensure, get, update, addCoins, spendCoins, touchActivity, top, rankOf, inactiveSince, afkUsers, expiredVip, recordResult, guildsOf, activityOf,
  setLink, setLinkRank, getLinks, getLink, removeLink, setAvailability, findAvailable, removeAvailability };
