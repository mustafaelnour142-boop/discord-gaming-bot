'use strict';
/**
 * Weekly Fortnite leaderboard. Linked members (/link fortnite) get their lifetime stats snapshotted (fortnite-api.com, needs FORTNITE_API_KEY).
 * Every Sunday (guild timezone, default 20:00 Europe/Berlin) the week's wins/kills are the diff to the previous snapshot; the top 5 are posted
 * and get coins through the economy. A member's first snapshot is only a baseline (no diff yet).
 */
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const config = require('../config');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const fortniteApi = require('./fortniteApi');
const games = require('../config/games');
const birthdays = require('./birthdays');

const MAX_MEMBERS = 60; const MEDALS = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pure: local calendar info of a timestamp: weekday (0 = Sunday), hour and an ISO-like week key "YYYY-Www" of the local date. */
function weekInfo(ts, tz = 'Europe/Berlin') {
  const p = birthdays.localParts(ts, tz);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const weekday = d.getUTCDay();
  const thursday = new Date(d); thursday.setUTCDate(d.getUTCDate() + 3 - ((weekday + 6) % 7)); // ISO week: the week's Thursday decides the year
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday - yearStart) / 864e5 + 1) / 7);
  return { weekday, hour: p.hour, ymd: p.ymd, key: `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}` };
}

/** Pure: members ranked by weekly wins, then kills, then matches. Entries need { wins, kills }; zero-progress entries are dropped. */
function rank(rows) {
  return rows.filter((r) => r.wins > 0 || r.kills > 0)
    .sort((a, b) => b.wins - a.wins || b.kills - a.kills || (b.matches || 0) - (a.matches || 0) || String(a.userId).localeCompare(String(b.userId)));
}

/** Pure: diff of two totals, never negative (stat resets / account changes). */
function diff(cur, base) {
  return { wins: Math.max(0, cur.wins - base.wins), kills: Math.max(0, cur.kills - base.kills), matches: Math.max(0, cur.matches - base.matches) };
}

/** Fetch lifetime totals for one linked account. Returns null for private / unknown accounts. */
async function fetchTotals(account, { statsFn = fortniteApi.stats } = {}) {
  try { return fortniteApi.totals(await statsFn(account)); } catch (e) {
    if (e.code === 'PRIVATE' || e.code === 'NOT_FOUND') return null;
    throw e;
  }
}

/** Snapshot every linked member who has no snapshot yet (so the first Sunday already has a baseline). Returns how many were taken. */
async function ensureBaselines(guild, { statsFn, delayMs = 350, nowTs = Date.now() } = {}) {
  if (!config.fortniteApiKey && !statsFn) return 0;
  let taken = 0;
  for (const link of repo.fnpack.snapshots.linked(guild.id).slice(0, MAX_MEMBERS)) {
    if (repo.fnpack.snapshots.latest(guild.id, link.user_id)) continue;
    try {
      const totals = await fetchTotals(link.account, { statsFn });
      if (totals) { repo.fnpack.snapshots.add(guild.id, link.user_id, totals, nowTs); taken++; }
    } catch (e) { logger.warn(`[fnweekly] baseline ${link.user_id}: ${e.message}`); if (e.status === 429) break; }
    if (delayMs) await sleep(delayMs);
  }
  return taken;
}

/**
 * Compute this week's standings: fetch current totals, diff against each member's latest snapshot, store the new snapshot (new baseline).
 * Returns { rows (ranked), baselines }.
 */
async function standings(guild, { statsFn, delayMs = 350, nowTs = Date.now() } = {}) {
  const g = guild.id; const rows = []; let baselines = 0; let failed = 0;
  const links = repo.fnpack.snapshots.linked(g).slice(0, MAX_MEMBERS);
  for (const link of links) {
    try {
      const cur = await fetchTotals(link.account, { statsFn });
      if (!cur) continue;
      const base = repo.fnpack.snapshots.latest(g, link.user_id);
      repo.fnpack.snapshots.add(g, link.user_id, cur, nowTs);
      if (!base) { baselines++; continue; }
      rows.push({ userId: link.user_id, account: link.account, ...diff(cur, base) });
    } catch (e) { failed++; logger.warn(`[fnweekly] ${link.user_id}: ${e.message}`); if (e.status === 429) break; }
    if (delayMs) await sleep(delayMs);
  }
  if (failed && failed === links.length) throw new Error('fortnite stats unavailable'); // total outage → let the caller retry later
  repo.fnpack.snapshots.prune(g, 12);
  return { rows: rank(rows), baselines };
}

function weeklyEmbed(g, top, { rewards = [], baselines = 0, total = 0 } = {}) {
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'fnweekly.title'));
  const cur = config.economy?.currency || '🪙';
  e.setDescription(top.length
    ? top.map((r, i) => `${MEDALS[i]} <@${r.userId}> — 🏆 **${r.wins}** ${t(g, 'fnweekly.wins')} • 🔫 **${r.kills}** ${t(g, 'fnweekly.kills')}${rewards[i] ? ` • ${cur} +${rewards[i]}` : ''}`).join('\n')
    : t(g, 'fnweekly.empty'));
  e.setFooter({ text: t(g, 'fnweekly.footer', { n: total, baselines }) });
  return e;
}

/**
 * Run the weekly leaderboard for a guild: standings → coins → post. `key` dedupes (one per week). Returns { posted, top, paid } or null if already done.
 * force = ignore the dedupe key (manual /fnweekly run still stores the snapshots).
 */
async function run(guild, { key, statsFn, delayMs, nowTs = Date.now(), force = false } = {}) {
  const g = guild.id; const s = settings.get(g).fnpack;
  const weekKey = key || weekInfo(nowTs, s.weekly.timezone).key;
  if (!force && !repo.fnpack.weekly.claim(g, weekKey)) return null;
  try {
    const { rows, baselines } = await standings(guild, { statsFn, delayMs, nowTs });
    const top = rows.slice(0, 5); const rewards = (s.weekly.rewards || []).map((n) => Math.max(0, Math.floor(Number(n) || 0)));
    const paid = [];
    top.forEach((r, i) => { if (rewards[i] > 0) { repo.members.addCoins(g, r.userId, rewards[i]); paid.push({ userId: r.userId, coins: rewards[i] }); } });
    const result = { weekKey, top, paid, total: rows.length, baselines, at: nowTs };
    if (force) repo.fnpack.weekly.claim(g, weekKey);
    repo.fnpack.weekly.setResult(g, weekKey, result);
    const channel = s.channelId && (guild.channels.cache.get(s.channelId) || await guild.channels.fetch(s.channelId).catch(() => null));
    let posted = false;
    if (channel?.isTextBased?.() && (top.length || !force)) {
      try { await channel.send({ embeds: [weeklyEmbed(g, top, { rewards, baselines, total: rows.length })], allowedMentions: { users: top.map((r) => r.userId) }, content: top.length ? top.map((r) => `<@${r.userId}>`).join(' ') : undefined }); posted = true; } catch (e) { logger.warn(`[fnweekly] post: ${e.message}`); }
    }
    return { posted, ...result };
  } catch (e) { if (!force) repo.fnpack.weekly.release(g, weekKey); throw e; }
}

/** Scheduler pass (every 30 min): baselines for new linkers; on Sunday after the configured hour run the weekly board once. */
async function tick(client, { nowTs = Date.now(), statsFn, delayMs } = {}) {
  if (!config.fortniteApiKey && !statsFn) return [];
  const out = [];
  for (const guild of client.guilds.cache.values()) {
    const s = settings.get(guild.id).fnpack;
    if (!s.weekly.enabled || !s.channelId) continue;
    try {
      await ensureBaselines(guild, { statsFn, delayMs, nowTs });
      const w = weekInfo(nowTs, s.weekly.timezone);
      if (w.weekday !== 0 || w.hour < s.weekly.hour) continue;
      const r = await run(guild, { key: w.key, statsFn, delayMs, nowTs });
      if (r) out.push({ guildId: guild.id, ...r });
    } catch (e) { logger.warn(`[fnweekly] ${guild.id}: ${e.message}`); }
  }
  return out;
}

module.exports = { weekInfo, rank, diff, fetchTotals, ensureBaselines, standings, weeklyEmbed, run, tick };
