'use strict';
/**
 * Server knowledge for the AI helper: a compact, bounded text block built from the LIVE guild (cached a few minutes) so questions like
 * "which channel is for X?" or "what are the rules?" are answered from facts, not guesses.
 *
 * Contains only names/topics: server name, member count, owner + staff role names, publicly visible channels with their topics,
 * roles, rules (staff-set text, else the first messages/embeds of a rules channel) and the bot's features with the channel they live in.
 * No member personal data beyond the owner/staff display names. Channels hidden from @everyone are left out.
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const logger = require('../utils/logger');

const TTL = 5 * 60_000;
const RULES_TTL = 30 * 60_000;
const MAX_TOTAL = 7000;
const RULES_MAX = 1200;
const RULES_NAME = /(rules?|قوانين|القوانين|قواعد|القواعد|nizam|نظام)/i;
const cache = new Map(); // guildId -> { at, text }
const rulesCache = new Map(); // guildId -> { at, text, source }

const clip = (s, n) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const VOICE_TYPES = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);

/** Visible to everybody? (permission overwrites for @everyone). Mocks without permissionsFor count as visible. */
function isPublic(guild, ch) {
  try { const p = ch.permissionsFor?.(guild.roles.everyone); return p ? p.has(PermissionFlagsBits.ViewChannel) : true; } catch { return true; }
}

function channelsBlock(guild) {
  const all = [...guild.channels.cache.values()].filter((c) => !c.isThread?.() && isPublic(guild, c));
  const cats = new Map(all.filter((c) => c.type === ChannelType.GuildCategory).map((c) => [c.id, c]));
  const byCat = new Map();
  for (const c of all) {
    if (!TEXT_TYPES.has(c.type) && !VOICE_TYPES.has(c.type)) continue;
    const key = c.parentId && cats.has(c.parentId) ? cats.get(c.parentId).name : '-';
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key).push(c);
  }
  const lines = [];
  let n = 0;
  for (const [cat, list] of byCat) {
    list.sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));
    const items = [];
    for (const c of list) {
      if (n++ >= 70) break;
      items.push(VOICE_TYPES.has(c.type) ? '🔊' + clip(c.name, 30) : '#' + clip(c.name, 30) + ' (<#' + c.id + '>)' + (c.topic ? ' — ' + clip(c.topic, 110) : ''));
    }
    if (items.length) lines.push((cat === '-' ? '' : '[' + clip(cat, 30) + '] ') + items.join(' | '));
  }
  return lines.join('\n');
}

function staffBlock(guild) {
  const owner = guild.members.cache.get(guild.ownerId);
  const roles = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id && !r.managed && r.permissions?.has?.(PermissionFlagsBits.Administrator))
    .sort((a, b) => b.position - a.position).slice(0, 4);
  const out = ['Owner: ' + (owner ? clip(owner.displayName || owner.user?.username, 32) : 'unknown')];
  for (const r of roles) {
    const names = [...(r.members?.values?.() || [])].filter((m) => !m.user?.bot).slice(0, 8).map((m) => clip(m.displayName || m.user?.username, 24));
    out.push('Admin role "' + clip(r.name, 30) + '": ' + (names.length ? names.join(', ') : '-'));
  }
  const s = settings.get(guild.id).roles;
  const named = (ids) => (ids || []).map((id) => guild.roles.cache.get(id)?.name).filter(Boolean).map((x) => clip(x, 30));
  if (named(s.admin).length) out.push('Bot admin roles: ' + named(s.admin).join(', '));
  if (named(s.mod).length) out.push('Moderator roles: ' + named(s.mod).join(', '));
  return out.join('\n');
}

function rolesBlock(guild) {
  const list = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id && !r.managed).sort((a, b) => b.position - a.position).slice(0, 30);
  return list.map((r) => clip(r.name, 28)).join(', ');
}

/** Rules text: staff-set (/fnai rules) first, else the first messages/embeds of a visible rules channel (cached 30 min, 1 REST call). */
async function rulesText(guild) {
  const manual = settings.get(guild.id).fnai?.rulesText;
  if (manual) return { text: clip(manual, RULES_MAX), source: 'staff-set' };
  const hit = rulesCache.get(guild.id);
  if (hit && Date.now() - hit.at < RULES_TTL) return hit;
  let res = { at: Date.now(), text: '', source: 'none' };
  try {
    const ch = [...guild.channels.cache.values()].find((c) => TEXT_TYPES.has(c.type) && RULES_NAME.test(c.name) && isPublic(guild, c));
    if (ch) {
      const msgs = await ch.messages.fetch({ limit: 6, after: '0' });
      const parts = [];
      for (const m of [...msgs.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp)) {
        if (m.content) parts.push(m.content);
        for (const e of m.embeds || []) { if (e.title) parts.push(e.title); if (e.description) parts.push(e.description); for (const f of e.fields || []) parts.push(f.name + ': ' + f.value); }
      }
      const text = clip(parts.join(' \n '), RULES_MAX);
      res = { at: Date.now(), text, source: text ? 'channel #' + ch.name + ' (<#' + ch.id + '>)' : 'channel #' + ch.name + ' (<#' + ch.id + '>) exists but its text is not readable by the bot' };
    }
  } catch (e) { logger.warn('[fnai] rules read: ' + e.message); }
  rulesCache.set(guild.id, res);
  return res;
}

const STAFF_CATS = new Set(['admin', 'moderation']);
/** The bot's features, compact: member commands by category, staff commands by name only. */
function commandsBlock(client) {
  const cmds = [...(client?.commands?.values?.() || [])];
  if (!cmds.length) return '';
  const by = new Map();
  for (const c of cmds) { const k = c.category || 'other'; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
  const lines = [];
  for (const [cat, list] of by) {
    lines.push(STAFF_CATS.has(cat) ? 'staff/' + cat + ': ' + list.map((c) => '/' + c.data.name).join(' ')
      : cat + ': ' + list.map((c) => '/' + c.data.name + ' (' + clip(c.data.description, 48) + ')').join('; '));
  }
  return lines.join('\n');
}

/** Where the bot's panels/auto-posts live, from the saved settings. */
function featuresBlock(guild) {
  const s = settings.get(guild.id);
  const ref = (id) => (id && guild.channels.cache.get(id) ? '<#' + id + '> (#' + clip(guild.channels.cache.get(id).name, 30) + ')' : null);
  const L = [];
  const add = (text, id) => { const r = ref(id); if (r) L.push(text + ': ' + r); };
  add('Fortnite voting panels with buttons/select menu (best aim, best editor) - /fnvote', s.fnvote?.channelId);
  add('Item shop posts, weekly top-5 leaderboard (Sundays 20:00 Berlin, coin prizes), season countdown, kill races - /fnshop /season /killrace', s.fnpack?.channelId);
  add('"Who is playing Fortnite now" live panel with buttons "🎮 أبغى ألعب" and "أنا ألعب الحين / خلصت" - /playing', s.playing?.channelId);
  add('Free games alerts - /freegames', s.freegames?.channelId);
  add('Birthday wishes - /birthday', s.birthdays?.channelId);
  add('Welcome messages', s.channels?.welcome);
  add('Game news', s.channels?.news);
  add('Looking-for-group posts - /lfg', s.channels?.lfg);
  add('Tournaments', s.channels?.tournaments);
  add('Events', s.channels?.events);
  add('Level-up announcements', s.channels?.levelUp);
  add('Giveaways', s.channels?.giveaways);
  add('Temporary voice rooms: join this voice channel to get your own room', s.tempVoice?.hubChannel);
  const aiCh = ref(s.fnai?.channelId);
  L.push('This AI assistant (server, bot, Fortnite and general questions, with web search) answers ONLY in its own channel ' + (aiCh || '(not set up yet)') + ': members just write their question there, no command and no mention needed.');
  return L.join('\n');
}

/** Builds the block (no cache). Exported for tests. */
async function build(guild, client) {
  const parts = [];
  parts.push('SERVER: ' + clip(guild.name, 60) + ' - ' + (guild.memberCount ?? guild.members?.cache?.size ?? '?') + ' members.');
  parts.push('STAFF:\n' + staffBlock(guild));
  const rules = await rulesText(guild);
  parts.push('RULES (' + rules.source + '): ' + (rules.text || 'no rules text available - tell the member you do not have the rules text and to read the rules channel or ask staff.'));
  parts.push('CHANNELS (write a channel to the member as the <#id> form):\n' + channelsBlock(guild));
  parts.push('ROLES: ' + rolesBlock(guild));
  parts.push('BOT FEATURES AND WHERE THEY LIVE:\n' + featuresBlock(guild));
  parts.push('BOT COMMANDS:\n' + commandsBlock(client));
  const text = parts.filter(Boolean).join('\n');
  return text.length > MAX_TOTAL ? text.slice(0, MAX_TOTAL - 1) + '…' : text;
}

/** Cached for 5 minutes per guild. Never throws (returns '' on failure). */
async function serverContext(guild, client) {
  try {
    const hit = cache.get(guild.id);
    if (hit && Date.now() - hit.at < TTL) return hit.text;
    const text = await build(guild, client);
    cache.set(guild.id, { at: Date.now(), text });
    return text;
  } catch (e) { logger.warn('[fnai] server context: ' + e.message); return cache.get(guild.id)?.text || ''; }
}

function invalidate(guildId) { if (guildId) { cache.delete(guildId); rulesCache.delete(guildId); } else { cache.clear(); rulesCache.clear(); } }

module.exports = { serverContext, build, channelsBlock, staffBlock, rolesBlock, rulesText, commandsBlock, featuresBlock, invalidate, MAX_TOTAL };
