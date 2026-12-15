'use strict';
/**
 * Free-game alerts. Every 30 minutes the bot reads
 *   - the Epic Games Store free promotions API (official, Epic only), and
 *   - GamerPower's giveaways API (type=game: Steam, GOG, Ubisoft, itch.io, console stores … and Epic as a fallback),
 * and posts every new free game to the configured channel as an Arabic embed with a link button (+ optional ping role).
 * Dedupe: DB table free_games_posted (per offer key, and per normalized title for 30 days so Epic/GamerPower never double-post).
 * PS Plus monthly games are NOT covered: Sony has no public API and the unofficial sources are not reliable.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const kalja = require('./kalja');

const EPIC_URL = 'https://store-site-backend-static.epicgames.com/freeGamesPromotions?locale=en-US&country=DE&allowCountries=DE';
/** Same Epic endpoint on its IPv4 Akamai host; the main host stopped resolving from Render (ENOTFOUND), so it is tried next. */
const EPIC_URL_FALLBACK = 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=DE&allowCountries=DE';
const GAMERPOWER_URL = 'https://www.gamerpower.com/api/giveaways?type=game';
const ROLE_NAME = '🎮│ألعاب مجانية';
const TITLE_DEDUPE_MS = 30 * 864e5;
const PRUNE_MS = 180 * 864e5;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; ManagementBot/1.0; +https://discord.com)', accept: 'application/json' };
/** GamerPower platform tokens we post by default (mobile, VR and DRM-free store giveaways are skipped). Override with /freegames stores. */
const DEFAULT_STORES = ['steam', 'epic', 'gog', 'ubisoft', 'ps4', 'ps5', 'playstation', 'xbox', 'nintendo', 'switch', 'battle.net', 'ea app', 'origin'];
const isStaff = kalja.isAdmin;

// ---------- Pure helpers ----------
/** "Skull and Bones™ Deluxe Edition!" → "skullandbonesdeluxeedition" (same game across sources). */
function titleKeyOf(title) {
  return String(title || '').replace(/[™®©]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

const STORE_WORDS = /epic|steam|itch|gog|ubisoft|stove|indiegala|origin|\bea\b|xbox|playstation|ps[45]|switch|nintendo|battle|drm|prime|gamesplanet|humble|rift|oculus|quest|mobile|android|ios|key/i;
/** "Dwarven Realms (Steam) Key Giveaway" → "Dwarven Realms". */
function cleanGiveawayTitle(raw) {
  let s = String(raw || '').replace(/\s+giveaway\s*$/i, '').replace(/\s+key\s*$/i, '').trim();
  const m = s.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (m && m[1] && STORE_WORDS.test(m[2])) s = m[1].trim();
  return s || String(raw || '').trim();
}

/** "2027-01-05 23:59:59" (UTC) → ms, or null for N/A. */
function parseGpDate(s) {
  if (!s || /n\/a/i.test(s)) return null;
  const ms = Date.parse(String(s).replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? ms : null;
}

/** Parse the Epic freeGamesPromotions JSON → games that are free RIGHT NOW (100% discount, inside the promo window). */
function parseEpic(json, nowTs = Date.now()) {
  const elements = json?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) return [];
  const out = [];
  for (const el of elements) {
    const offers = (el.promotions?.promotionalOffers || []).flatMap((p) => p.promotionalOffers || []);
    const live = offers.find((o) => o.discountSetting?.discountPercentage === 0 && Date.parse(o.startDate) <= nowTs && nowTs < Date.parse(o.endDate));
    if (!live) continue;
    const total = el.price?.totalPrice;
    if (total && total.originalPrice === 0) continue; // was always free
    const images = el.keyImages || [];
    const pick = ['OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail', 'OfferImageTall'].map((ty) => images.find((i) => i.type === ty)).find(Boolean) || images[0];
    const slug = [el.productSlug, el.offerMappings?.[0]?.pageSlug, el.catalogNs?.mappings?.[0]?.pageSlug, el.urlSlug].find((x) => x && !/^[0-9a-f]{20,}$/i.test(x));
    out.push({
      key: `epic:${el.id}:${Date.parse(live.startDate)}`, source: 'epic', platform: 'Epic Games Store', title: String(el.title || '').trim(), titleKey: titleKeyOf(el.title),
      url: slug ? `https://store.epicgames.com/ar/p/${String(slug).replace(/\/home$/, '')}` : 'https://store.epicgames.com/ar/free-games',
      image: pick?.url || null, endTs: Date.parse(live.endDate) || null, worth: total?.fmtPrice?.originalPrice || null,
    });
  }
  return out.filter((x) => x.title);
}

/** Parse GamerPower's giveaways array → active, not-yet-expired free games (title cleaned of store tags). */
function parseGamerPower(json, nowTs = Date.now()) {
  if (!Array.isArray(json)) return [];
  const out = [];
  for (const x of json) {
    if (!x || String(x.type).toLowerCase() !== 'game' || String(x.status).toLowerCase() !== 'active') continue;
    const endTs = parseGpDate(x.end_date);
    if (endTs !== null && endTs <= nowTs) continue;
    const title = cleanGiveawayTitle(x.title);
    if (!title) continue;
    out.push({
      key: `gp:${x.id}`, source: 'gamerpower', platform: String(x.platforms || '').trim() || 'PC', title, titleKey: titleKeyOf(title),
      url: x.open_giveaway_url || x.gamerpower_url || x.open_giveaway, image: x.image || x.thumbnail || null, endTs,
      worth: x.worth && !/n\/a/i.test(x.worth) ? x.worth : null, publishedTs: Date.parse(String(x.published_date || '').replace(' ', 'T') + 'Z') || 0,
    });
  }
  return out.filter((x) => /^https?:\/\//.test(x.url || ''));
}

/** Does the game's platform match the guild's store filter? Empty filter = DEFAULT_STORES. Mobile/VR-only never match the default list. */
function matchesStores(game, stores) {
  const terms = (stores && stores.length ? stores : DEFAULT_STORES).map((x) => String(x).toLowerCase().trim()).filter(Boolean);
  if (game.source === 'epic') return true;
  const tokens = String(game.platform).toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  return tokens.some((tok) => terms.some((term) => tok.includes(term)));
}

// ---------- Fetching ----------
async function getJson(url, fetchFn = fetch, timeoutMs = 15_000) {
  const res = await fetchFn(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Collect current free games from the enabled sources. Never throws; failed sources are reported in `errors`. */
/** Epic free games: try the main host, then the IPv4 fallback host. Throws the first error if both fail. */
async function getEpicJson(fetchFn = fetch) {
  try { return await getJson(EPIC_URL, fetchFn); } catch (first) {
    try { return await getJson(EPIC_URL_FALLBACK, fetchFn); } catch { throw first; }
  }
}

async function collect({ epic = true, gamerpower = true } = {}, { fetchFn = fetch, nowTs = Date.now() } = {}) {
  const games = []; const errors = [];
  const jobs = [];
  if (epic) jobs.push(getEpicJson(fetchFn).then((j) => games.push(...parseEpic(j, nowTs)), (e) => errors.push({ source: 'epic', message: e.cause?.code || e.message })));
  if (gamerpower) jobs.push(getJson(GAMERPOWER_URL, fetchFn).then((j) => games.push(...parseGamerPower(j, nowTs)), (e) => errors.push({ source: 'gamerpower', message: e.cause?.code || e.message })));
  await Promise.all(jobs);
  // Epic first (official), then newest GamerPower giveaways first
  games.sort((a, b) => (a.source === b.source ? (b.publishedTs || 0) - (a.publishedTs || 0) : a.source === 'epic' ? -1 : 1));
  return { games, errors };
}

// ---------- Message ----------
function gameMessage(g, game, { pingRoleId = null } = {}) {
  const e = embeds.base(g).setColor(game.source === 'epic' ? 0x0078f2 : 0x2ecc71)
    .setTitle(t(g, 'freegames.title', { title: game.title }).slice(0, 256))
    .setURL(game.url)
    .setDescription(t(g, 'freegames.desc', { title: game.title, platform: game.platform }))
    .addFields(
      { name: t(g, 'freegames.store'), value: game.platform.slice(0, 1000), inline: true },
      { name: t(g, 'freegames.price'), value: game.worth ? t(g, 'freegames.priceValue', { worth: game.worth }) : t(g, 'freegames.free'), inline: true },
      { name: t(g, 'freegames.ends'), value: game.endTs ? `<t:${Math.floor(game.endTs / 1000)}:R> (<t:${Math.floor(game.endTs / 1000)}:f>)` : t(g, 'freegames.noEnd'), inline: true },
    )
    .setFooter({ text: t(g, 'freegames.footer', { source: game.source === 'epic' ? 'Epic Games' : 'GamerPower' }) });
  if (/^https?:\/\//.test(game.image || '')) e.setImage(game.image);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(t(g, 'freegames.button')).setEmoji('🎮').setURL(game.url));
  const payload = { embeds: [e], components: [row], allowedMentions: pingRoleId ? { roles: [pingRoleId], users: [] } : { parse: [] } };
  if (pingRoleId) payload.content = `<@&${pingRoleId}>`;
  return payload;
}

// ---------- Posting ----------
const channelOf = async (guild, id) => id && (guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null));

/**
 * Post games a guild has not seen yet (max `limit` per call). Returns { posted:[game], skipped:{dup,store}, failed }.
 * The DB reservation happens BEFORE sending, so two overlapping polls can never double-post; a failed send releases it for the next poll.
 */
async function postNew(guild, games, { limit = null, nowTs = Date.now() } = {}) {
  const g = guild.id; const s = settings.get(g).freegames;
  const res = { posted: [], skipped: { dup: 0, store: 0 }, failed: 0 };
  const channel = await channelOf(guild, s.channelId);
  if (!channel?.isTextBased?.()) return res;
  const max = limit ?? s.maxPerPoll ?? 3;
  for (const game of games) {
    if (res.posted.length >= max) break;
    if (!matchesStores(game, s.stores)) { res.skipped.store++; continue; }
    if (repo.freegames.has(g, game.key) || repo.freegames.recentTitle(g, game.titleKey, nowTs - TITLE_DEDUPE_MS)) { res.skipped.dup++; continue; }
    if (!repo.freegames.claim(g, game.key, { titleKey: game.titleKey, title: game.title, source: game.source, channelId: channel.id, endTs: game.endTs })) { res.skipped.dup++; continue; }
    try {
      const msg = await channel.send(gameMessage(g, game, { pingRoleId: s.pingRoleId }));
      if (msg?.id) repo.freegames.setMessage(g, game.key, msg.id);
      res.posted.push(game);
    } catch (e) { repo.freegames.release(g, game.key); res.failed++; logger.warn(`[freegames] ${g}: send failed (${e.message})`); if (e.code === 50013 || e.code === 50001 || e.code === 10003) break; }
  }
  return res;
}

/** Scheduler pass: fetch once, post per enabled guild. */
async function poll(client, { fetchFn = fetch, nowTs = Date.now(), limit = null } = {}) {
  const targets = [...client.guilds.cache.values()].filter((guild) => { const s = settings.get(guild.id).freegames; return s.enabled && s.channelId && (s.epic || s.gamerpower); });
  if (!targets.length) return { posted: 0, errors: [] };
  const anyEpic = targets.some((x) => settings.get(x.id).freegames.epic); const anyGp = targets.some((x) => settings.get(x.id).freegames.gamerpower);
  const { games, errors } = await collect({ epic: anyEpic, gamerpower: anyGp }, { fetchFn, nowTs });
  for (const err of errors) logger.warn(`[freegames] source ${err.source} failed: ${err.message}`);
  let posted = 0;
  for (const guild of targets) {
    const s = settings.get(guild.id).freegames;
    const mine = games.filter((x) => (x.source === 'epic' ? s.epic : s.gamerpower));
    const r = await postNew(guild, mine, { limit, nowTs });
    posted += r.posted.length;
    if (r.posted.length) logger.info(`[freegames] ${guild.id}: posted ${r.posted.map((x) => x.title).join(', ')}`);
  }
  repo.freegames.prune(nowTs - PRUNE_MS);
  return { posted, errors };
}

/** /freegames now: list what is free right now (no posting, no dedupe). */
function nowEmbed(g, games, errors = []) {
  const e = embeds.base(g).setColor(0x2ecc71).setTitle(t(g, 'freegames.nowTitle'));
  const lines = games.slice(0, 15).map((x) => `🎮 [${x.title}](${x.url}) — ${x.platform}${x.endTs ? ` • <t:${Math.floor(x.endTs / 1000)}:R>` : ''}`);
  e.setDescription(lines.length ? lines.join('\n') : t(g, 'freegames.nowEmpty'));
  if (errors.length) e.setFooter({ text: t(g, 'freegames.sourceErrors', { sources: errors.map((x) => x.source).join(', ') }) });
  return e;
}

// ---------- Setup ----------
async function ensurePingRole(guild) {
  const s = settings.get(guild.id).freegames;
  let role = s.pingRoleId && guild.roles.cache.get(s.pingRoleId);
  if (!role) role = guild.roles.cache.find((r) => r.name === ROLE_NAME);
  if (!role) role = await guild.roles.create({ name: ROLE_NAME, color: 0x2ecc71, permissions: [], hoist: false, mentionable: true, reason: 'Free games ping role' });
  settings.set(guild.id, 'freegames.pingRoleId', role.id);
  return role;
}

/** Staff setup: channel, optional ping role (existing, or create the default one), optional enable flag. */
async function setup(guild, channel, { pingRole = null, createRole = false, clearPing = false, enabled = null } = {}) {
  const { UserError } = require('../utils/errors');
  if (!channel || !channel.isTextBased?.()) throw new UserError('freegames.badChannel');
  const me = guild.members.me || await guild.members.fetchMe?.();
  const p = me && channel.permissionsFor?.(me);
  if (p && !p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new UserError('freegames.botCantPost', { channel: `<#${channel.id}>` });
  const g = guild.id;
  let role = null;
  if (pingRole) {
    if (pingRole.managed) throw new UserError('freegames.badRole');
    settings.set(g, 'freegames.pingRoleId', pingRole.id); role = pingRole;
  } else if (createRole) role = await ensurePingRole(guild);
  else if (clearPing) settings.set(g, 'freegames.pingRoleId', null);
  settings.set(g, 'freegames.channelId', channel.id);
  if (enabled !== null) settings.set(g, 'freegames.enabled', enabled);
  return { channel, role, settings: settings.get(g).freegames };
}

function parseStores(text) { return String(text || '').split(/[,،\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 20); }

module.exports = {
  EPIC_URL, EPIC_URL_FALLBACK, GAMERPOWER_URL, ROLE_NAME, DEFAULT_STORES, isStaff, titleKeyOf, cleanGiveawayTitle, parseGpDate, parseEpic, parseGamerPower, matchesStores,
  collect, gameMessage, postNew, poll, nowEmbed, ensurePingRole, setup, parseStores,
};
