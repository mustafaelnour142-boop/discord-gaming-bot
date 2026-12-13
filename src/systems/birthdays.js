'use strict';
/**
 * Birthdays: members register day + month (year optional and private). A scheduler tick (every 10 min) greets members whose birthday
 * is today in the guild's timezone (default Europe/Berlin) once the configured hour has passed: Arabic congrats embed in the birthday channel,
 * the 🎂│عيد ميلاد role for 24 h (then removed), and a coin gift through the economy (members.addCoins), at most once per calendar year.
 */
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const config = require('../config');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const kalja = require('./kalja');

const DAY = 864e5;
const ROLE_NAME = '🎂│عيد ميلاد';
const DEFAULT_TZ = 'Europe/Berlin';
const MIN_YEAR = 1900;
const isStaff = kalja.isAdmin;

// ---------- Pure helpers ----------
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (month, year) => [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

function isValidTimezone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Date parts of a timestamp in a timezone: { year, month, day, hour, ymd }. Falls back to Europe/Berlin on a bad timezone. */
function localParts(ts, tz = DEFAULT_TZ) {
  const zone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ts)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  const pad = (n) => String(n).padStart(2, '0');
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, ymd: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}` };
}

/**
 * Validate a day/month/optional year. Returns { day, month, year } or throws UserError.
 * Feb 29 is allowed without a year; with a year it must be a leap year. The year must be between 1900 and (current year − 3).
 */
function validateDate({ day, month, year = null }, nowTs = Date.now()) {
  const { UserError } = require('../utils/errors');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new UserError('birthday.badMonth');
  if (!Number.isInteger(day) || day < 1 || day > daysIn(month, 2024)) throw new UserError('birthday.badDay', { month: monthName(null, month) });
  if (year !== null && year !== undefined) {
    const maxYear = new Date(nowTs).getUTCFullYear() - 3;
    if (!Number.isInteger(year) || year < MIN_YEAR || year > maxYear) throw new UserError('birthday.badYear', { min: MIN_YEAR, max: maxYear });
    if (day > daysIn(month, year)) throw new UserError('birthday.badDayYear', { day, month: monthName(null, month), year });
    return { day, month, year };
  }
  return { day, month, year: null };
}

function monthName(g, month) { return t(g, `birthday.months.${month}`); }

/** Does a stored birthday fall on this local date? Feb 29 birthdays are celebrated on Feb 28 in non-leap years. */
function isBirthdayOn(row, { year, month, day }) {
  if (row.month === month && row.day === day) return true;
  return row.month === 2 && row.day === 29 && !isLeap(year) && month === 2 && day === 28;
}

/** Days from the local date until the next celebration (0 = today). */
function daysUntil(row, local) {
  const today = Date.UTC(local.year, local.month - 1, local.day);
  let best = Infinity;
  for (const y of [local.year, local.year + 1]) {
    const d = row.month === 2 && row.day === 29 && !isLeap(y) ? 28 : row.day;
    const diff = Math.round((Date.UTC(y, row.month - 1, d) - today) / DAY);
    if (diff >= 0 && diff < best) best = diff;
  }
  return best;
}

/** Upcoming birthdays sorted by days left: [{ row, days }]. */
function upcoming(rows, local, limit = 10) {
  return rows.map((row) => ({ row, days: daysUntil(row, local) })).sort((a, b) => a.days - b.days || a.row.user_id.localeCompare(b.row.user_id)).slice(0, limit);
}

const tzOf = (g) => { const tz = settings.get(g).birthdays.timezone; return isValidTimezone(tz) ? tz : DEFAULT_TZ; };

// ---------- Embeds ----------
function dateText(g, row) { return t(g, 'birthday.dateText', { day: row.day, month: monthName(g, row.month) }); }

function daysText(g, days) { return days === 0 ? t(g, 'birthday.today') : days === 1 ? t(g, 'birthday.tomorrow') : t(g, 'birthday.inDays', { n: days }); }

function listEmbed(g, rows, { month = null, now = Date.now() } = {}) {
  const local = localParts(now, tzOf(g));
  const e = embeds.base(g).setColor(0xff69b4);
  if (month) {
    const list = rows.filter((r) => r.month === month);
    e.setTitle(t(g, 'birthday.monthTitle', { month: monthName(g, month) }));
    e.setDescription(list.length ? list.map((r) => `🎂 <@${r.user_id}> — **${r.day}** ${monthName(g, r.month)}`).join('\n') : t(g, 'birthday.emptyMonth'));
    return e;
  }
  const list = upcoming(rows, local, 10);
  e.setTitle(t(g, 'birthday.upcomingTitle'));
  e.setDescription(list.length ? list.map(({ row, days }) => `${days === 0 ? '🎉' : '🎂'} <@${row.user_id}> — ${dateText(g, row)} • ${daysText(g, days)}`).join('\n') : t(g, 'birthday.empty'));
  e.setFooter({ text: t(g, 'birthday.footer', { total: rows.length, tz: tzOf(g) }) });
  return e;
}

function congratsEmbed(g, member, { coins = 0, roleId = null } = {}) {
  const user = member.user || member;
  const e = embeds.base(g).setColor(0xff69b4).setTitle(t(g, 'birthday.congratsTitle'))
    .setDescription(t(g, 'birthday.congratsDesc', { user: `<@${member.id}>` }));
  if (user.displayAvatarURL) e.setThumbnail(user.displayAvatarURL({ size: 256 }));
  const extra = [];
  if (coins > 0) extra.push(t(g, 'birthday.giftLine', { coins, currency: config.economy?.currency || '🪙' }));
  if (roleId) extra.push(t(g, 'birthday.roleLine', { role: `<@&${roleId}>` }));
  if (extra.length) e.addFields({ name: t(g, 'birthday.giftTitle'), value: extra.join('\n') });
  return e;
}

// ---------- Member commands ----------
function setBirthday(g, userId, input) {
  const v = validateDate(input);
  repo.birthdays.set(g, userId, v);
  return v;
}

function removeBirthday(g, userId) { return repo.birthdays.remove(g, userId) > 0; }

// ---------- Setup ----------
async function ensureRole(guild) {
  const s = settings.get(guild.id).birthdays;
  let role = s.roleId && guild.roles.cache.get(s.roleId);
  if (!role) role = guild.roles.cache.find((r) => r.name === ROLE_NAME);
  if (!role) role = await guild.roles.create({ name: ROLE_NAME, color: 0xff69b4, permissions: [], hoist: false, mentionable: false, reason: 'Birthday role' });
  if (s.roleId !== role.id) settings.set(guild.id, 'birthdays.roleId', role.id);
  return role;
}

/** Staff setup: channel (+ optional role / coin gift / timezone / hour / enabled). Missing role is created. */
async function setup(guild, channel, { role = null, coins = null, timezone = null, hour = null, enabled = null } = {}) {
  const { UserError } = require('../utils/errors');
  if (!channel || !channel.isTextBased?.()) throw new UserError('birthday.badChannel');
  const me = guild.members.me || await guild.members.fetchMe?.();
  const p = me && channel.permissionsFor?.(me);
  if (p && !p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new UserError('birthday.botCantPost', { channel: `<#${channel.id}>` });
  if (timezone !== null && !isValidTimezone(timezone)) throw new UserError('birthday.badTimezone', { tz: timezone });
  if (coins !== null && (!Number.isInteger(coins) || coins < 0 || coins > 1_000_000)) throw new UserError('birthday.badCoins');
  if (hour !== null && (!Number.isInteger(hour) || hour < 0 || hour > 23)) throw new UserError('birthday.badHour');
  const g = guild.id;
  let theRole;
  if (role) {
    const problem = require('./leveling').roleProblem(guild, role.id);
    if (problem) throw new UserError(`levels.problem.${problem}`, { role: `<@&${role.id}>` });
    settings.set(g, 'birthdays.roleId', role.id); theRole = role;
  } else theRole = await ensureRole(guild);
  settings.set(g, 'birthdays.channelId', channel.id);
  if (coins !== null) settings.set(g, 'birthdays.coins', coins);
  if (timezone !== null) settings.set(g, 'birthdays.timezone', timezone);
  if (hour !== null) settings.set(g, 'birthdays.hour', hour);
  if (enabled !== null) settings.set(g, 'birthdays.enabled', enabled);
  return { channel, role: theRole, settings: settings.get(g).birthdays };
}

// ---------- Scheduler ----------
async function getMember(guild, id) { return guild.members.cache.get(id) || await guild.members.fetch(id).catch(() => null); }

/** Remove expired birthday roles. Never throws. */
async function expireRoles(client, nowTs = Date.now()) {
  let removed = 0;
  for (const row of repo.birthdays.dueRoles(nowTs)) {
    try {
      const guild = client.guilds.cache.get(row.guild_id);
      const roleId = row.role_id || (guild && settings.get(guild.id).birthdays.roleId);
      if (guild && roleId) { const m = await getMember(guild, row.user_id); if (m) await m.roles.remove(roleId, 'Birthday role expired (24h)'); }
      repo.birthdays.removeRole(row.guild_id, row.user_id); removed++;
    } catch (e) { logger.warn(`[birthdays] role expiry ${row.guild_id}/${row.user_id}: ${e.message}`); if (e.code === 10007 || e.code === 10011 || e.code === 10013) repo.birthdays.removeRole(row.guild_id, row.user_id); }
  }
  return removed;
}

/** Greet one member: claim (once per day) → coins (once per year) → role (24 h) → congrats embed. Returns a result summary. */
async function greet(guild, row, local, nowTs = Date.now()) {
  const g = guild.id; const s = settings.get(g).birthdays;
  const member = await getMember(guild, row.user_id);
  if (!member || member.user?.bot) return { skipped: 'not-member' };
  const claim = repo.birthdays.claim(g, row.user_id, local.ymd, local.year);
  if (!claim.claimed) return { skipped: 'already' };
  const res = { userId: row.user_id, coins: 0, role: false, posted: false };
  if (claim.gift && s.coins > 0) { repo.members.addCoins(g, row.user_id, s.coins); res.coins = s.coins; }
  if (s.roleId) {
    const problem = require('./leveling').roleProblem(guild, s.roleId);
    if (problem) logger.warn(`[birthdays] ${g}: cannot give birthday role (${problem})`);
    else {
      try { await member.roles.add(s.roleId, 'Birthday (24h)'); repo.birthdays.addRole(g, row.user_id, s.roleId, nowTs + DAY); res.role = true; } catch (e) { logger.warn(`[birthdays] add role: ${e.message}`); }
    }
  }
  const channel = s.channelId && (guild.channels.cache.get(s.channelId) || await guild.channels.fetch(s.channelId).catch(() => null));
  if (channel?.isTextBased?.()) {
    try {
      await channel.send({ content: `<@${row.user_id}>`, embeds: [congratsEmbed(g, member, { coins: res.coins, roleId: res.role ? s.roleId : null })], allowedMentions: { users: [row.user_id], roles: [] } });
      res.posted = true;
    } catch (e) { logger.warn(`[birthdays] post: ${e.message}`); }
  }
  return res;
}

/** One scheduler pass: expire roles, then greet today's birthdays in every enabled guild. */
async function tick(client, nowTs = Date.now()) {
  await expireRoles(client, nowTs);
  const greeted = [];
  for (const guild of client.guilds.cache.values()) {
    const s = settings.get(guild.id).birthdays;
    if (!s.enabled || !s.channelId) continue;
    const local = localParts(nowTs, s.timezone);
    if (local.hour < (s.hour ?? 0)) continue;
    for (const row of repo.birthdays.all(guild.id)) {
      if (!isBirthdayOn(row, local) || row.last_greeted === local.ymd) continue;
      try { const r = await greet(guild, row, local, nowTs); if (!r.skipped) greeted.push({ guildId: guild.id, ...r }); } catch (e) { logger.warn(`[birthdays] greet ${row.user_id}: ${e.message}`); }
    }
  }
  return greeted;
}

/** A member left: forget their birthday and any pending role grant. */
async function onMemberLeave(member) { repo.birthdays.purgeUser(member.guild.id, member.id); }

module.exports = {
  ROLE_NAME, DEFAULT_TZ, isStaff, isLeap, daysIn, isValidTimezone, localParts, validateDate, monthName, isBirthdayOn, daysUntil, upcoming, tzOf,
  dateText, daysText, listEmbed, congratsEmbed, setBirthday, removeBirthday, ensureRole, setup, expireRoles, greet, tick, onMemberLeave,
};
