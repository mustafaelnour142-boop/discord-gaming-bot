'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  ChannelType, PermissionFlagsBits, AttachmentBuilder, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const { tickets } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const perms = require('../utils/permissions');
const logging = require('./logging');
const logger = require('../utils/logger');
const ticketAssistant = require('./ticketAssistant');

const CATEGORY_EMOJI = { support: '🛠️', report: '🚨', tournament: '🏆', partnership: '🤝', vip: '💎', other: '📩' };

/** Advanced ticket system (feature 11): categories, modal subject, claim, close/reopen, transcripts. */
function panel(guildId) {
  const s = settings.get(guildId);
  const e = embeds.base(guildId).setTitle(t(guildId, 'tickets.panelTitle')).setDescription(t(guildId, 'tickets.panelDesc'));
  const select = new StringSelectMenuBuilder().setCustomId(cid('ticket', 'open')).setPlaceholder(t(guildId, 'tickets.placeholder'))
    .addOptions(s.tickets.categories.slice(0, 25).map((c) => ({ label: t(guildId, `tickets.categories.${c}`), value: c, emoji: CATEGORY_EMOJI[c] || '📩' })));
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(select)] };
}

const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
function controls(guildId, ticket) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('ticket', 'claim', ticket.id)).setLabel(t(guildId, 'tickets.claim')).setEmoji('🙋').setStyle(ButtonStyle.Primary).setDisabled(!!ticket.claimed_by),
    new ButtonBuilder().setCustomId(cid('ticket', 'priority', ticket.id)).setLabel(`الأولوية: ${ticket.priority || 'normal'}`).setEmoji('🚦').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(cid('ticket', 'close', ticket.id)).setLabel(t(guildId, 'tickets.close')).setEmoji('🔒').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(cid('ticket', 'transcript', ticket.id)).setLabel(t(guildId, 'tickets.transcript')).setEmoji('📄').setStyle(ButtonStyle.Secondary),
  );
}
function ratingRow(ticket) {
  return new ActionRowBuilder().addComponents([1, 2, 3, 4, 5].map((n) =>
    new ButtonBuilder().setCustomId(cid('ticket', 'rate', ticket.id, n)).setLabel(String(n)).setEmoji('⭐').setStyle(ButtonStyle.Secondary)));
}
/** Claim-by-specialty: when tickets.categoryRoles maps this category, only those roles (or admins) may claim. */
function canClaim(member, ticket) {
  const s = settings.get(member.guild.id);
  const roles = s.tickets.categoryRoles?.[ticket.category] || [];
  if (!roles.length) return isStaff(member);
  return perms.hasLevel(member, 'admin') || member.roles.cache.some((r) => roles.includes(r.id));
}
/** Auto-close tickets idle longer than tickets.idleCloseHours (0 = off), with a warning message first. */
async function closeIdleTickets(client) {
  for (const guild of client.guilds.cache.values()) {
    const hours = settings.get(guild.id).tickets.idleCloseHours || 0;
    if (!hours) continue;
    for (const row of tickets.idleOpen(guild.id, Date.now() - hours * 3600_000)) {
      const ch = row.channel_id ? guild.channels.cache.get(row.channel_id) : null;
      if (ch) await ch.send('⏰ التذكرة دي خاملة من فترة طويلة فاتقفلت تلقائياً. لو لسه محتاج مساعدة افتح تذكرة جديدة.').catch(() => {});
      tickets.close(row.id, client.user.id);
      await ch?.permissionOverwrites?.edit(row.user_id, { SendMessages: false }).catch(() => {});
    }
  }
}

function isStaff(member) {
  const s = settings.get(member.guild.id);
  return perms.hasLevel(member, 'mod') || member.roles.cache.some((r) => s.tickets.supportRoles.includes(r.id));
}

const STALE_NULL_CHANNEL_MS = 60 * 1000;

/**
 * Close "open" ticket rows whose channel no longer exists (deleted by hand,
 * or channel creation failed after the row was inserted). Without this the
 * member is blocked forever with "you already have an open ticket" and
 * /ticket stats counts ghosts. A row with no channel yet is only stale
 * after a grace period so an in-flight creation is never closed.
 * Returns { closed: [ids], stillOpen: [rows] } for the requested scope.
 */
async function reconcileOpenTickets(guild, { userId = null, nowMs = Date.now() } = {}) {
  const rows = userId ? tickets.openByUser(guild.id, userId) : tickets.openInGuild(guild.id);
  if (!rows.length) return { closed: [], stillOpen: [] };
  let fetched = null;
  try { fetched = await guild.channels.fetch(); } catch { fetched = null; }
  const verified = fetched && typeof fetched.has === 'function';
  const closed = []; const stillOpen = [];
  for (const row of rows) {
    const stale = !row.channel_id
      ? nowMs - Number(row.created_at || 0) > STALE_NULL_CHANNEL_MS
      : verified && !fetched.has(row.channel_id);
    if (stale) { tickets.close(row.id, guild.client?.user?.id || null); closed.push(row.id); }
    else stillOpen.push(row);
  }
  return { closed, stillOpen };
}

/** Close every open ticket of a member (records + lock the channels). */
async function closeUserTickets(guild, userId, closedBy) {
  const rows = tickets.openByUser(guild.id, userId);
  for (const row of rows) {
    tickets.close(row.id, closedBy);
    const ch = row.channel_id ? guild.channels.cache.get(row.channel_id) : null;
    await ch?.permissionOverwrites?.edit(userId, { SendMessages: false }).catch(() => {});
  }
  return rows.length;
}

/**
 * Clear staff notification for a newly opened ticket, in the admin channel
 * («مساعد-الإدارة» first, then mod-logs/logs, then a staff-chat-named
 * channel), with the ticket type, member, subject and a link to the ticket
 * channel. When the ticket assistant is on, this opening notice is
 * information-only (no role ping): «مساعد الإدارة» answers inside the ticket
 * first and pings staff itself only on escalation — one ping, when it
 * matters, instead of a ping on every ticket. When the assistant is off the
 * notice keeps its PR #44 behaviour and mentions admin/mod/support roles.
 */
async function notifyStaff(guild, ticket, channel, user, category, subject, { mention = true } = {}) {
  const g = guild.id;
  const s = settings.get(g);
  if (s.tickets?.notifyStaff === false) return null; // dashboard switch
  const target = ticketAssistant.findStaffChannel(guild, s);
  if (!target) {
    logger.warn('[tickets] no admin channel found guild=' + g + ' ticket=' + ticket.id + ' — staff notification skipped');
    return null;
  }
  const roleIds = mention ? ticketAssistant.staffRoleIds(guild, s) : [];
  const e = embeds.base(g).setTitle(t(g, 'tickets.staffNotifyTitle', { id: ticket.id }))
    .addFields(
      { name: t(g, 'tickets.category'), value: `${CATEGORY_EMOJI[category] || '📩'} ${t(g, `tickets.categories.${category}`)}`, inline: true },
      { name: t(g, 'tickets.member'), value: `<@${user.id}>`, inline: true },
      { name: t(g, 'tickets.subject'), value: subject || '—' },
      { name: t(g, 'tickets.channel'), value: `<#${channel.id}>` },
      ...(mention ? [] : [{ name: t(g, 'tickets.assistantHandling'), value: t(g, 'tickets.assistantHandlingDesc') }]),
    );
  await target.send({
    content: roleIds.map((r) => `<@&${r}>`).join(' ') || undefined,
    allowedMentions: { roles: roleIds },
    embeds: [e],
  }).catch((err) => logger.warn('[tickets] staff notification failed guild=' + g + ' ticket=' + ticket.id + ': ' + err.message));
  return target;
}

async function openTicket(interaction, category, subject) {
  const g = interaction.guildId;
  const s = settings.get(g);
  const { stillOpen } = await reconcileOpenTickets(interaction.guild, { userId: interaction.user.id });
  if (stillOpen.length >= s.tickets.maxOpen) {
    const existing = stillOpen.find((r) => r.channel_id);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(cid('ticket', 'forceclose')).setLabel(t(g, 'tickets.closeMine')).setEmoji('🔒').setStyle(ButtonStyle.Danger),
    );
    return interaction.editReply({
      embeds: [embeds.error(g, t(g, existing ? 'tickets.limitChannel' : 'tickets.limit', { channel: existing ? `<#${existing.channel_id}>` : '' }))],
      components: [row],
    });
  }
  const id = tickets.create(g, null, interaction.user.id, category, subject);
  const staffRoles = [...new Set([...s.tickets.supportRoles, ...s.roles.mod, ...s.roles.admin])];
  let channel;
  try {
    channel = await interaction.guild.channels.create({
    name: `ticket-${String(id).padStart(4, '0')}-${interaction.user.username}`.slice(0, 90),
    type: ChannelType.GuildText,
    parent: s.categories.tickets || null,
    topic: `Ticket #${id} | ${category} | ${interaction.user.id}`,
    permissionOverwrites: [
      { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory] },
      { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ReadMessageHistory] },
      ...staffRoles.filter((r) => interaction.guild.roles.cache.has(r)).map((r) => ({ id: r, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
    ],
    });
  } catch (err) {
    // Roll back the row: a failed channel creation must not leave a ghost
    // "open" ticket that blocks the member and inflates the stats.
    tickets.remove(id);
    return interaction.editReply({ embeds: [embeds.error(g, t(g, 'tickets.createFailed'))] });
  }
  tickets.setChannel(id, channel.id);
  const ticket = tickets.get(id);
  // «مساعد الإدارة» answers inside the ticket first; staff are pinged only on
  // escalation (or immediately, as before, when the assistant is switched off).
  const assistantOn = ticketAssistant.isEnabled(s);
  const pingRoles = assistantOn ? [] : staffRoles.filter((r) => interaction.guild.roles.cache.has(r));
  const e = embeds.base(g).setTitle(t(g, 'tickets.openedTitle', { id }))
    .setDescription(t(g, assistantOn ? 'tickets.openedDescAssistant' : 'tickets.openedDesc', { user: `<@${interaction.user.id}>` }))
    .addFields({ name: t(g, 'tickets.category'), value: t(g, `tickets.categories.${category}`), inline: true }, { name: t(g, 'tickets.subject'), value: subject || '—' });
  await channel.send({ content: `<@${interaction.user.id}> ${pingRoles.map((r) => `<@&${r}>`).join(' ')}`.trim(), allowedMentions: { users: [interaction.user.id], roles: pingRoles }, embeds: [e], components: [controls(g, ticket)] });
  await notifyStaff(interaction.guild, ticket, channel, interaction.user, category, subject, { mention: !assistantOn });
  await interaction.editReply({ embeds: [embeds.success(g, t(g, 'tickets.created', { channel: `<#${channel.id}>` }))] });
  await logging.send(interaction.guild, 'server', logging.make(interaction.guild, 'info', t(g, 'logs.ticketOpened')).setDescription(`#${id} • <@${interaction.user.id}> • ${category}`));
  if (assistantOn) await ticketAssistant.onTicketOpened(interaction.guild, channel, ticket);
}

/** Build a plain-text + HTML transcript of a channel. */
async function buildTranscript(channel, ticket) {
  const all = []; let before;
  for (let i = 0; i < 10; i++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    all.push(...batch.values()); before = batch.last().id;
    if (batch.size < 100) break;
  }
  all.reverse();
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const lines = all.map((m) => `<div class="m"><b>${esc(m.author.tag)}</b> <i>${m.createdAt.toISOString()}</i><p>${esc(m.content || '')}${m.embeds.map((e) => `<br>[embed] ${esc(e.title || '')} ${esc(e.description || '')}`).join('')}${[...m.attachments.values()].map((a) => `<br><a href="${a.url}">${esc(a.name)}</a>`).join('')}</p></div>`);
  const html = `<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><title>Ticket #${ticket.id}</title><style>body{font-family:sans-serif;background:#313338;color:#dbdee1;padding:20px}.m{border-bottom:1px solid #444;padding:6px}i{color:#999;font-size:12px}</style><body><h2>Ticket #${ticket.id} — ${esc(ticket.category)}</h2>${lines.join('\n')}</body></html>`;
  return new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: `ticket-${ticket.id}.html` });
}

async function sendTranscript(guild, channel, ticket) {
  const file = await buildTranscript(channel, ticket);
  const s = settings.get(guild.id);
  const target = guild.channels.cache.get(s.channels.transcripts || s.channels.logs);
  const e = embeds.info(guild.id, t(guild.id, 'tickets.transcriptLog', { id: ticket.id, user: `<@${ticket.user_id}>`, closer: ticket.closed_by ? `<@${ticket.closed_by}>` : '—' }));
  if (target?.isTextBased()) await target.send({ embeds: [e], files: [file] }).catch(() => {});
  const user = await guild.client.users.fetch(ticket.user_id).catch(() => null);
  await user?.send({ embeds: [e], files: [await buildTranscript(channel, ticket)] }).catch(() => {});
  return file;
}

module.exports = {
  customIdPrefix: 'ticket', panel, openTicket, buildTranscript, sendTranscript, isStaff, reconcileOpenTickets, closeUserTickets, notifyStaff, canClaim, closeIdleTickets, PRIORITIES,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const eph = (key, vars, type = 'error') => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });

    if (action === 'open') {
      const category = interaction.values[0];
      const modal = new ModalBuilder().setCustomId(cid('ticket', 'modal', category)).setTitle(t(g, 'tickets.modalTitle'))
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('subject').setLabel(t(g, 'tickets.subject')).setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(true)));
      return interaction.showModal(modal);
    }
    if (action === 'modal') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return openTicket(interaction, args[0], interaction.fields.getTextInputValue('subject'));
    }

    if (action === 'forceclose') {
      await reconcileOpenTickets(interaction.guild, { userId: interaction.user.id });
      const n = await closeUserTickets(interaction.guild, interaction.user.id, interaction.user.id);
      return interaction.update({ embeds: [embeds.success(g, t(g, 'tickets.closedMine', { count: n }))], components: [] });
    }

    const ticket = tickets.get(Number(args[0]));
    if (!ticket) return eph('tickets.notFound');
    const staff = isStaff(interaction.member);

    if (action === 'priority') {
      if (!staff) return eph('tickets.staffOnly');
      const next = PRIORITIES[(PRIORITIES.indexOf(ticket.priority || 'normal') + 1) % PRIORITIES.length];
      tickets.setPriority(ticket.id, next);
      return interaction.update({ components: [controls(g, { ...ticket, priority: next })] });
    }
    if (action === 'rate') {
      if (interaction.user.id !== ticket.user_id) return eph('tickets.staffOnly');
      const n = Math.min(5, Math.max(1, Number(args[1]) || 0));
      tickets.setRating(ticket.id, n);
      return interaction.update({ content: `⭐ شكراً! تقييمك ${n}/5 اتسجل.`, embeds: [], components: [] });
    }
    if (action === 'claim') {
      if (!canClaim(interaction.member, ticket)) return eph('tickets.staffOnly');
      tickets.claim(ticket.id, interaction.user.id);
      tickets.markStaffJoined(ticket.id); // a human took over: the assistant stands down
      await interaction.update({ components: [controls(g, { ...ticket, claimed_by: interaction.user.id })] });
      return interaction.followUp({ embeds: [embeds.success(g, t(g, 'tickets.claimed', { user: `<@${interaction.user.id}>` }))] });
    }
    if (action === 'close') {
      if (!staff && interaction.user.id !== ticket.user_id) return eph('tickets.staffOnly');
      if (ticket.status === 'closed') return eph('tickets.alreadyClosed');
      tickets.close(ticket.id, interaction.user.id);
      await interaction.channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: false }).catch(() => {});
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(cid('ticket', 'reopen', ticket.id)).setLabel(t(g, 'tickets.reopen')).setEmoji('🔓').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(cid('ticket', 'delete', ticket.id)).setLabel(t(g, 'tickets.delete')).setEmoji('🗑️').setStyle(ButtonStyle.Danger),
      );
      const ratingOn = settings.get(g).tickets.rating !== false;
      return interaction.reply({ embeds: [embeds.warning(g, t(g, 'tickets.closed', { user: `<@${interaction.user.id}>` }))], components: ratingOn ? [row, ratingRow(ticket)] : [row] });
    }
    if (action === 'reopen') {
      if (!staff) return eph('tickets.staffOnly');
      tickets.reopen(ticket.id);
      await interaction.channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: true }).catch(() => {});
      return interaction.update({ embeds: [embeds.success(g, t(g, 'tickets.reopened'))], components: [] });
    }
    if (action === 'transcript') {
      if (!staff) return eph('tickets.staffOnly');
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return interaction.editReply({ files: [await buildTranscript(interaction.channel, ticket)] });
    }
    if (action === 'delete') {
      if (!staff) return eph('tickets.staffOnly');
      await interaction.reply({ embeds: [embeds.warning(g, t(g, 'tickets.deleting'))] });
      await sendTranscript(interaction.guild, interaction.channel, { ...ticket, closed_by: ticket.closed_by || interaction.user.id });
      setTimeout(() => interaction.channel.delete('Ticket deleted').catch(() => {}), 5000);
    }
  },
};
