'use strict';
/**
 * Welcome system (Ori-style picture card + many design options):
 * layout template + real-photo background preset/custom/gradient, editable
 * top text and two card lines ({user}/{server}/{count}/{username}/{id}),
 * optional rules / say-hi link buttons, 👋 reaction on the welcome message,
 * 🎉 on the member's first message, returning-member wording, optional
 * auto-delete, optional welcome DM. Every option is dashboard-controlled.
 */
const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType } = require('discord.js');
const settings = require('../db/repositories/settings');
const { t, format } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const designs = require('../config/welcomeDesigns');

function vars(member) {
  return { user: `<@${member.id}>`, username: member.user.username, server: member.guild.name, count: member.guild.memberCount, id: member.id };
}
/** Card lines cannot render mentions: {user} becomes the plain display name. */
function cardVars(member) {
  return { ...vars(member), user: member.displayName || member.user.globalName || member.user.username };
}

function backgroundUrl(s) {
  const w = s.welcome || {};
  if (w.background === 'none') return null;
  if (w.background === 'custom') return w.image || null;
  const preset = designs.backgroundById(w.background);
  if (preset && preset.url) {
    // Legacy custom image (set before presets existed) still wins over the default preset.
    if (w.image && w.background === 'starry-mountains') return w.image;
    return preset.url;
  }
  return w.image || null;
}

/** Fetch the background photo SSRF-safely; on failure log and fall back to gradient. */
async function fetchBackground(s, fetchImpl) {
  const url = backgroundUrl(s);
  if (!url) return null;
  try {
    return await (fetchImpl || require('./linkResolve').fetchPublicImage)(url);
  } catch (err) {
    logger.warn(`[welcome] background fetch failed (${err.kind || err.message}), using gradient fallback`);
    return null;
  }
}

/** Render the designed welcome card PNG for a member (throws on failure). */
async function renderCard(member, { returning = false, fetchImpl } = {}) {
  const g = member.guild.id;
  const s = settings.get(g);
  const w = s.welcome || {};
  const cv = cardVars(member);
  const backgroundBuffer = await fetchBackground(s, fetchImpl);
  return require('./cards').welcomeCard({
    template: designs.templateById(w.template).id,
    accent: w.color || '#8b5cf6',
    backgroundBuffer,
    avatarURL: member.user.displayAvatarURL({ extension: 'png', size: 512, forceStatic: true }),
    displayName: member.displayName || member.user.globalName || member.user.username,
    username: member.user.username,
    memberCount: member.guild.memberCount,
    serverName: member.guild.name,
    title: t(g, 'welcome.cardTitle', cv),
    subtitle: t(g, 'welcome.cardSubtitle', cv),
    line1: t(g, returning ? 'welcome.returningLine1' : 'welcome.cardLine1', cv),
    line2: t(g, returning ? 'welcome.returningLine2' : 'welcome.cardLine2', cv),
  });
}

/** Record the join; returns true when this member has joined before. */
function noteJoin(guildId, userId, pendingFirstMsg) {
  try {
    const { one, run, now } = require('../db/repositories/_base');
    const prev = one('SELECT joins FROM welcome_state WHERE guild_id = ? AND user_id = ?', guildId, userId);
    run(`INSERT INTO welcome_state (guild_id, user_id, joins, pending_first_msg, first_join_at, last_join_at)
         VALUES (?, ?, 1, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET joins = joins + 1, pending_first_msg = excluded.pending_first_msg, last_join_at = excluded.last_join_at`,
    guildId, userId, pendingFirstMsg ? 1 : 0, now(), now());
    return Boolean(prev && prev.joins >= 1);
  } catch (err) { logger.warn('[welcome] join state failed:', err.message); return false; }
}

/** 🎉 on the member's first message after joining (dashboard switch). */
async function onFirstMessage(message) {
  try {
    if (!message.guild || message.author.bot) return false;
    const s = settings.get(message.guild.id);
    if (!s.welcome?.enabled || s.welcome.firstMessageReact === false) return false;
    const { one, run } = require('../db/repositories/_base');
    const row = one('SELECT pending_first_msg FROM welcome_state WHERE guild_id = ? AND user_id = ?', message.guild.id, message.author.id);
    if (!row || !row.pending_first_msg) return false;
    run('UPDATE welcome_state SET pending_first_msg = 0 WHERE guild_id = ? AND user_id = ?', message.guild.id, message.author.id);
    await message.react('🎉').catch((e) => logger.debug('[welcome] first-message react failed:', e.message));
    return true;
  } catch (err) { logger.debug('[welcome] first-message check failed:', err.message); return false; }
}

/** Normalize a channel name for welcome discovery: fancy unicode letters
 * (𝐰𝐞𝐥𝐜𝐨𝐦𝐞, 𝕨𝕖𝕝𝕔𝕠𝕞𝕖), Arabic diacritics/tatweel and decoration all fold
 * to the plain word, so decorated channel names still match. */
function normalizeChannelName(name) {
  return String(name || '').normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^a-z0-9\u0590-\u08ff]+/g, '');
}
const WELCOME_NAMES = new Set(['welcome', 'welcomes', 'welcomechannel', 'newcomers', 'newmembers', 'arrivals', 'greetings', 'willkommen',
  'ترحيب', 'الترحيب', 'اهلا', 'اهلاوسهلا', 'مرحبا', 'استقبال', 'الاستقبال', 'الاعضاءالجدد', 'عضوجديد']);
const WELCOME_CONTAINS = ['welcome', 'ترحيب', 'استقبال', 'willkommen', 'اهلا', 'مرحبا', 'greeting', 'newmember', 'newcomer'];
const LEAVE_NAMES = new Set(['leave', 'goodbye', 'farewell', 'مغادره', 'المغادره', 'وداع', 'الوداع']);
const NEWS_NAMES = new Set(['news', 'newschannel', 'announcements', 'اخبار', 'الاخبار', 'اخبارالسيرفر', 'اعلانات', 'الاعلانات']);
const NEWS_CONTAINS = ['news', 'اخبار', 'اعلانات', 'announcement'];

/** A channel the bot can actually post in (text-based + View/Send when permissions are known). */
function canPost(channel, guild) {
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function') return false;
  if (channel.type === ChannelType.GuildCategory || channel.type === ChannelType.GuildVoice) return false;
  try {
    const me = guild?.members?.me;
    const perms = me && channel.permissionsFor?.(me);
    if (perms && typeof perms.has === 'function'
      && (!perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.ViewChannel))) return false;
  } catch { /* unknown permissions → try and report on failure */ }
  return true;
}

function nameMatches(channel, names, contains, rawMarkers = []) {
  const raw = String(channel?.name || '');
  if (rawMarkers.some((m) => raw.includes(m))) return true;
  const n = normalizeChannelName(raw);
  if (!n) return false;
  return names.has(n) || contains.some((k) => n.includes(k));
}

/** Find an existing welcome/leave channel by name (👋・welcome, 𝐰𝐞𝐥𝐜𝐨𝐦𝐞, التَّرحيب…), exact first, then containing/👋. */
function findChannelByName(guild, names, contains, { writableOnly = true, rawMarkers = [] } = {}) {
  const all = [...(guild?.channels?.cache?.values?.() || [])]
    .filter((c) => c?.isTextBased?.() && typeof c.send === 'function')
    .filter((c) => !writableOnly || canPost(c, guild));
  return all.find((c) => names.has(normalizeChannelName(c.name)))
    || all.find((c) => nameMatches(c, names, contains, rawMarkers))
    || null;
}

function persistWelcome(guild, channel, via) {
  try { settings.set(guild.id, 'channels.welcome', channel.id); } catch (e) { logger.warn('[welcome] persist channel failed:', e.message); }
  logger.info?.(`[welcome] ${via} #${channel.name} in ${guild.id}, saved as channels.welcome`);
  return { channel, via };
}

/**
 * Resolve where the welcome goes from the cache — NEVER silently nowhere:
 * configured channels.welcome → a welcome channel found by name (persisted) →
 * the guild system channel → null (ensureWelcomeChannel then fetches fresh,
 * fixes permissions, or creates the channel before alerting staff).
 */
function resolveWelcomeChannel(member, s) {
  const guild = member.guild;
  const configured = s.channels?.welcome ? guild.channels.cache.get(s.channels.welcome) : null;
  if (configured && canPost(configured, guild)) return { channel: configured, via: 'configured' };
  if (s.channels?.welcome) logger.warn(`[welcome] configured channel ${s.channels.welcome} missing/unwritable in ${guild.id}, discovering by name`);
  const discovered = findChannelByName(guild, WELCOME_NAMES, WELCOME_CONTAINS, { rawMarkers: ['👋'] });
  if (discovered) return persistWelcome(guild, discovered, 'discovered');
  if (guild.systemChannel && canPost(guild.systemChannel, guild)) return { channel: guild.systemChannel, via: 'system' };
  return { channel: null, via: null };
}

/**
 * Adopt an already-existing welcome channel (e.g. UCHIHA CLAN's
 * 〔📊〕welcome) and persist it as channels.welcome. Called on startup and
 * guild join so the setting is correct before the next member arrives —
 * never creates a duplicate, and repairs the bot's send permission on the
 * existing read-only channel when allowed.
 */
async function adoptExistingWelcomeChannel(guild) {
  if (!guild) return { channel: null, via: null };
  try { await guild.channels.fetch?.(); } catch (e) { logger.warn('[welcome] adopt: channel fetch failed:', e.message); }
  try { if (!guild.members.me) await guild.members.fetchMe?.(); } catch { /* permissions stay unknown */ }
  const s = settings.get(guild.id);
  const configured = s.channels?.welcome ? guild.channels.cache.get(s.channels.welcome) : null;
  if (configured && canPost(configured, guild)) return { channel: configured, via: 'configured' };
  const existing = findChannelByName(guild, WELCOME_NAMES, WELCOME_CONTAINS, { writableOnly: false, rawMarkers: ['👋'] });
  if (!existing) return { channel: null, via: null };
  if (!canPost(existing, guild)) {
    const me = guild.members.me;
    if (me && existing.permissionOverwrites?.edit) {
      try {
        await existing.permissionOverwrites.edit(me.id, {
          ViewChannel: true, SendMessages: true, EmbedLinks: true, AttachFiles: true,
        }, { reason: 'NEXORA welcome: allow the bot to post in the existing welcome channel' });
      } catch (e) { logger.warn(`[welcome] adopt: could not fix permissions on #${existing.name}:`, e.message); }
    }
  }
  return persistWelcome(guild, existing, canPost(existing, guild) ? 'adopted' : 'adopted-unwritable');
}

const creatingWelcome = new Map(); // guildId -> Promise (one auto-create per guild at a time)

/**
 * Full resolution used on join. The 2026-12-27 UCHIHA failure: cache-only
 * discovery with plain-name matching found nothing writable, so every join
 * alerted staff and no card was sent. Now: refresh the channel cache from
 * Discord, match decorated names, repair bot send permission on an existing
 * welcome channel when allowed, auto-create 👋・welcome when none exists and
 * the bot may manage channels, and only then fall back to the system channel.
 */
async function ensureWelcomeChannel(member, s) {
  const guild = member.guild;
  const first = resolveWelcomeChannel(member, s);
  if (first.channel && first.via !== 'system') return first;
  // Cache may be stale/incomplete (or the configured id uncached): fetch fresh.
  try { await guild.channels.fetch?.(); } catch (e) { logger.warn('[welcome] channel fetch failed:', e.message); }
  try { if (!guild.members.me) await guild.members.fetchMe?.(); } catch { /* permissions stay unknown */ }
  if (s.channels?.welcome && !guild.channels.cache.get(s.channels.welcome)) {
    try { await guild.channels.fetch?.(s.channels.welcome); } catch { /* deleted channel */ }
  }
  const second = resolveWelcomeChannel(member, settings.get(guild.id));
  if (second.channel && second.via !== 'system') return second;

  // A welcome-named channel exists but the bot cannot post in it (read-only
  // overwrites): grant itself View/Send instead of creating a duplicate.
  const existing = findChannelByName(guild, WELCOME_NAMES, WELCOME_CONTAINS, { writableOnly: false, rawMarkers: ['👋'] });
  const me = guild.members.me;
  if (existing && me && existing.permissionOverwrites?.edit) {
    try {
      await existing.permissionOverwrites.edit(me.id, {
        ViewChannel: true, SendMessages: true, EmbedLinks: true, AttachFiles: true,
      }, { reason: 'NEXORA welcome: allow the bot to post the welcome card' });
      if (canPost(existing, guild)) return persistWelcome(guild, existing, 'permission-fixed');
    } catch (e) { logger.warn(`[welcome] could not fix permissions on #${existing.name}:`, e.message); }
  }
  if (existing && canPost(existing, guild)) return persistWelcome(guild, existing, 'discovered');

  // No welcome channel at all: create one (once per guild) if allowed.
  if (!existing && typeof guild.channels.create === 'function') {
    const mayManage = !me?.permissions?.has
      || me.permissions.has(PermissionFlagsBits.ManageChannels)
      || me.permissions.has(PermissionFlagsBits.Administrator);
    if (mayManage) {
      if (!creatingWelcome.has(guild.id)) {
        creatingWelcome.set(guild.id, (async () => {
          const overwrites = [];
          if (guild.roles?.everyone?.id) overwrites.push({
            id: guild.roles.everyone.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages],
          });
          if (me?.id) overwrites.push({
            id: me.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.AddReactions],
          });
          const created = await guild.channels.create({
            name: '👋・welcome', type: ChannelType.GuildText,
            topic: '👋 Welcome — الترحيب بالأعضاء الجدد',
            permissionOverwrites: overwrites,
            reason: 'NEXORA welcome: no welcome channel existed, created automatically',
          });
          return persistWelcome(guild, created, 'auto-created');
        })().finally(() => creatingWelcome.delete(guild.id)));
      }
      try { return await creatingWelcome.get(guild.id); }
      catch (e) { logger.warn('[welcome] auto-create welcome channel failed:', e.message); }
    } else {
      logger.warn(`[welcome] no welcome channel in ${guild.id} and bot lacks ManageChannels`);
    }
  }
  if (second.channel) return second; // system channel fallback
  if (guild.systemChannel && canPost(guild.systemChannel, guild)) return { channel: guild.systemChannel, via: 'system' };
  return { channel: null, via: null };
}

const failureAlerted = new Map(); // guildId:kind -> ts
/** Loud failure: log + staff alert, but at most once a day per guild so a
 * broken setup does not spam staff on every join. Never silent in logs. */
async function reportFailure(guild, text, kind = 'welcome-fail') {
  logger.warn(`[welcome] ${text} (guild ${guild.id})`);
  const key = guild.id + ':' + kind;
  if (Date.now() - (failureAlerted.get(key) || 0) < 24 * 3600_000) return false;
  failureAlerted.set(key, Date.now());
  try { await require('./aiadminServer').alertStaff(guild, '⚠️ الترحيب: ' + text, kind); } catch { /* logged above */ }
  return true;
}

function buttonsRow(member, s) {
  const w = s.welcome || {};
  const g = member.guild.id;
  const btns = [];
  const link = (channelId, label) => {
    const ch = channelId && member.guild.channels.cache.get(channelId);
    if (ch) btns.push(new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link)
      .setURL(`https://discord.com/channels/${g}/${ch.id}`));
  };
  if (w.buttonsRules) link(w.rulesChannelId, t(g, 'welcome.btnRules'));
  if (w.buttonsSayHi) link(w.sayHiChannelId, t(g, 'welcome.btnSayHi'));
  return btns.length ? [new ActionRowBuilder().addComponents(btns)] : [];
}

/** Welcome message. Text, template, background and options via dashboard /config /messages. */
/** Who invited them, for the welcome embed: a server member by name, an
 * external site/bot (DISBOARD…), a public link, or '' when truly unknown
 * (tracker off / no pre-join snapshot — never guess "external"). */
function inviteLine(member, invite) {
  const g = member.guild.id;
  try { if (settings.get(g).welcome?.showInviter === false) return ''; } catch { /* default on */ }
  if (!invite || invite.tracked === false) return '';
  if (invite.inviterId && !invite.inviterBot) return '\n' + t(g, 'welcome.invitedByMember', { inviter: `<@${invite.inviterId}>` });
  if (invite.inviterId && invite.inviterBot) return '\n' + t(g, 'welcome.invitedExternalBot', { name: invite.inviterName || 'DISBOARD' });
  return '\n' + t(g, 'welcome.invitedExternal');
}

async function onJoin(member, { invite = null } = {}) {
  const s = settings.get(member.guild.id);
  const g = member.guild.id;
  const w = s.welcome || {};
  for (const roleId of s.roles.autoJoin || []) await member.roles.add(roleId).catch(() => {});
  const returning = noteJoin(g, member.id, w.firstMessageReact !== false) && w.returning !== false;
  if (!w.enabled) return;
  // Smart welcome: point known-game members at their game channel (aiAdmin.smartWelcome).
  let gameLine = '';
  try {
    if (s.aiAdmin?.smartWelcome === false) throw new Error('smart welcome off');
    const games = require('../config/games');
    const links = require('../db/repositories').members.getLinks(g, member.id);
    let gameId = links?.[0]?.game || null;
    if (!gameId && s.gameRoles) {
      gameId = Object.entries(s.gameRoles).find(([, roleId]) => roleId && member.roles?.cache?.has(roleId))?.[0] || null;
    }
    const game = gameId && games.get(gameId);
    if (game) {
      const ch = [...member.guild.channels.cache.values()]
        .find((c) => c.type === 0 && c.name.toLowerCase().includes(gameId));
      gameLine = '\n🎮 شايفك من جماعة ' + (game.name[s.language] || game.name.en) + '!'
        + (ch ? ' قناتك هنا: <#' + ch.id + '> — وخذ رتبة اللعبة من قناة الرتب عشان توصلك أخبارها وبطولاتها.' : ' خذ رتبة اللعبة من قناة الرتب عشان توصلك أخبارها وبطولاتها.');
    }
  } catch { /* welcome must never break on the smart line */ }
  const e = embeds.base(g, 'primary')
    .setTitle(t(g, 'welcome.title', vars(member)))
    .setDescription(t(g, 'welcome.message', vars(member)) + inviteLine(member, invite) + gameLine)
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setFooter({ text: t(g, 'welcome.footer', vars(member)) });
  if (/^#[0-9a-f]{6}$/i.test(w.color || '')) e.setColor(w.color);
  const { channel } = await ensureWelcomeChannel(member, s);
  if (!channel) {
    await reportFailure(member.guild, 'عضو جديد دخل وما لقيتش قناة ترحيب أكتب فيها (لا إعداد channels.welcome ولا قناة اسمها welcome/ترحيب ولا قناة نظام). عيّن قناة الترحيب من اللوحة أو سمّي قناة welcome.');
  } else {
    const files = [];
    if (w.card !== false) {
      const png = await renderCard(member, { returning })
        .catch(async (err) => { await reportFailure(member.guild, `فشل رسم كرت الترحيب، اتبعت Embed بداله: ${err.message}`); return null; });
      if (png) { files.push(new AttachmentBuilder(png, { name: 'welcome.png' })); e.setImage('attachment://welcome.png'); }
    }
    if (!files.length) { const url = backgroundUrl(s); if (url) e.setImage(url); }
    const topText = t(g, returning ? 'welcome.returningTop' : 'welcome.topText', vars(member));
    const sent = await channel.send({
      content: topText || `<@${member.id}>`, embeds: [e], files, components: buttonsRow(member, s),
    }).catch(async (x) => {
      // Card attachment can be the blocker (AttachFiles): retry embed-only once.
      if (files.length) {
        e.setImage(backgroundUrl(s) || null);
        const retry = await channel.send({ content: topText || `<@${member.id}>`, embeds: [e], components: buttonsRow(member, s) }).catch(() => null);
        if (retry) { await reportFailure(member.guild, `كرت الترحيب اتبعت من غير صورة في #${channel.name}: ${x.message} (غالبًا صلاحية AttachFiles).`); return retry; }
      }
      await reportFailure(member.guild, `فشل إرسال الترحيب في #${channel.name}: ${x.message}`);
      return null;
    });
    if (sent) {
      if (w.reactWave !== false && typeof sent.react === 'function') await sent.react('👋').catch((x) => logger.debug('[welcome] wave react failed:', x.message));
      const mins = Number(w.autoDeleteMinutes) || 0;
      if (mins > 0 && typeof sent.delete === 'function') setTimeout(() => sent.delete().catch(() => {}), mins * 60_000).unref?.();
    }
  }
  if (w.dm) await member.send(require('./socials').welcomeDmPayload(g, t(g, 'welcome.dm', vars(member)))).catch(() => {});
}

/**
 * Goodbye goes to the existing news channel (owner request 2026-12-27):
 * configured channels.news → news-named channel (📰・news / أخبار, persisted)
 * → configured channels.leave → leave-named channel. Fresh fetch + bot
 * self-permission repair like welcome, since news is usually read-only;
 * failure is reported to staff (once/day), never silent.
 */
async function resolveLeaveChannel(member, s) {
  const guild = member.guild;
  const pick = () => {
    const newsPick = () => {
      const news = s.channels?.news ? guild.channels.cache.get(s.channels.news) : null;
      if (news?.isTextBased?.()) return { channel: news, via: 'news-configured' };
      const named = findChannelByName(guild, NEWS_NAMES, NEWS_CONTAINS, { writableOnly: false, rawMarkers: ['📰'] });
      return named ? { channel: named, via: 'news-discovered' } : null;
    };
    const leavePick = () => {
      const leave = s.channels?.leave ? guild.channels.cache.get(s.channels.leave) : null;
      if (leave?.isTextBased?.()) return { channel: leave, via: 'leave-configured' };
      const leaveNamed = findChannelByName(guild, LEAVE_NAMES, ['goodbye', 'وداع', 'مغادره'], { writableOnly: false });
      return leaveNamed ? { channel: leaveNamed, via: 'leave-discovered' } : null;
    };
    // Dashboard: leave.destination 'news' (default) or 'leave' (leave channel first).
    const order = s.leave?.destination === 'leave' ? [leavePick, newsPick] : [newsPick, leavePick];
    for (const fn of order) { const hit = fn(); if (hit) return hit; }
    return { channel: null, via: null };
  };
  let found = pick();
  if (!found.channel) {
    try { await guild.channels.fetch?.(); } catch (e) { logger.warn('[welcome] leave channel fetch failed:', e.message); }
    found = pick();
  }
  const { channel, via } = found;
  if (!channel) return found;
  if (via === 'news-discovered') { try { settings.set(guild.id, 'channels.news', channel.id); } catch { /* best effort */ } }
  if (via === 'leave-discovered') { try { settings.set(guild.id, 'channels.leave', channel.id); } catch { /* best effort */ } }
  if (!canPost(channel, guild)) {
    try { if (!guild.members.me) await guild.members.fetchMe?.(); } catch { /* unknown */ }
    const me = guild.members.me;
    if (me && channel.permissionOverwrites?.edit) {
      try {
        await channel.permissionOverwrites.edit(me.id, {
          ViewChannel: true, SendMessages: true, EmbedLinks: true, AttachFiles: true,
        }, { reason: 'NEXORA leave: allow the bot to post the goodbye in the news channel' });
      } catch (e) { logger.warn(`[welcome] leave: could not fix permissions on #${channel.name}:`, e.message); }
    }
  }
  if (canPost(channel, guild)) return found;
  // Still cannot post there (live failure 2026-12-28: Missing Permissions in
  // news): never fail the goodbye over one locked channel — fall back to any
  // channel the bot can actually write in, leave/welcome/system/main first.
  const fallbacks = [
    s.channels?.leave && guild.channels.cache.get(s.channels.leave),
    s.channels?.welcome && guild.channels.cache.get(s.channels.welcome),
    guild.systemChannel,
    findChannelByName(guild, new Set(['mainchat', 'general', 'chat', 'شات', 'العام']), ['main', 'general', 'chat', 'شات']),
    ...guild.channels.cache.values(),
  ].filter((c) => c && c.id !== channel.id && canPost(c, guild));
  if (fallbacks.length) {
    logger.warn(`[welcome] leave: #${channel.name} unwritable, goodbye falls back to #${fallbacks[0].name}`);
    return { channel: fallbacks[0], via: 'fallback-writable', preferred: channel };
  }
  return found;
}

async function onLeave(member) {
  const s = settings.get(member.guild.id);
  const g = member.guild.id;
  if (!s.leave.enabled) return;
  const { channel } = await resolveLeaveChannel(member, s);
  if (!channel) {
    await reportFailure(member.guild, 'عضو غادر وما لقيتش قناة news أكتب فيها الوداع (لا إعداد channels.news ولا قناة اسمها news/أخبار). عيّن قناة الأخبار من اللوحة أو سمّي قناة news.', 'leave-fail');
    return;
  }
  const e = embeds.base(g, 'warning').setDescription(t(g, 'leave.message', vars(member))).setThumbnail(member.user.displayAvatarURL({ size: 128 }));
  const sent = await channel.send({ embeds: [e] }).catch(() => null);
  if (!sent) {
    // Permission state lied or changed mid-send: try every other writable
    // channel before reporting failure — the goodbye must land somewhere.
    const others = [...member.guild.channels.cache.values()]
      .filter((c) => c.id !== channel.id && canPost(c, member.guild));
    let delivered = null;
    for (const c of others) { delivered = await c.send({ embeds: [e] }).catch(() => null); if (delivered) break; }
    if (!delivered) {
      await reportFailure(member.guild, `فشل إرسال الوداع في #${channel.name} وكل القنوات البديلة (غالبًا صلاحية SendMessages للبوت).`, 'leave-fail');
    }
  }
}

/** Preview used by /config welcome-test */
function preview(member) { return { title: t(member.guild.id, 'welcome.title', vars(member)), message: t(member.guild.id, 'welcome.message', vars(member)) }; }

module.exports = { onJoin, onLeave, inviteLine, resolveLeaveChannel, onFirstMessage, preview, vars, format, renderCard, backgroundUrl, fetchBackground, buttonsRow, AttachmentBuilder, normalizeChannelName, findChannelByName, resolveWelcomeChannel, ensureWelcomeChannel, adoptExistingWelcomeChannel, reportFailure, canPost };
