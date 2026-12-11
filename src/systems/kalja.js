'use strict';
/**
 * دفتر كلجات (kalja log): members record funny slips of the tongue ("كلجة") someone said, e.g. in a voice room.
 * Each entry is saved in the DB and posted as an embed in the configured kalja channel; /kalja top crowns the
 * member with the most kaljat as 👑 ملك الكلجات.
 */
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { kaljat: repo } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const perms = require('../utils/permissions');
const logger = require('../utils/logger');

const MEDALS = ['🥇', '🥈', '🥉'];
const QUOTE_MAX = 300;
const MEANT_MAX = 200;

/** Pure: trim + collapse whitespace, strip @everyone/@here. Returns '' when empty. */
function cleanText(input, max) {
  return String(input || '').replace(/@(everyone|here)/gi, '@\u200b$1').trim().replace(/[ \t]+/g, ' ').slice(0, max);
}

/** Admin = Manage Server / Administrator / server owner / bot admin role. */
function isAdmin(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageGuild) || member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  return Boolean(member.guild?.id) && perms.hasLevel(member, 'admin');
}

/** Delete permission: the member who added the entry, or staff (Manage Messages / Manage Server / Administrator). */
function canDelete(member, entry) {
  if (!member || !entry) return false;
  if (entry.added_by === member.id) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  return isAdmin(member);
}

function entryEmbed(g, entry, { total } = {}) {
  const e = embeds.base(g).setTitle(t(g, 'kalja.entryTitle', { id: entry.id }))
    .setDescription(t(g, 'kalja.entryDesc', { user: `<@${entry.user_id}>`, quote: entry.quote }));
  if (entry.meant) e.addFields({ name: t(g, 'kalja.meant'), value: entry.meant, inline: false });
  e.addFields(
    { name: t(g, 'kalja.caughtBy'), value: `<@${entry.added_by}>`, inline: true },
    { name: t(g, 'kalja.totalLabel'), value: t(g, 'kalja.totalValue', { n: total ?? repo.countFor(g, entry.user_id) }), inline: true },
  );
  e.setFooter({ text: t(g, 'kalja.footer') });
  return e;
}

/** Channel to post log entries in: configured kalja channel (if the bot can post there), otherwise the current channel. */
async function logChannel(guild, fallback) {
  const id = settings.get(guild.id).kalja?.channelId;
  if (!id) return { channel: fallback, configured: false };
  const ch = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
  if (!ch || !ch.isTextBased?.()) return { channel: fallback, configured: false };
  return { channel: ch, configured: true };
}

/**
 * Record a kalja and post it. Returns { entry, message, channel, total }.
 * Throws UserError on invalid input.
 */
async function add(interaction, { user, quote, meant }) {
  const { UserError } = require('../utils/errors');
  const g = interaction.guildId;
  if (!user) throw new UserError('kalja.noUser');
  if (user.bot) throw new UserError('kalja.botUser');
  const q = cleanText(quote, QUOTE_MAX);
  if (q.replace(/\s/g, '').length < 1) throw new UserError('kalja.emptyQuote');
  const m = meant ? cleanText(meant, MEANT_MAX) || null : null;
  const id = repo.add(g, { userId: user.id, quote: q, meant: m, addedBy: interaction.user.id });
  const total = repo.countFor(g, user.id);
  const entry = repo.get(g, id);
  const { channel, configured } = await logChannel(interaction.guild, interaction.channel);
  let message = null;
  try {
    message = await channel.send({ embeds: [entryEmbed(g, entry, { total })], allowedMentions: { users: [user.id] } });
    repo.setMessage(id, channel.id, message.id);
    await message.react?.('😂').catch(() => null);
  } catch (err) {
    logger.warn('[kalja] could not post entry:', err.code || err.message);
    if (configured && channel.id !== interaction.channel?.id) {
      try { message = await interaction.channel.send({ embeds: [entryEmbed(g, entry, { total })], allowedMentions: { users: [user.id] } }); repo.setMessage(id, interaction.channel.id, message.id); await message.react?.('😂').catch(() => null); } catch { message = null; }
    }
  }
  return { entry: repo.get(g, id), message, channel: message?.channel || channel, total, postedInLog: Boolean(message && configured && message.channel?.id === channel.id) };
}

function topEmbed(g) {
  const rows = repo.top(g, 10);
  const lines = rows.map((r, i) => {
    const crown = i === 0 ? ` — ${t(g, 'kalja.king')}` : '';
    return `${MEDALS[i] || `**${i + 1}.**`} <@${r.user_id}> — **${r.n}** ${t(g, r.n === 1 ? 'kalja.one' : 'kalja.many')}${crown}`;
  });
  return embeds.base(g).setTitle(t(g, 'kalja.topTitle'))
    .setDescription(lines.length ? lines.join('\n') : t(g, 'kalja.empty'))
    .setFooter({ text: t(g, 'kalja.topFooter', { total: repo.count(g) }) });
}

function listEmbed(g, user = null) {
  const rows = repo.latest(g, { userId: user?.id || null, limit: 10 });
  const lines = rows.map((r) => {
    const meant = r.meant ? ` _(${t(g, 'kalja.meantShort')}: ${r.meant})_` : '';
    return `**#${r.id}** <@${r.user_id}>: «${r.quote}»${meant} — <t:${Math.floor(r.created_at / 1000)}:d>`;
  });
  const e = embeds.base(g).setTitle(user ? t(g, 'kalja.listUserTitle', { user: user.username }) : t(g, 'kalja.listTitle'))
    .setDescription(lines.length ? lines.join('\n') : t(g, user ? 'kalja.emptyUser' : 'kalja.empty'));
  if (user) e.setFooter({ text: t(g, 'kalja.userTotal', { n: repo.countFor(g, user.id) }) });
  return e;
}

/** Delete an entry (permission checked) and try to delete the bot's posted log message. */
async function remove(interaction, id) {
  const { UserError } = require('../utils/errors');
  const g = interaction.guildId;
  const entry = repo.get(g, id);
  if (!entry) throw new UserError('kalja.notFound', { id });
  if (!canDelete(interaction.member, entry)) throw new UserError('kalja.cannotDelete');
  repo.remove(g, id);
  let messageDeleted = false;
  if (entry.message_id && entry.channel_id) {
    const ch = interaction.guild.channels.cache.get(entry.channel_id) || await interaction.guild.channels.fetch(entry.channel_id).catch(() => null);
    const msg = ch ? await ch.messages.fetch(entry.message_id).catch(() => null) : null;
    if (msg) messageDeleted = await msg.delete().then(() => true, () => false);
  }
  return { entry, messageDeleted };
}

/** Configure the kalja channel. Checks the bot can post embeds there. */
async function setup(guild, channel) {
  const { UserError } = require('../utils/errors');
  if (!channel || !channel.isTextBased?.()) throw new UserError('kalja.badChannel');
  const me = guild.members.me || await guild.members.fetchMe?.();
  const p = me && channel.permissionsFor?.(me);
  if (p && !p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new UserError('kalja.botCantPost', { channel: `<#${channel.id}>` });
  settings.set(guild.id, 'kalja.channelId', channel.id);
  return channel;
}

module.exports = { QUOTE_MAX, MEANT_MAX, cleanText, isAdmin, canDelete, entryEmbed, logChannel, add, topEmbed, listEmbed, remove, setup };
