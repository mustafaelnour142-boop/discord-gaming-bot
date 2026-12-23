'use strict';
/**
 * Welcome system (Ori-style picture card + many design options):
 * layout template + real-photo background preset/custom/gradient, editable
 * top text and two card lines ({user}/{server}/{count}/{username}/{id}),
 * optional rules / say-hi link buttons, 👋 reaction on the welcome message,
 * 🎉 on the member's first message, returning-member wording, optional
 * auto-delete, optional welcome DM. Every option is dashboard-controlled.
 */
const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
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

/** Normalize a channel name for welcome discovery (strip decoration/emoji/separators, unify Arabic). */
function normalizeChannelName(name) {
  return String(name || '').toLowerCase()
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^a-z0-9\u0590-\u08ff]+/g, '');
}
const WELCOME_NAMES = new Set(['welcome', 'welcomes', 'welcomechannel', 'newcomers', 'newmembers', 'arrivals', 'greetings', 'willkommen',
  'ترحيب', 'الترحيب', 'اهلا', 'اهلاوسهلا', 'مرحبا', 'استقبال', 'الاستقبال', 'الاعضاءالجدد', 'عضوجديد']);
const LEAVE_NAMES = new Set(['leave', 'goodbye', 'farewell', 'مغادره', 'المغادره', 'وداع', 'الوداع']);

/** A channel the bot can actually post in (text-based + View/Send when permissions are known). */
function canPost(channel, guild) {
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function') return false;
  try {
    const me = guild?.members?.me;
    const perms = me && channel.permissionsFor?.(me);
    if (perms && typeof perms.has === 'function'
      && (!perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.ViewChannel))) return false;
  } catch { /* unknown permissions → try and report on failure */ }
  return true;
}

/** Find an existing welcome/leave channel by name (👋・welcome, الترحيب…), exact first, then containing. */
function findChannelByName(guild, names, contains) {
  const all = [...(guild?.channels?.cache?.values?.() || [])].filter((c) => canPost(c, guild));
  return all.find((c) => names.has(normalizeChannelName(c.name)))
    || all.find((c) => contains.some((k) => normalizeChannelName(c.name).includes(k)))
    || null;
}

/**
 * Resolve where the welcome goes — NEVER silently nowhere:
 * configured channels.welcome → a welcome channel found by name (persisted to
 * settings so the dashboard shows it) → the guild system channel → null
 * (caller logs + alerts staff). A configured-but-unwritable channel falls
 * through to discovery instead of swallowing the card.
 */
function resolveWelcomeChannel(member, s) {
  const guild = member.guild;
  const configured = s.channels?.welcome ? guild.channels.cache.get(s.channels.welcome) : null;
  if (configured && canPost(configured, guild)) return { channel: configured, via: 'configured' };
  if (s.channels?.welcome) logger.warn(`[welcome] configured channel ${s.channels.welcome} missing/unwritable in ${guild.id}, discovering by name`);
  const discovered = findChannelByName(guild, WELCOME_NAMES, ['welcome', 'ترحيب', 'استقبال', 'willkommen']);
  if (discovered) {
    try { settings.set(guild.id, 'channels.welcome', discovered.id); } catch (e) { logger.warn('[welcome] persist discovered channel failed:', e.message); }
    logger.info?.(`[welcome] discovered #${discovered.name} in ${guild.id}, saved as channels.welcome`);
    return { channel: discovered, via: 'discovered' };
  }
  if (guild.systemChannel && canPost(guild.systemChannel, guild)) return { channel: guild.systemChannel, via: 'system' };
  return { channel: null, via: null };
}

/** Loud failure: log + staff alert (deduped by alertStaff), never silence. */
async function reportFailure(guild, text) {
  logger.warn(`[welcome] ${text} (guild ${guild.id})`);
  try { await require('./aiadminServer').alertStaff(guild, '⚠️ الترحيب: ' + text, 'welcome-fail'); } catch { /* logged above */ }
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
async function onJoin(member) {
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
    .setDescription(t(g, 'welcome.message', vars(member)) + gameLine)
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setFooter({ text: t(g, 'welcome.footer', vars(member)) });
  if (/^#[0-9a-f]{6}$/i.test(w.color || '')) e.setColor(w.color);
  const { channel } = resolveWelcomeChannel(member, s);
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

async function onLeave(member) {
  const s = settings.get(member.guild.id);
  const g = member.guild.id;
  if (!s.leave.enabled) return;
  let channel = s.channels.leave ? member.guild.channels.cache.get(s.channels.leave) : null;
  if (!channel || !canPost(channel, member.guild)) {
    channel = findChannelByName(member.guild, LEAVE_NAMES, ['goodbye', 'وداع', 'مغادره']);
    if (channel) { try { settings.set(g, 'channels.leave', channel.id); } catch { /* best effort */ } }
  }
  if (!channel) { logger.warn(`[welcome] leave: no leave channel in ${g}, skipped visibly`); return; }
  const e = embeds.base(g, 'warning').setDescription(t(g, 'leave.message', vars(member))).setThumbnail(member.user.displayAvatarURL({ size: 128 }));
  await channel.send({ embeds: [e] }).catch((x) => logger.warn('[welcome] leave send failed:', x.message));
}

/** Preview used by /config welcome-test */
function preview(member) { return { title: t(member.guild.id, 'welcome.title', vars(member)), message: t(member.guild.id, 'welcome.message', vars(member)) }; }

module.exports = { onJoin, onLeave, onFirstMessage, preview, vars, format, renderCard, backgroundUrl, fetchBackground, buttonsRow, AttachmentBuilder, normalizeChannelName, findChannelByName, resolveWelcomeChannel, canPost };
