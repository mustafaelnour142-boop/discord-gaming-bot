'use strict';
/**
 * Live-stream & upload alerts.
 *  - YouTube: free public channel RSS feed (youtube.com/feeds/videos.xml?channel_id=UC…). New entries are
 *    uploads, Shorts or live streams; a best-effort check of the watch page labels live streams.
 *  - Twitch: official Helix API, only when TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET are set (app access token).
 *  - Reddit: public RSS feeds (r/<sub> or u/<user> posts), no credentials.
 *  - Kick: official public API (api.kick.com), only when KICK_CLIENT_ID + KICK_CLIENT_SECRET are set (app token).
 *  - TikTok: intentionally unsupported — no official public API for live/upload status; scraping is fragile and
 *    against its terms.
 * Duplicates: every item id is stored in news_seen under 'stream:<platform>:<channel>'. A source seen for the
 * first time is seeded silently, so adding a creator never floods old videos.
 */
const Parser = require('rss-parser');
const settings = require('../db/repositories/settings');
const { streams, stats } = require('../db/repositories');
const embeds = require('../utils/embeds');
const { t } = require('../utils/i18n');
const { truncate } = require('../utils/helpers');
const logger = require('../utils/logger');

const UA = 'Mozilla/5.0 (compatible; discord-gaming-bot/1.0)';
const YT_HEADERS = { 'User-Agent': UA, 'Accept-Language': 'en', Cookie: 'CONSENT=YES+1; SOCS=CAI' };
const parser = new Parser({ timeout: 10_000, headers: { 'User-Agent': UA }, customFields: { item: [['yt:videoId', 'videoId'], ['media:group', 'media']] } });
const YT_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const PLATFORM = {
  youtube: { emoji: '▶️', color: 0xff0000, label: 'YouTube' },
  twitch: { emoji: '🟣', color: 0x9146ff, label: 'Twitch' },
  kick: { emoji: '🟢', color: 0x53fc18, label: 'Kick' },
  reddit: { emoji: '🟠', color: 0xff4500, label: 'Reddit' },
};

const twitchEnabled = () => Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
const kickEnabled = () => Boolean(process.env.KICK_CLIENT_ID && process.env.KICK_CLIENT_SECRET);
const sourceKey = (platform, channelId) => `stream:${platform}:${String(channelId).toLowerCase()}`;
const feedUrl = (channelId) => `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;

/** Parse user input into a YouTube channel id, or a handle to resolve. Pure. */
function parseYouTubeInput(input) {
  const s = String(input || '').trim();
  if (YT_ID_RE.test(s)) return { channelId: s };
  const m = s.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i);
  if (m) return { channelId: m[1] };
  const h = s.match(/(?:youtube\.com\/)?@([A-Za-z0-9._-]{3,100})/i);
  if (h) return { handle: h[1] };
  return null;
}

/** Parse a Twitch login from a name or URL. Pure. */
function parseTwitchInput(input) {
  const s = String(input || '').trim().replace(/^@/, '');
  const m = s.match(/twitch\.tv\/([A-Za-z0-9_]{3,25})/i);
  const login = (m ? m[1] : s).toLowerCase();
  return /^[a-z0-9_]{3,25}$/.test(login) ? login : null;
}

/** Normalize a YouTube RSS feed into items. Pure (given the parsed feed). */
function normalizeYouTube(feed) {
  return (feed?.items || []).slice(0, 15).map((it) => {
    const videoId = it.videoId || String(it.id || '').replace('yt:video:', '');
    return {
      id: videoId, title: it.title || '', url: it.link || `https://www.youtube.com/watch?v=${videoId}`,
      author: it.author || feed.title || '', image: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null,
      date: it.isoDate || it.pubDate || null, short: /\/shorts\//.test(it.link || ''),
    };
  }).filter((x) => x.id);
}

async function fetchYouTube(channelId) {
  const feed = await parser.parseURL(feedUrl(channelId));
  return { title: feed.title || channelId, items: normalizeYouTube(feed) };
}

/** Resolve @handle → channel id via the channel page canonical link (one-time, at /streams add). */
async function resolveHandle(handle) {
  const res = await fetch(`https://www.youtube.com/@${encodeURIComponent(handle)}`, { headers: YT_HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;
  const html = await res.text();
  return html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/)?.[1]
    || html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/)?.[1] || html.match(/"channelId":"(UC[A-Za-z0-9_-]{22})"/)?.[1] || null;
}

/** Best-effort: is this video a live stream (live now or upcoming)? Falls back to false. */
async function youtubeLiveState(videoId) {
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, { headers: YT_HEADERS, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const html = await res.text();
    if (/"isLiveNow":true/.test(html)) return 'live';
    if (/"isUpcoming":true/.test(html)) return 'upcoming';
    return null;
  } catch { return null; }
}

// ---- Twitch (Helix) ----
let twitchToken = null; let twitchTokenExp = 0;
async function twitchAuth() {
  if (twitchToken && Date.now() < twitchTokenExp - 60_000) return twitchToken;
  const body = new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: 'client_credentials' });
  const res = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`twitch auth ${res.status}`);
  const j = await res.json();
  twitchToken = j.access_token; twitchTokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return twitchToken;
}
async function helix(path) {
  const token = await twitchAuth();
  const res = await fetch(`https://api.twitch.tv/helix/${path}`, { headers: { 'Client-Id': process.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) { twitchToken = null; throw new Error('twitch 401'); }
  if (!res.ok) throw new Error(`twitch ${res.status}`);
  return res.json();
}
async function twitchUser(login) { const j = await helix(`users?login=${encodeURIComponent(login)}`); return j.data?.[0] || null; }
/** Live streams for up to 100 logins per request. */
async function twitchLive(logins) {
  const out = [];
  for (let i = 0; i < logins.length; i += 100) {
    const q = logins.slice(i, i + 100).map((l) => `user_login=${encodeURIComponent(l)}`).join('&');
    const j = await helix(`streams?${q}`);
    out.push(...(j.data || []));
  }
  return out;
}


// ---- Kick (official public API, app token via client credentials) ----
let kickToken = null; let kickTokenExp = 0;
function parseKickInput(input) {
  const s = String(input || '').trim().replace(/^@/, '');
  const m = s.match(/kick\.com\/([A-Za-z0-9_-]{2,30})/i);
  const slug = (m ? m[1] : s).toLowerCase();
  return /^[a-z0-9_-]{2,30}$/.test(slug) ? slug : null;
}
async function kickAuth() {
  if (kickToken && Date.now() < kickTokenExp - 60_000) return kickToken;
  const body = new URLSearchParams({ client_id: process.env.KICK_CLIENT_ID, client_secret: process.env.KICK_CLIENT_SECRET, grant_type: 'client_credentials' });
  const res = await fetch('https://id.kick.com/oauth/token', { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`kick auth ${res.status}`);
  const j = await res.json();
  kickToken = j.access_token; kickTokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return kickToken;
}
async function kickApi(path) {
  const token = await kickAuth();
  const res = await fetch(`https://api.kick.com/public/v1/${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) { kickToken = null; throw new Error('kick 401'); }
  if (!res.ok) throw new Error(`kick ${res.status}`);
  return res.json();
}
/** Normalize a Kick channel payload; live item or null. Pure. */
function normalizeKickChannel(ch) {
  if (!ch) return null;
  const slug = ch.slug || ch.username || '';
  const stream = ch.stream || ch.livestream || null;
  const live = Boolean(ch.is_live ?? stream?.is_live ?? stream);
  return {
    slug, name: ch.username || slug, live,
    item: live && stream ? {
      id: String(stream.id || stream.start_time || slug), title: stream.session_title || stream.title || ch.stream_title || slug,
      url: `https://kick.com/${slug}`, author: ch.username || slug,
      game: stream.category?.name || ch.category?.name, viewers: stream.viewer_count,
      image: stream.thumbnail || ch.banner_picture || null,
    } : null,
  };
}
async function kickChannel(slug) {
  const j = await kickApi(`channels?slug=${encodeURIComponent(slug)}`);
  const ch = (j.data || j.channels || [])[0] || null;
  return normalizeKickChannel(ch);
}
async function pollKick(client) {
  if (!kickEnabled()) return;
  for (const [slug, rows] of group(streams.byPlatform('kick'))) {
    let ch;
    try { ch = await kickChannel(rows[0].channel_id); } catch (e) { logger.warn('[streams] kick', slug, e.message); continue; }
    if (!ch?.item) continue;
    const src = sourceKey('kick', slug);
    if (stats.newsSeen(src, ch.item.id)) continue;
    stats.markNews(src, ch.item.id);
    await announce(client, rows, ch.item, 'live');
  }
}

// ---- Reddit (public RSS) ----
/** Parse r/name, u/name or a reddit URL. Pure. Returns 'r:name' | 'u:name' | null. */
function parseRedditInput(input) {
  const s = String(input || '').trim();
  const m = s.match(/(?:reddit\.com\/)?(r|u|user)\/([A-Za-z0-9_-]{2,30})/i) || s.match(/^([A-Za-z0-9_-]{2,30})$/);
  if (!m) return null;
  const kind = m[2] ? (m[1].toLowerCase() === 'r' ? 'r' : 'u') : 'r';
  return `${kind}:${(m[2] || m[1]).toLowerCase()}`;
}
const redditFeedUrl = (id) => { const [k, n] = String(id).split(':'); return `https://www.reddit.com/${k === 'u' ? 'user' : 'r'}/${n}/.rss`; };
function normalizeReddit(feed, id) {
  return (feed?.items || []).slice(0, 15).map((it) => ({
    id: String(it.id || it.link || ''), title: it.title || '', url: it.link || '',
    author: it.author || id, date: it.isoDate || it.pubDate || null,
  })).filter((x) => x.id && x.url);
}
async function fetchReddit(id) {
  const feed = await parser.parseURL(redditFeedUrl(id));
  return { title: feed.title || id, items: normalizeReddit(feed, id) };
}
async function pollReddit(client) {
  for (const [id, rows] of group(streams.byPlatform('reddit'))) {
    let feed;
    try { feed = await fetchReddit(rows[0].channel_id); } catch (e) { logger.debug(`[streams] reddit ${id}`, e.message); continue; }
    const recent = Date.now() - 3 * 864e5;
    for (const item of freshItems(sourceKey('reddit', id), feed.items)) {
      if (item.date && Date.parse(item.date) < recent) continue;
      await announce(client, rows, item, 'post');
    }
  }
}
function alertEmbed(guildId, creator, item, kind) {
  const p = PLATFORM[creator.platform];
  const name = item.author || creator.name || creator.channel_id;
  const e = embeds.base(guildId).setColor(p.color)
    .setAuthor({ name: `${p.emoji} ${p.label} • ${name}`.slice(0, 256) })
    .setTitle(truncate(item.title || name, 250)).setURL(item.url)
    .setDescription(t(guildId, `streams.kind.${kind}`, { name }));
  if (item.game) e.addFields({ name: t(guildId, 'streams.playing'), value: truncate(item.game, 100), inline: true });
  if (item.viewers !== undefined) e.addFields({ name: t(guildId, 'streams.viewers'), value: String(item.viewers), inline: true });
  if (item.image) e.setImage(item.image);
  return e;
}

/** Post an alert to every guild following this creator source. */
async function announce(client, rows, item, kind) {
  for (const row of rows) {
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) continue;
    const s = settings.get(guild.id);
    if (s.streams?.enabled === false) continue;
    const chId = row.announce_channel || s.channels.streams;
    const ch = chId && guild.channels.cache.get(chId);
    if (!ch?.isTextBased()) continue;
    const role = row.ping_role || s.streams?.pingRole;
    await ch.send({ content: role ? `<@&${role}>` : undefined, embeds: [alertEmbed(guild.id, row, item, kind)], allowedMentions: { roles: role ? [role] : [] } })
      .catch((e) => logger.debug('[streams] send', e.message));
  }
}

function group(rows) { const m = new Map(); for (const r of rows) { const k = r.channel_id.toLowerCase(); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; }

/**
 * Decide which items are new for a source and mark them seen. First sight of a source seeds silently.
 * Pure apart from the seen-store, which is injected (tested). Returns items to announce, oldest first.
 */
function freshItems(src, items, store = stats) {
  const firstRun = !store.sourceKnown(src);
  const out = [];
  for (const item of [...items].reverse()) {
    if (!item.id || store.newsSeen(src, item.id)) continue;
    store.markNews(src, item.id);
    if (!firstRun) out.push(item);
  }
  if (firstRun && !items.length) store.markNews(src, '__init__');
  return out;
}

async function pollYouTube(client) {
  for (const [channelId, rows] of group(streams.byPlatform('youtube'))) {
    const src = sourceKey('youtube', channelId);
    let feed;
    try { feed = await fetchYouTube(rows[0].channel_id); } catch (e) { logger.debug(`[streams] yt ${channelId}`, e.message); continue; }
    const recent = Date.now() - 3 * 864e5; // ignore re-surfaced old entries
    for (const item of freshItems(src, feed.items)) {
      if (item.date && Date.parse(item.date) < recent) continue;
      const live = item.short ? null : await youtubeLiveState(item.id);
      await announce(client, rows, item, live || (item.short ? 'short' : 'upload'));
    }
  }
}

async function pollTwitch(client) {
  if (!twitchEnabled()) return;
  const byLogin = group(streams.byPlatform('twitch'));
  if (!byLogin.size) return;
  let live;
  try { live = await twitchLive([...byLogin.keys()]); } catch (e) { logger.warn('[streams] twitch', e.message); return; }
  for (const st of live) {
    const login = String(st.user_login).toLowerCase();
    const rows = byLogin.get(login); if (!rows) continue;
    const src = sourceKey('twitch', login);
    const item = { id: st.id, title: st.title, url: `https://www.twitch.tv/${login}`, author: st.user_name, game: st.game_name, viewers: st.viewer_count,
      image: st.thumbnail_url ? `${st.thumbnail_url.replace('{width}', '1280').replace('{height}', '720')}?t=${Date.now()}` : null };
    // Twitch: only currently-live streams are returned, so a new stream id = a new broadcast. No silent seeding needed
    // beyond the stream id itself (a restart during a stream will not re-post: the id is stored).
    if (stats.newsSeen(src, item.id)) continue;
    stats.markNews(src, item.id);
    await announce(client, rows, item, 'live');
  }
}

async function poll(client) {
  await pollYouTube(client);
  await pollTwitch(client);
  await pollKick(client);
  await pollReddit(client);
}

module.exports = { __announceForTests: announce, poll, pollYouTube, pollTwitch, fetchYouTube, resolveHandle, parseYouTubeInput, parseTwitchInput, normalizeYouTube, freshItems, twitchEnabled, twitchUser, kickEnabled, kickChannel, parseKickInput, normalizeKickChannel, pollKick, parseRedditInput, normalizeReddit, fetchReddit, pollReddit, alertEmbed, sourceKey, PLATFORM };
