'use strict';
const { one, all, run, tx, now } = require('./_base');

/** Member birthdays (day/month public, year optional + private), greeting bookkeeping and the temporary 🎂 role grants. */
module.exports = {
  /** Create or replace a member's birthday. Greeting bookkeeping (last_greeted / gift_year) is kept so changing the date can't earn extra gifts. */
  set: (g, u, { day, month, year = null }) => run(
    'INSERT INTO birthdays (guild_id, user_id, day, month, year, created_at, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(guild_id, user_id) DO UPDATE SET day = excluded.day, month = excluded.month, year = excluded.year, updated_at = excluded.updated_at',
    g, u, day, month, year, now(), now()).changes,
  get: (g, u) => one('SELECT * FROM birthdays WHERE guild_id = ? AND user_id = ?', g, u),
  remove: (g, u) => tx(() => { const n = run('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?', g, u).changes; run('DELETE FROM birthday_roles WHERE guild_id = ? AND user_id = ?', g, u); return n; })(),
  all: (g) => all('SELECT * FROM birthdays WHERE guild_id = ? ORDER BY month ASC, day ASC, user_id ASC', g),
  inMonth: (g, month) => all('SELECT * FROM birthdays WHERE guild_id = ? AND month = ? ORDER BY day ASC, user_id ASC', g, month),
  count: (g) => one('SELECT COUNT(*) AS n FROM birthdays WHERE guild_id = ?', g).n,
  /**
   * Atomically claim today's congrats for a member. Returns { claimed, gift }:
   * claimed → nobody greeted them for this local date yet; gift → the yearly coin gift has not been given in this year yet.
   */
  claim: (g, u, ymd, year) => tx(() => {
    const changed = run('UPDATE birthdays SET last_greeted = ? WHERE guild_id = ? AND user_id = ? AND (last_greeted IS NULL OR last_greeted != ?)', ymd, g, u, ymd).changes;
    if (!changed) return { claimed: false, gift: false };
    const giftChanged = run('UPDATE birthdays SET gift_year = ? WHERE guild_id = ? AND user_id = ? AND (gift_year IS NULL OR gift_year != ?)', year, g, u, year).changes;
    return { claimed: true, gift: giftChanged > 0 };
  })(),
  addRole: (g, u, roleId, expiresAt) => run('INSERT INTO birthday_roles (guild_id, user_id, role_id, expires_at) VALUES (?,?,?,?) ON CONFLICT(guild_id, user_id) DO UPDATE SET role_id = excluded.role_id, expires_at = excluded.expires_at', g, u, roleId, expiresAt).changes,
  dueRoles: (ts = now()) => all('SELECT * FROM birthday_roles WHERE expires_at <= ?', ts),
  removeRole: (g, u) => run('DELETE FROM birthday_roles WHERE guild_id = ? AND user_id = ?', g, u).changes,
  roleHolders: (g) => all('SELECT * FROM birthday_roles WHERE guild_id = ?', g),
  /** Remove a member's birthday and role grant (when they leave). */
  purgeUser: (g, u) => module.exports.remove(g, u),
};
