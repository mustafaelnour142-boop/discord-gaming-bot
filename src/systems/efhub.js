'use strict';
/**
 * eFHUB feed (https://efhub.com — independent eFootball player database / community site, X: @eFHUBx).
 *
 * What it does (per guild, in the configured eFootball channel):
 *  1. Keeps ONE pinned panel with link buttons (site, player database, new players, packs, articles, managers, iPhone app, Android app, X).
 *  2. Every 30 minutes it checks eFHUB for NEW packs (/packs/<slug>) and NEW articles (/articles/<slug>) and posts each one as an embed
 *     (title, image when available, short description, date) with a link button to the eFHUB page.
 *
 * Data sources (real data only, no mock data):
 *  - packs:    https://efhub.com/sitemap.xml  (the site publishes no RSS/API for packs; the packs list in the UI is behind an API that returns 403 to non-browser clients, which we do not try to bypass)
 *  - articles: https://efhub.com/articles     (server-rendered list, newest first; slugs start with the date: YYMMDD_n-title)
 *  - details:  the og:title / og:description / og:image tags + player cards of the item page itself.
 * Politeness: honest User-Agent, robots.txt allows crawling (Crawl-delay 5 s → we make at most ~2 list requests + <=2 item pages per 30 min poll),
 *  list responses cached 10 min, sitemap fetched conditionally (ETag / Last-Modified), item pages cached in memory for 6 h.
 *  A 403 / 429 / 5xx / Cloudflare challenge pauses polling for 2 hours (logged, never throws).
 * Dedupe: table efhub_posted (guild + kind + slug). The first run seeds everything that already exists WITHOUT posting and posts only the newest
 *  pack and the newest article (so the feed visibly starts). Later: at most maxPerPoll (default 2) per kind per poll; older overflow is marked as seen, never drip-posted.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType } = require('discord.js');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const kalja = require('./kalja');

const SITE = 'https://efhub.com';
const LINKS = {
  site: SITE, players: SITE + '/players', newPlayers: SITE + '/new-players', packs: SITE + '/packs', articles: SITE + '/articles', managers: SITE + '/managers',
  ios: 'https://apps.apple.com/app/id1591724001', android: 'https://play.google.com/store/apps/details?id=com.nova.peshub22', x: 'https://x.com/eFHUBx',
};
const HEADERS = { 'user-agent': 'TeamFalconsBot-eFHUBFeed/1.0 (Discord community bot; polls every 30 min; contact via server staff)', accept: 'text/html,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en' };
const LIST_TTL_MS = 10 * 60_000;
const DETAIL_TTL_MS = 6 * 3600_000;
const BLOCK_PAUSE_MS = 2 * 3600_000;
const PRUNE_MS = 365 * 864e5;
const PACK_WINDOW = 40; // newest N packs of the sitemap considered "recent"
const ARTICLE_WINDOW = 20;
const isStaff = kalja.isAdmin;

// ---------- Pure helpers ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeHtml(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return Number.isFinite(n) ? String.fromCodePoint(n) : m; } catch { return m; } }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Pack slugs (newest first, as the site orders its sitemap), english URLs only: https://efhub.com/packs/<slug>. */
function parsePackSlugs(xml) {
  const out = []; const seen = new Set();
  for (const m of String(xml || '').matchAll(/<loc>\s*https:\/\/efhub\.com\/packs\/([a-z0-9][a-z0-9-]*)\s*<\/loc>/gi)) {
    const slug = m[1].toLowerCase();
    if (!seen.has(slug)) { seen.add(slug); out.push(slug); }
  }
  return out;
}

/** Article slugs from the /articles page, newest first. Real articles start with YYMMDD_n- (e.g. 261216_1-ribery-s-final-rating); "cover" etc. are ignored. */
function parseArticleSlugs(html) {
  const found = new Set();
  for (const m of String(html || '').matchAll(/href="\/articles\/(\d{6}_\d+-[a-z0-9-]+)"/gi)) found.add(m[1].toLowerCase());
  const key = (s) => { const [d, rest] = s.split('_'); return Number(d) * 1000 + (parseInt(rest, 10) || 0); };
  return [...found].sort((a, b) => key(b) - key(a));
}

/** "...-14-dec-26" → ms (UTC midnight) or null. */
function packDateOf(slug) {
  const m = String(slug).match(/(?:^|-)(\d{1,2})-(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)-(\d{2})$/i);
  if (!m) return null;
  const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
  const ts = Date.UTC(2000 + Number(m[3]), mon, Number(m[1]));
  return Number.isFinite(ts) ? ts : null;
}
/** "261216_1-title" → ms (UTC midnight of 2026-12-16) or null. */
function articleDateOf(slug) {
  const m = String(slug).match(/^(\d{2})(\d{2})(\d{2})_/);
  if (!m) return null;
  const ts = Date.UTC(2000 + Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ts) ? ts : null;
}

function metaOf(html, prop) {
  const s = String(html || '');
  const re = new RegExp('<meta\\s+(?:property|name)="' + prop.replace(':', '\\:') + '"\\s+content="([^"]*)"', 'i');
  const m = s.match(re); return m ? decodeHtml(m[1]).trim() : null;
}

const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };

/** Player cards of a pack page: [{ id, name, rating, pos, img }] sorted by rating (best first). */
function parsePackPlayers(html) {
  const out = [];
  const re = /href="\/players\/(\d+)"[^>]*>\s*<div[^>]*>\s*<img src="([^"]+)" alt="([^"]*)"[\s\S]{0,900}?<span[^>]*>(\d{2,3})<\/span><span[^>]*>([A-Z]{2,3})<\/span>/g;
  const seen = new Set();
  for (const m of String(html || '').matchAll(re)) {
    if (seen.has(m[1])) continue; seen.add(m[1]);
    out.push({ id: m[1], img: safeUrl(decodeHtml(m[2])), name: decodeHtml(m[3]).trim(), rating: Number(m[4]), pos: m[5] });
  }
  return out.sort((a, b) => b.rating - a.rating);
}

/** Build the item (title, description, image, date…) from an item page. Returns null when the page has no usable title. */
function parseItem(kind, slug, html) {
  const url = SITE + (kind === 'pack' ? '/packs/' : '/articles/') + slug;
  let title = metaOf(html, 'og:title') || (String(html).match(/<title>([^<]*)<\/title>/i) || [])[1];
  title = decodeHtml(title || '').replace(/\s*[|—–-]\s*eFHUB(\s*\|\s*eFHUB)?\s*$/i, '').trim();
  if (!title) return null;
  const description = (metaOf(html, 'og:description') || '').trim();
  const item = { kind, slug, url, title, description, image: null, thumb: null, ts: null, players: [] };
  if (kind === 'pack') {
    item.players = parsePackPlayers(html);
    item.thumb = item.players[0]?.img || null;
    item.ts = packDateOf(slug);
  } else {
    const og = safeUrl(metaOf(html, 'og:image') || '');
    item.image = og && !/\/efhub-logo\.png$/i.test(og) ? og : null;
    const tm = String(html).match(/<time[^>]*dateTime="(\d{4}-\d{2}-\d{2})"/i);
    item.ts = (tm && Date.parse(tm[1] + 'T00:00:00Z')) || articleDateOf(slug);
  }
  return item;
}

// ---------- Fetching (never throws out of loadFeed / getItem) ----------
class BlockedError extends Error {}
let blockedUntil = 0;
const listCache = { sitemap: { at: 0, slugs: [], etag: null, lastModified: null }, articles: { at: 0, slugs: [] } };
const detailCache = new Map();

async function fetchText(url, { fetchFn = fetch, timeoutMs = 20_000, extra = {} } = {}) {
  const res = await fetchFn(url, { headers: { ...HEADERS, ...extra }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (res.status === 304) return { status: 304, text: '', res };
  if ([403, 429, 503].includes(res.status)) throw new BlockedError('HTTP ' + res.status);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const text = await res.text();
  if (/<title>\s*Just a moment/i.test(text.slice(0, 2000))) throw new BlockedError('Cloudflare challenge');
  return { status: res.status, text, res };
}

/** Current packs + articles of eFHUB. Returns { packs:[slug], articles:[slug], errors:[{source,message}] }. Lists are cached 10 min. */
async function loadFeed({ fetchFn = fetch, nowTs = Date.now(), force = false } = {}) {
  const errors = [];
  if (nowTs < blockedUntil) return { packs: listCache.sitemap.slugs.slice(0, PACK_WINDOW), articles: listCache.articles.slugs.slice(0, ARTICLE_WINDOW), errors: [{ source: 'efhub', message: 'paused after a block until ' + new Date(blockedUntil).toISOString() }], paused: true };
  const handle = (source, e) => { errors.push({ source, message: e.message }); if (e instanceof BlockedError) { blockedUntil = nowTs + BLOCK_PAUSE_MS; logger.warn('[efhub] ' + source + ' blocked (' + e.message + '); pausing 2 h'); } else logger.warn('[efhub] ' + source + ' failed: ' + e.message); };
  const sm = listCache.sitemap;
  if (force || nowTs - sm.at > LIST_TTL_MS) {
    try {
      const extra = {}; if (sm.etag) extra['if-none-match'] = sm.etag; else if (sm.lastModified) extra['if-modified-since'] = sm.lastModified;
      const r = await fetchText(SITE + '/sitemap.xml', { fetchFn, extra });
      if (r.status !== 304) {
        const slugs = parsePackSlugs(r.text);
        if (!slugs.length) throw new Error('sitemap has no packs');
        sm.slugs = slugs; sm.etag = r.res.headers?.get?.('etag') || null; sm.lastModified = r.res.headers?.get?.('last-modified') || null;
      }
      sm.at = nowTs;
    } catch (e) { handle('packs', e); }
  }
  const ar = listCache.articles;
  if (!(nowTs < blockedUntil) && (force || nowTs - ar.at > LIST_TTL_MS)) {
    try {
      const r = await fetchText(SITE + '/articles', { fetchFn });
      const slugs = parseArticleSlugs(r.text);
      if (!slugs.length) throw new Error('articles page has no articles');
      ar.slugs = slugs; ar.at = nowTs;
    } catch (e) { handle('articles', e); }
  }
  return { packs: sm.slugs.slice(0, PACK_WINDOW), articles: ar.slugs.slice(0, ARTICLE_WINDOW), errors };
}

/** One item page → item (cached 6 h). Returns null on failure. */
async function getItem(kind, slug, { fetchFn = fetch, nowTs = Date.now() } = {}) {
  const key = kind + ':' + slug;
  const hit = detailCache.get(key);
  if (hit && nowTs - hit.at < DETAIL_TTL_MS) return hit.item;
  if (nowTs < blockedUntil) return null;
  try {
    const r = await fetchText(SITE + (kind === 'pack' ? '/packs/' : '/articles/') + slug, { fetchFn });
    const item = parseItem(kind, slug, r.text);
    if (!item) return null;
    if (detailCache.size > 200) detailCache.delete(detailCache.keys().next().value);
    detailCache.set(key, { at: nowTs, item });
    return item;
  } catch (e) {
    if (e instanceof BlockedError) { blockedUntil = nowTs + BLOCK_PAUSE_MS; logger.warn('[efhub] item page blocked (' + e.message + '); pausing 2 h'); } else logger.warn('[efhub] item ' + key + ' failed: ' + e.message);
    return null;
  }
}

// ---------- Messages ----------
const linkBtn = (label, url, emoji) => { const b = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label.slice(0, 80)).setURL(url); if (emoji) b.setEmoji(emoji); return b; };

function itemMessage(g, item) {
  const isPack = item.kind === 'pack';
  const e = embeds.base(g).setColor(isPack ? 0x1f8bff : 0x00b894)
    .setTitle(t(g, isPack ? 'efhub.packTitle' : 'efhub.articleTitle', { title: item.title }).slice(0, 256))
    .setURL(item.url)
    .setFooter({ text: t(g, 'efhub.footer') });
  let desc = item.description || '';
  if (isPack && item.players.length) {
    const top = item.players.slice(0, 8).map((p) => '⭐ **' + p.rating + '** ' + p.pos + ' — ' + p.name).join('\n');
    const more = item.players.length > 8 ? '\n' + t(g, 'efhub.andMore', { n: item.players.length - 8 }) : '';
    desc = (desc ? desc + '\n\n' : '') + top + more;
  }
  if (desc) e.setDescription(desc.slice(0, 1800));
  if (item.ts) e.addFields({ name: t(g, 'efhub.date'), value: '<t:' + Math.floor(item.ts / 1000) + ':D>', inline: true });
  if (isPack) e.addFields({ name: t(g, 'efhub.players'), value: String(item.players.length || '—'), inline: true });
  if (item.image) e.setImage(item.image);
  if (item.thumb) e.setThumbnail(item.thumb);
  const row = new ActionRowBuilder().addComponents(linkBtn(t(g, isPack ? 'efhub.openPack' : 'efhub.openArticle'), item.url, isPack ? '📦' : '📰'));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

function panelComponents(g) {
  return [
    new ActionRowBuilder().addComponents(
      linkBtn(t(g, 'efhub.btn.site'), LINKS.site, '🌐'), linkBtn(t(g, 'efhub.btn.players'), LINKS.players, '👥'), linkBtn(t(g, 'efhub.btn.newPlayers'), LINKS.newPlayers, '🆕'),
      linkBtn(t(g, 'efhub.btn.packs'), LINKS.packs, '📦'), linkBtn(t(g, 'efhub.btn.articles'), LINKS.articles, '📰')),
    new ActionRowBuilder().addComponents(
      linkBtn(t(g, 'efhub.btn.managers'), LINKS.managers, '🧑‍💼'), linkBtn('eFHUB App (iPhone)', LINKS.ios, '📱'), linkBtn('eFHUB App (Android)', LINKS.android, '🤖'), linkBtn('@eFHUBx', LINKS.x, '🐦')),
  ];
}
function panelEmbed(g) {
  return embeds.base(g).setColor(0x1f8bff).setTitle(t(g, 'efhub.panelTitle')).setDescription(t(g, 'efhub.panelDesc')).setFooter({ text: t(g, 'efhub.panelFooter') });
}
const panelPayload = (g) => ({ embeds: [panelEmbed(g)], components: panelComponents(g), allowedMentions: { parse: [] } });
const panelSig = (g) => JSON.stringify(panelPayload(g).embeds[0].toJSON(), (k, v) => (k === 'timestamp' ? undefined : v)) + JSON.stringify(panelPayload(g).components.map((r) => r.toJSON()));

// ---------- Channel / panel ----------
const channelOf = async (guild, id) => id && (guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null));

/** Default channel: the guild's own "eFootball" text channel (name is exactly "efootball" after stripping emoji/separators; leaderboard/review channels don't match). */
function findDefaultChannel(guild) {
  const norm = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return [...guild.channels.cache.values()].find((c) => c.type === ChannelType.GuildText && norm(c.name) === 'efootball') || null;
}

function canPost(guild, channel) {
  const me = guild.members?.me;
  const p = me && channel.permissionsFor?.(me);
  return !p || p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]);
}

/** Post the pinned panel, or edit it in place (re-post when deleted or changed). Never throws. Returns 'posted'|'edited'|'same'|'none'|'error'. */
async function ensurePanel(guild, { force = false } = {}) {
  const g = guild.id;
  try {
    const s = settings.get(g).efhub;
    const channel = await channelOf(guild, s.channelId);
    if (!channel?.isTextBased?.()) return 'none';
    const sig = panelSig(g);
    if (s.panelMessageId && s.panelChannelId === channel.id) {
      if (!force && s.panelSig === sig) return 'same';
      try {
        await (channel.messages.edit ? channel.messages.edit(s.panelMessageId, panelPayload(g)) : (await channel.messages.fetch(s.panelMessageId)).edit(panelPayload(g)));
        settings.set(g, 'efhub.panelSig', sig);
        return 'edited';
      } catch (e) {
        if (e.code !== 10008 && !/unknown message/i.test(e.message || '')) { logger.warn('[efhub] panel edit failed: ' + e.message); return 'error'; }
      }
    }
    const msg = await channel.send(panelPayload(g));
    settings.set(g, 'efhub.panelMessageId', msg.id); settings.set(g, 'efhub.panelChannelId', channel.id); settings.set(g, 'efhub.panelSig', sig);
    await msg.pin?.().catch((e) => logger.warn('[efhub] pin failed: ' + e.message));
    return 'posted';
  } catch (e) { logger.warn('[efhub] panel: ' + e.message); return 'error'; }
}

// ---------- Posting ----------
/**
 * Post what this guild has not seen. First run per kind = seed (mark all known as seen) and post only the newest one.
 * The DB reservation happens BEFORE sending (no double-post on overlapping polls); a failed send releases it for the next poll.
 */
async function postNew(guild, feed, { fetchFn = fetch, nowTs = Date.now(), limit = null } = {}) {
  const g = guild.id; const s = settings.get(g).efhub;
  const res = { posted: [], seeded: 0, failed: 0 };
  const channel = await channelOf(guild, s.channelId);
  if (!channel?.isTextBased?.()) return res;
  const max = limit ?? s.maxPerPoll ?? 2;
  for (const [kind, flag, slugs] of [['pack', s.packs, feed.packs], ['article', s.articles, feed.articles]]) {
    if (flag === false || !slugs.length) continue;
    const first = repo.efhub.count(g, kind) === 0;
    const fresh = slugs.filter((slug) => !repo.efhub.has(g, kind, slug)); // newest first
    const keep = first ? 1 : max;
    const toPost = fresh.slice(0, keep).reverse(); // oldest → newest
    for (const slug of fresh.slice(keep)) if (repo.efhub.claim(g, kind, slug, { posted: 0, channelId: channel.id })) res.seeded++; // overflow / first-run backlog: known, never posted
    for (const slug of toPost) {
      if (!repo.efhub.claim(g, kind, slug, { channelId: channel.id })) continue;
      const item = await getItem(kind, slug, { fetchFn, nowTs });
      if (!item) { repo.efhub.release(g, kind, slug); res.failed++; continue; }
      try {
        const msg = await channel.send(itemMessage(g, item));
        repo.efhub.setMessage(g, kind, slug, msg?.id || null);
        repo.efhub.setInfo(g, kind, slug, item.title, item.url);
        res.posted.push(item);
      } catch (e) {
        repo.efhub.release(g, kind, slug); res.failed++; logger.warn('[efhub] ' + g + ': send failed (' + e.message + ')');
        if (e.code === 50013 || e.code === 50001 || e.code === 10003) break;
      }
    }
  }
  return res;
}

/** Pick the default channel the first time (only when none is configured and none was ever set up). */
function bootstrap(guild) {
  const g = guild.id; const s = settings.get(g).efhub;
  if (s.channelId || s.bootstrapped) return false;
  const ch = findDefaultChannel(guild);
  if (!ch || !canPost(guild, ch)) return false;
  settings.set(g, 'efhub.channelId', ch.id); settings.set(g, 'efhub.bootstrapped', true);
  logger.info('[efhub] default channel #' + ch.name + ' (' + ch.id + ') for guild ' + g);
  return true;
}

/** Scheduler pass: panel check per guild, fetch once, post per enabled guild. Never throws. */
async function poll(client, { fetchFn = fetch, nowTs = Date.now(), limit = null, force = false } = {}) {
  const targets = [];
  for (const guild of client.guilds.cache.values()) {
    try { bootstrap(guild); } catch (e) { logger.warn('[efhub] bootstrap: ' + e.message); }
    const s = settings.get(guild.id).efhub;
    if (s.enabled !== false && s.channelId) targets.push(guild);
  }
  if (!targets.length) return { posted: 0, errors: [] };
  for (const guild of targets) await ensurePanel(guild);
  const feed = await loadFeed({ fetchFn, nowTs, force });
  let posted = 0;
  for (const guild of targets) {
    try {
      const r = await postNew(guild, feed, { fetchFn, nowTs, limit });
      posted += r.posted.length;
      if (r.posted.length || r.seeded) logger.info('[efhub] ' + guild.id + ': posted ' + r.posted.map((x) => x.title).join(' | ') + ' (seeded ' + r.seeded + ')');
    } catch (e) { logger.warn('[efhub] post: ' + e.message); }
  }
  try { repo.efhub.prune(nowTs - PRUNE_MS); } catch { /* ignore */ }
  return { posted, errors: feed.errors };
}

/** Staff: set the channel, (re)post the panel, enable. Throws UserError. */
async function setup(guild, channel, { enabled = true } = {}) {
  const { UserError } = require('../utils/errors');
  if (!channel?.isTextBased?.()) throw new UserError('efhub.badChannel');
  if (!canPost(guild, channel)) throw new UserError('efhub.botCantPost', { channel: '<#' + channel.id + '>' });
  const g = guild.id; const prev = settings.get(g).efhub;
  if (prev.channelId !== channel.id) { settings.set(g, 'efhub.panelMessageId', null); settings.set(g, 'efhub.panelChannelId', null); }
  settings.set(g, 'efhub.channelId', channel.id); settings.set(g, 'efhub.bootstrapped', true);
  if (enabled !== null) settings.set(g, 'efhub.enabled', enabled);
  const panel = await ensurePanel(guild, { force: true });
  return { panel, settings: settings.get(g).efhub };
}

module.exports = {
  SITE, LINKS, isStaff, decodeHtml, parsePackSlugs, parseArticleSlugs, packDateOf, articleDateOf, parsePackPlayers, parseItem,
  loadFeed, getItem, itemMessage, panelPayload, panelComponents, panelEmbed, ensurePanel, postNew, poll, setup, bootstrap, findDefaultChannel, canPost,
  _reset() { blockedUntil = 0; listCache.sitemap = { at: 0, slugs: [], etag: null, lastModified: null }; listCache.articles = { at: 0, slugs: [] }; detailCache.clear(); },
  _blockedUntil: () => blockedUntil,
};
