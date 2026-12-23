'use strict';
/**
 * Welcome system (Ori-style picture card + many design options):
 * layout template + real-photo background preset/custom/gradient, editable
 * top text and two card lines ({user}/{server}/{count}/{username}/{id}),
 * optional rules / say-hi link buttons, 👋 reaction on the welcome message,
 * 🎉 on the member's first message, returning-member wording, optional
 * auto-delete, optional welcome DM. Every option is dashboard-controlled.
 */
const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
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
  const channel = s.channels.welcome && member.guild.channels.cache.get(s.channels.welcome);
  if (channel?.isTextBased()) {
    const files = [];
    if (w.card !== false) {
      const png = await renderCard(member, { returning })
        .catch((err) => { logger.warn('[welcome] card render failed, falling back to embed:', err.message); return null; });
      if (png) { files.push(new AttachmentBuilder(png, { name: 'welcome.png' })); e.setImage('attachment://welcome.png'); }
    }
    if (!files.length) { const url = backgroundUrl(s); if (url) e.setImage(url); }
    const topText = t(g, returning ? 'welcome.returningTop' : 'welcome.topText', vars(member));
    const sent = await channel.send({
      content: topText || `<@${member.id}>`, embeds: [e], files, components: buttonsRow(member, s),
    }).catch((x) => { logger.warn('[welcome] send failed:', x.message); return null; });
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
  if (!s.leave.enabled || !s.channels.leave) return;
  const channel = member.guild.channels.cache.get(s.channels.leave);
  if (!channel?.isTextBased()) return;
  const e = embeds.base(g, 'warning').setDescription(t(g, 'leave.message', vars(member))).setThumbnail(member.user.displayAvatarURL({ size: 128 }));
  await channel.send({ embeds: [e] }).catch(() => {});
}

/** Preview used by /config welcome-test */
function preview(member) { return { title: t(member.guild.id, 'welcome.title', vars(member)), message: t(member.guild.id, 'welcome.message', vars(member)) }; }

module.exports = { onJoin, onLeave, onFirstMessage, preview, vars, format, renderCard, backgroundUrl, fetchBackground, buttonsRow, AttachmentBuilder };
