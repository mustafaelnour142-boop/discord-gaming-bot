'use strict';
const { one, all, run, tx, now } = require('./_base');

/** Fortnite pack data: item shop posts, wishlist, stat snapshots, weekly results, kill races and the Creative map library. */
const shop = {
  /** Reserve a shop date. true = not posted yet (go and post). */
  claim: (g, date, hash = null) => run('INSERT OR IGNORE INTO fortnite_shop_posted (guild_id, shop_date, hash, posted_at) VALUES (?,?,?,?)', g, date, hash, now()).changes === 1,
  setMessage: (g, date, messageId) => run('UPDATE fortnite_shop_posted SET message_id = ? WHERE guild_id = ? AND shop_date = ?', messageId, g, date).changes,
  release: (g, date) => run('DELETE FROM fortnite_shop_posted WHERE guild_id = ? AND shop_date = ?', g, date).changes,
  latest: (g) => one('SELECT * FROM fortnite_shop_posted WHERE guild_id = ? ORDER BY shop_date DESC LIMIT 1', g),
};

const wishlist = {
  add: (g, u, itemId, name) => run('INSERT OR IGNORE INTO fortnite_wishlist (guild_id, user_id, item_id, item_name, added_at) VALUES (?,?,?,?,?)', g, u, itemId, name, now()).changes,
  remove: (g, u, itemId) => run('DELETE FROM fortnite_wishlist WHERE guild_id = ? AND user_id = ? AND item_id = ?', g, u, itemId).changes,
  list: (g, u) => all('SELECT * FROM fortnite_wishlist WHERE guild_id = ? AND user_id = ? ORDER BY added_at ASC, item_name ASC', g, u),
  count: (g, u) => one('SELECT COUNT(*) AS n FROM fortnite_wishlist WHERE guild_id = ? AND user_id = ?', g, u).n,
  guildRows: (g) => all('SELECT * FROM fortnite_wishlist WHERE guild_id = ?', g),
  markNotified: (g, u, itemId, key) => run('UPDATE fortnite_wishlist SET notified = ? WHERE guild_id = ? AND user_id = ? AND item_id = ?', key, g, u, itemId).changes,
  purgeUser: (g, u) => run('DELETE FROM fortnite_wishlist WHERE guild_id = ? AND user_id = ?', g, u).changes,
};

const snapshots = {
  add: (g, u, { wins, kills, matches }, ts = now()) => run('INSERT INTO fortnite_snapshots (guild_id, user_id, wins, kills, matches, taken_at) VALUES (?,?,?,?,?,?)', g, u, wins, kills, matches, ts).lastInsertRowid,
  latest: (g, u) => one('SELECT * FROM fortnite_snapshots WHERE guild_id = ? AND user_id = ? ORDER BY taken_at DESC, id DESC LIMIT 1', g, u),
  count: (g) => one('SELECT COUNT(*) AS n FROM fortnite_snapshots WHERE guild_id = ?', g).n,
  /** Keep only the newest `keep` snapshots per member. */
  prune: (g, keep = 12) => run('DELETE FROM fortnite_snapshots WHERE guild_id = ? AND id NOT IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY taken_at DESC, id DESC) AS rn FROM fortnite_snapshots WHERE guild_id = ?) WHERE rn <= ?)', g, g, keep).changes,
  purgeUser: (g, u) => run('DELETE FROM fortnite_snapshots WHERE guild_id = ? AND user_id = ?', g, u).changes,
  /** Members with a linked Fortnite account (/link): [{ user_id, account }]. */
  linked: (g) => all("SELECT user_id, account FROM game_links WHERE guild_id = ? AND game = 'fortnite' AND account IS NOT NULL AND account != '' ORDER BY user_id", g),
};

const weekly = {
  claim: (g, key) => run('INSERT OR IGNORE INTO fortnite_weekly (guild_id, week_key, posted_at) VALUES (?,?,?)', g, key, now()).changes === 1,
  setResult: (g, key, result) => run('UPDATE fortnite_weekly SET result = ? WHERE guild_id = ? AND week_key = ?', JSON.stringify(result), g, key).changes,
  release: (g, key) => run('DELETE FROM fortnite_weekly WHERE guild_id = ? AND week_key = ?', g, key).changes,
  last: (g) => { const r = one('SELECT * FROM fortnite_weekly WHERE guild_id = ? AND result IS NOT NULL ORDER BY week_key DESC LIMIT 1', g); return r && { ...r, result: JSON.parse(r.result) }; },
  has: (g, key) => Boolean(one('SELECT 1 AS x FROM fortnite_weekly WHERE guild_id = ? AND week_key = ?', g, key)),
};

const races = {
  create: (g, { channelId, teamA, teamB, reward, createdBy }) => run('INSERT INTO kill_races (guild_id, channel_id, team_a, team_b, reward, created_by, created_at) VALUES (?,?,?,?,?,?,?)', g, channelId || null, teamA, teamB, reward, createdBy, now()).lastInsertRowid,
  get: (g, id) => one('SELECT * FROM kill_races WHERE guild_id = ? AND id = ?', g, id),
  setMessage: (id, channelId, messageId) => run('UPDATE kill_races SET channel_id = ?, message_id = ? WHERE id = ?', channelId, messageId, id).changes,
  open: (g) => all("SELECT * FROM kill_races WHERE guild_id = ? AND status = 'open' ORDER BY id DESC LIMIT 25", g),
  recent: (g, limit = 10) => all('SELECT * FROM kill_races WHERE guild_id = ? ORDER BY id DESC LIMIT ?', g, limit),
  /** Close a race exactly once: returns true only for the call that moved it from 'open'. */
  finish: (id, status, winner = null) => run("UPDATE kill_races SET status = ?, winner = ?, finished_at = ? WHERE id = ? AND status = 'open'", status, winner, now(), id).changes === 1,
  join: (id, u, side) => tx(() => {
    const cur = one('SELECT side FROM kill_race_members WHERE race_id = ? AND user_id = ?', id, u);
    if (cur && cur.side === side) return 'same';
    run('INSERT INTO kill_race_members (race_id, user_id, side) VALUES (?,?,?) ON CONFLICT(race_id, user_id) DO UPDATE SET side = excluded.side', id, u, side);
    return cur ? 'moved' : 'joined';
  })(),
  leave: (id, u) => run('DELETE FROM kill_race_members WHERE race_id = ? AND user_id = ?', id, u).changes,
  sideOf: (id, u) => one('SELECT side FROM kill_race_members WHERE race_id = ? AND user_id = ?', id, u)?.side || null,
  members: (id) => all('SELECT user_id, side FROM kill_race_members WHERE race_id = ? ORDER BY side, user_id', id),
  submit: (id, side, u, kills, proofUrl = null, proofMessageId = null) => run('INSERT INTO kill_race_subs (race_id, side, user_id, kills, proof_url, proof_message_id, submitted_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(race_id, side) DO UPDATE SET user_id = excluded.user_id, kills = excluded.kills, proof_url = excluded.proof_url, proof_message_id = excluded.proof_message_id, submitted_at = excluded.submitted_at', id, side, u, kills, proofUrl, proofMessageId, now()).changes,
  subs: (id) => all('SELECT * FROM kill_race_subs WHERE race_id = ? ORDER BY side', id),
};

const maps = {
  add: (g, { code, name, type, description = null, addedBy }) => run('INSERT INTO creative_maps (guild_id, code, name, type, description, added_by, created_at) VALUES (?,?,?,?,?,?,?)', g, code, name, type, description, addedBy, now()).lastInsertRowid,
  byCode: (g, code) => one('SELECT * FROM creative_maps WHERE guild_id = ? AND code = ?', g, code),
  remove: (g, code) => run('DELETE FROM creative_maps WHERE guild_id = ? AND code = ?', g, code).changes,
  count: (g, type = null) => one('SELECT COUNT(*) AS n FROM creative_maps WHERE guild_id = ? AND (? IS NULL OR type = ?)', g, type, type).n,
  countBy: (g, u) => one('SELECT COUNT(*) AS n FROM creative_maps WHERE guild_id = ? AND added_by = ?', g, u).n,
  list: (g, { type = null, limit = 10, offset = 0 } = {}) => all('SELECT * FROM creative_maps WHERE guild_id = ? AND (? IS NULL OR type = ?) ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?', g, type, type, limit, offset),
  search: (g, q, { type = null, limit = 10 } = {}) => {
    const like = `%${String(q).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    return all("SELECT * FROM creative_maps WHERE guild_id = ? AND (? IS NULL OR type = ?) AND (name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\') ORDER BY created_at DESC, id DESC LIMIT ?", g, type, type, like, like, like, limit);
  },
};

module.exports = { shop, wishlist, snapshots, weekly, races, maps };
