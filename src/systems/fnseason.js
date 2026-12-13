'use strict';
/**
 * Fortnite season countdown. Epic publishes no API for the season end date (fortnite-api.com has none), so staff set it with /season set
 * and the bot counts down, adds the current game build (fortnite-api.com) and posts a reminder 7 days before the end.
 */
const settings = require('../db/repositories/settings');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const fortniteApi = require('./fortniteApi');
const games = require('../config/games');
const kalja = require('./kalja');
const { UserError } = require('../utils/errors');

const DAY = 864e5; const REMIND_BEFORE = 7 * DAY; const DEFAULT_TIME = '04:00'; // Fortnite seasons end at 04:00 UTC
const isStaff = kalja.isAdmin;

/** Pure: "2027-03-01" + optional "HH:MM" (UTC) → ms. Throws UserError('season.badDate') on garbage and UserError('season.past') for the past. */
function parseEnd(dateStr, timeStr = DEFAULT_TIME, nowTs = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  const tm = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(timeStr || DEFAULT_TIME).trim());
  if (!m || !tm) throw new UserError('season.badDate');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d, Number(tm[1]), Number(tm[2]));
  if (new Date(ms).getUTCMonth() !== mo - 1) throw new UserError('season.badDate'); // 2027-02-31 etc.
  if (ms <= nowTs) throw new UserError('season.past');
  if (ms > nowTs + 400 * DAY) throw new UserError('season.tooFar');
  return ms;
}

/** Pure: { days, hours, ended } until the end. */
function remaining(endsAt, nowTs = Date.now()) {
  const left = endsAt - nowTs;
  if (left <= 0) return { ended: true, days: 0, hours: 0 };
  return { ended: false, days: Math.floor(left / DAY), hours: Math.floor((left % DAY) / 36e5) };
}

function set(g, { date, time, name = null }, nowTs = Date.now()) {
  const endsAt = parseEnd(date, time, nowTs);
  settings.set(g, 'fnpack.season', { name: name ? String(name).slice(0, 60) : null, endsAt, reminded: false });
  return settings.get(g).fnpack.season;
}
function clear(g) { settings.set(g, 'fnpack.season', { name: null, endsAt: null, reminded: false }); }

async function embed(g, { nowTs = Date.now(), buildFn = fortniteApi.build } = {}) {
  const s = settings.get(g).fnpack.season;
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'season.title', { name: s.name || t(g, 'season.current') }));
  if (!s.endsAt) return e.setDescription(t(g, 'season.notSet'));
  const r = remaining(s.endsAt, nowTs); const ts = Math.floor(s.endsAt / 1000);
  e.setDescription(r.ended ? t(g, 'season.ended', { when: `<t:${ts}:F>` }) : t(g, 'season.countdown', { days: r.days, hours: r.hours, rel: `<t:${ts}:R>`, when: `<t:${ts}:F>` }));
  try { const b = fortniteApi.parseVersion(await buildFn()); if (b) e.addFields({ name: t(g, 'season.build'), value: String(b), inline: true }); } catch { /* optional */ }
  return e;
}

/** Scheduler pass: post the 7-day reminder once per configured end date. Returns the guild ids reminded. */
async function tick(client, { nowTs = Date.now() } = {}) {
  const done = [];
  for (const guild of client.guilds.cache.values()) {
    const g = guild.id; const f = settings.get(g).fnpack;
    const s = f.season;
    if (!s.endsAt || s.reminded || !f.channelId) continue;
    const left = s.endsAt - nowTs;
    if (left <= 0 || left > REMIND_BEFORE) continue;
    try {
      const ch = guild.channels.cache.get(f.channelId) || await guild.channels.fetch(f.channelId).catch(() => null);
      if (!ch?.isTextBased?.()) continue;
      settings.set(g, 'fnpack.season.reminded', true); // mark first: never remind twice
      const ts = Math.floor(s.endsAt / 1000);
      await ch.send({ embeds: [embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'season.reminderTitle', { name: s.name || t(g, 'season.current') }))
        .setDescription(t(g, 'season.reminder', { days: Math.max(1, Math.ceil(left / DAY)), rel: `<t:${ts}:R>`, when: `<t:${ts}:F>` }))] });
      done.push(g);
    } catch (e) { settings.set(g, 'fnpack.season.reminded', false); logger.warn(`[fnseason] ${g}: ${e.message}`); }
  }
  return done;
}

module.exports = { isStaff, parseEnd, remaining, set, clear, embed, tick, DEFAULT_TIME };
