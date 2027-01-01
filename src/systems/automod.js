'use strict';
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { moderation } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logging = require('./logging');
const perms = require('../utils/permissions');
const logger = require('../utils/logger');
const linkResolve = require('./linkResolve');

const spamBuckets = new Map(); // guild:user -> timestamps
const repeatBuckets = new Map(); // guild:user -> [{ts, norm, message}] identical-content repeats
const INVITE_RE = /(discord\.gg|discord(?:app)?\.com\/invite)\/[\w-]+/i;
// Links with a scheme, www. links, and bare domains (bit.ly/abc, evil.com/x).
// Bare domains need a known TLD (or a known shortener host) so ordinary text
// like "node.js" or "version 1.2" is not treated as a link.
const TLDS = 'com|net|org|io|gg|me|ly|co|app|dev|xyz|info|site|online|top|club|live|stream|click|link|fun|store|tech|ai|tv|cc|to|be|gl|gd|gy|at|id|in|ru|su|pw|ws|mobi|biz|pro|name|shop|game|games|zone|world|today|vip|quest|lol|rip|bet|casino|free|host|website|space|press|wiki|news|blog|media|digital|network|systems|solutions|company|agency|center|support|security|gifts|gift|codes|promo|bonus|win|money|cash|gold|diamonds';
const LINK_RE = new RegExp(
  String.raw`(?<![\w@.\-])(?:https?:\/\/[^\s<>()[\]{}"']+|www\.[^\s<>()[\]{}"']+|(?:[a-z0-9-]+\.)+(?:${TLDS})(?::\d+)?(?:\/[^\s<>()[\]{}"']*)?)`,
  'gi',
);
const MAX_LINKS_CHECKED = 5;

function normalize(text) {
  return text.toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '') // Arabic diacritics + tatweel
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[0@]/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/\$/g, 's');
}

function cleanLink(raw) {
  let s = String(raw).trim();
  // Drop trailing sentence punctuation (Latin + Arabic) and unbalanced closers.
  for (;;) {
    const before = s;
    s = s.replace(/[.,;:!?،؛؟…]+$/u, '');
    if (s.endsWith(')') && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
    if (s.endsWith(']') && (s.match(/\[/g) || []).length < (s.match(/\]/g) || []).length) s = s.slice(0, -1);
    if (s === before) return s;
  }
}

/** Extract link-like tokens (scheme, www., or bare domain) as URL objects. */
function extractLinks(content) {
  const out = [];
  const seen = new Set();
  for (const m of String(content || '').matchAll(LINK_RE)) {
    const raw = cleanLink(m[0]);
    if (!raw) continue;
    let url;
    try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { continue; }
    if (!url.hostname.includes('.') && !linkResolve.isShortener(url.hostname)) continue;
    const key = url.href;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

function hostOf(url) {
  return String(url.hostname || '').toLowerCase().replace(/^www\./, '');
}

function isAllowedHost(host, a) {
  return (a.allowedDomains || []).some((d) => {
    const dom = String(d).toLowerCase().replace(/^www\./, '');
    return host === dom || host.endsWith('.' + dom);
  });
}

/** Cheap synchronous rules (no network): invites as written, words, mentions, spam. */
function detectSync(content, s, { mentionCount = 0, timestamps = [] } = {}) {
  const a = s.automod;
  if (a.antiInvites && INVITE_RE.test(content)) return 'automod.reasons.invite';
  if (a.bannedWords?.length) {
    const norm = normalize(content);
    if (a.bannedWords.some((w) => w && norm.includes(normalize(w)))) return 'automod.reasons.badword';
  }
  if (a.maxMentions && mentionCount > a.maxMentions) return 'automod.reasons.mentions';
  if (a.antiSpam && timestamps.length >= a.spamMessages) return 'automod.reasons.spam';
  return null;
}

/**
 * Synchronous detection (no redirect tracing): a link is judged by its visible
 * host. Used when automod.resolveLinks is off; kept pure/testable.
 */
function detect(content, s, opts = {}) {
  const a = s.automod;
  if (a.antiInvites && INVITE_RE.test(content)) return 'automod.reasons.invite';
  if (a.antiLinks) {
    for (const url of extractLinks(content)) {
      if (linkResolve.isScamHost(url.hostname, url.pathname)) return 'automod.reasons.link';
      if (!isAllowedHost(hostOf(url), a)) return 'automod.reasons.link';
    }
  }
  return detectSync(content, s, opts);
}

/** Judge one traced destination. Returns a reason key or null (allowed). */
function judgeDestination(url, a) {
  if (a.antiInvites && linkResolve.isInviteUrl(url)) return 'automod.reasons.invite';
  if (linkResolve.isScamHost(url.hostname, url.pathname)) return 'automod.reasons.link';
  if (a.antiLinks && !isAllowedHost(hostOf(url), a)) return 'automod.reasons.link';
  return null;
}

/**
 * Full detection with redirect tracing (automod.resolveLinks): every link is
 * followed to its final destination and judged there, so a shortener to an
 * allowed site passes while one hiding an invite/scam/blocked site is caught.
 * Failure is never silent: it is logged, and the safe action is fail-closed
 * for hidden destinations (shorteners, or non-allowed hosts under antiLinks)
 * and for private/SSRF targets; a visible, already-allowed host stays allowed.
 */
async function detectAsync(content, s, { mentionCount = 0, timestamps = [], resolveImpl } = {}) {
  const a = s.automod;
  const sync = detectSync(content, s, { mentionCount, timestamps });
  if (sync) return sync;
  const links = extractLinks(content);
  if (!links.length) return null;
  if (!a.resolveLinks) return detect(content, s, { mentionCount, timestamps });

  const resolve = resolveImpl || ((href) => linkResolve.resolveCached(href));
  const checked = links.slice(0, MAX_LINKS_CHECKED);
  const results = await Promise.all(checked.map(async (url) => {
    // Unsafe as written (private/local target, odd port, credentials, scam
    // lookalike): blocked outright, never fetched.
    const blocked = linkResolve.urlBlockReason(url);
    if (blocked) {
      logger.warn(`[automod] unsafe link blocked for ${hostOf(url)}: ${blocked}`);
      return 'automod.reasons.link';
    }
    if (linkResolve.isScamHost(url.hostname, url.pathname)) return 'automod.reasons.link';
    // Visible-host verdicts that need no network first.
    const visible = judgeDestination(url, a);
    const hidden = linkResolve.isShortener(url.hostname);
    const needsTrace = hidden || visible !== null || a.antiLinks || a.antiInvites;
    if (!needsTrace) return null;
    let traced;
    try {
      traced = await resolve(url.href);
    } catch (e) {
      traced = { ok: false, error: e.kind || 'network' };
    }
    if (traced.ok && traced.finalUrl) return judgeDestination(traced.finalUrl, a);
    // Tracing failed: log it (host + error kind only, never the full URL) and
    // act safely instead of silently letting a hidden destination through.
    const error = traced.error || 'network';
    logger.warn(`[automod] link check failed for ${hostOf(url)}: ${error}`);
    if (['private', 'scheme', 'port', 'credentials'].includes(error)) return 'automod.reasons.link';
    if (hidden) return 'automod.reasons.link'; // unverifiable hidden destination
    if (visible) return visible; // already blocked by its visible host
    return null; // visible allowed host; the failure is logged above
  }));
  const hit = results.find(Boolean);
  if (hit) return hit;
  // Links past the per-message cap were not traced: judge them by visible host.
  for (const url of links.slice(MAX_LINKS_CHECKED)) {
    const visible = judgeDestination(url, a);
    if (visible) return visible;
    if (linkResolve.isShortener(url.hostname)) {
      logger.warn(`[automod] link check cap reached; unverified shortener ${hostOf(url)} blocked`);
      return 'automod.reasons.link';
    }
  }
  return null;
}

/** Spam/link/banned-word filter (feature 13). Returns true when message was removed. */
async function check(message) {
  const s = settings.get(message.guild.id);
  if (!s.automod.enabled || !message.member) return false;
  if (perms.levelOf(message.member) >= perms.LEVELS.mod) return false;
  if (message.member.roles.cache.some((r) => s.automod.bypassRoles.includes(r.id))) return false;
  if (message.member.permissions.has(PermissionFlagsBits.ManageGuild)) return false;

  const key = `${message.guild.id}:${message.author.id}`;
  const nowTs = Date.now();
  const bucket = (spamBuckets.get(key) || []).filter((x) => nowTs - x < s.automod.spamSeconds * 1000);
  bucket.push(nowTs);
  spamBuckets.set(key, bucket);

  // Identical repeats are spam even when sent too slowly for the rate limit
  // (6 messages in 5s): same normalized content repeatMessages times within
  // repeatSeconds. Edits of an already-tracked message do not recount.
  const norm = normalize(String(message.content || '')).replace(/\s+/g, ' ').trim();
  let repeats = [];
  if (s.automod.antiSpam && norm) {
    const win = (s.automod.repeatSeconds || 60) * 1000;
    repeats = (repeatBuckets.get(key) || []).filter((e) => nowTs - e.ts < win);
    if (!repeats.some((e) => e.message.id === message.id)) repeats.push({ ts: nowTs, norm, message });
    repeatBuckets.set(key, repeats);
    repeats = repeats.filter((e) => e.norm === norm);
  }

  const opts = { mentionCount: message.mentions.users.size + message.mentions.roles.size, timestamps: bucket };
  let reasonKey = s.automod.resolveLinks
    ? await detectAsync(message.content || '', s, opts)
    : detect(message.content || '', s, opts);
  const repeatHit = repeats.length >= (s.automod.repeatMessages || 3);
  if (!reasonKey && repeatHit) reasonKey = 'automod.reasons.spam';
  if (!reasonKey) return false;
  const g = message.guild.id;
  const reason = t(g, reasonKey);
  await message.delete().catch(() => {});
  if (reasonKey === 'automod.reasons.spam') {
    spamBuckets.set(key, []);
    // Remove the earlier identical copies too, not only the triggering one.
    for (const e of repeats) if (e.message.id !== message.id) await e.message.delete().catch(() => {});
    repeatBuckets.set(key, (repeatBuckets.get(key) || []).filter((e) => e.norm !== norm));
  }

  moderation.addWarn(g, message.author.id, message.client.user.id, `AutoMod: ${reason}`);
  const warns = moderation.countWarns(g, message.author.id);
  const notice = await message.channel.send({ embeds: [embeds.warning(g, t(g, 'automod.notice', { user: `<@${message.author.id}>`, reason, warns }))] }).catch(() => null);
  if (notice) setTimeout(() => notice.delete().catch(() => {}), 8000).unref();

  if (s.automod.timeoutAfterWarns && warns > 0 && warns % s.automod.timeoutAfterWarns === 0 && message.member.moderatable) {
    await message.member.timeout(s.automod.timeoutMinutes * 60_000, `AutoMod: ${warns} warns`).catch(() => {});
    moderation.addCase(g, 'timeout', message.author.id, message.client.user.id, `AutoMod (${warns} warns)`, s.automod.timeoutMinutes * 60_000);
  }
  if (reasonKey === 'automod.reasons.spam') {
    require('./aiadminServer').alertStaff(message.guild,
      'تنبيه سبام: <@' + message.author.id + '> في <#' + message.channel.id + '> (تحذير رقم ' + warns + ').', 'spam:' + message.author.id).catch(() => {});
  }
  await logging.send(message.guild, 'moderation', logging.make(message.guild, 'warning', t(g, 'logs.automod'))
    .addFields({ name: t(g, 'common.user'), value: `<@${message.author.id}>`, inline: true }, { name: t(g, 'common.reason'), value: reason, inline: true },
      { name: t(g, 'common.content'), value: (message.content || '—').slice(0, 1000) }), [], { action: 'warn' });
  return true;
}

module.exports = { check, detect, detectAsync, extractLinks, normalize };
