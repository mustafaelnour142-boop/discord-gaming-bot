'use strict';
const { one, all, run, now } = require('./_base');

/** Stream creators followed per guild (live/upload alerts). */
module.exports = {
  add: (g, f) => run(`INSERT INTO stream_creators (guild_id, platform, channel_id, name, announce_channel, ping_role, added_by, created_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(guild_id, platform, channel_id) DO UPDATE SET name = excluded.name, announce_channel = excluded.announce_channel, ping_role = excluded.ping_role`,
  g, f.platform, f.channelId, f.name || null, f.announceChannel || null, f.pingRole || null, f.addedBy || null, now()).changes,
  remove: (g, id) => run('DELETE FROM stream_creators WHERE guild_id = ? AND id = ?', g, id).changes,
  get: (g, id) => one('SELECT * FROM stream_creators WHERE guild_id = ? AND id = ?', g, id),
  list: (g) => all('SELECT * FROM stream_creators WHERE guild_id = ? ORDER BY platform, name', g),
  count: (g) => one('SELECT COUNT(*) AS n FROM stream_creators WHERE guild_id = ?', g).n,
  byPlatform: (platform) => all('SELECT * FROM stream_creators WHERE platform = ? ORDER BY channel_id', platform),
  search: (g, q) => all("SELECT * FROM stream_creators WHERE guild_id = ? AND (name LIKE ? OR channel_id LIKE ?) ORDER BY name LIMIT 25", g, `%${q}%`, `%${q}%`),
};
