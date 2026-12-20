'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { events } = require('../db/repositories');
const settings = require('../db/repositories/settings');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const { ts } = require('../utils/time');
const games = require('../config/games');

/** Server events with open/close notifications (feature 39). */
function render(guildId, ev) {
  const parts = events.participants(ev.id);
  const e = embeds.base(guildId, ev.status === 'open' ? 'success' : ev.status === 'closed' ? 'error' : 'primary')
    .setTitle(`📅 ${ev.name}`).setDescription(ev.description || null)
    .addFields(
      { name: t(guildId, 'events.game'), value: ev.game ? games.displayName(ev.game, settings.get(guildId).language) : '—', inline: true },
      { name: t(guildId, 'events.status'), value: t(guildId, `events.statuses.${ev.status}`), inline: true },
      { name: t(guildId, 'events.participants'), value: String(parts.length), inline: true },
      { name: t(guildId, 'events.starts'), value: ts(ev.starts_at, 'F') + ` (${ts(ev.starts_at, 'R')})`, inline: true },
      { name: t(guildId, 'events.ends'), value: ev.ends_at ? ts(ev.ends_at, 'F') : '—', inline: true },
    ).setFooter({ text: `Event #${ev.id}` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('event', 'join', ev.id)).setLabel(t(guildId, 'events.join')).setEmoji('🙋').setStyle(ButtonStyle.Success).setDisabled(ev.status === 'closed'),
    new ButtonBuilder().setCustomId(cid('event', 'leave', ev.id)).setLabel(t(guildId, 'events.leave')).setStyle(ButtonStyle.Secondary).setDisabled(ev.status === 'closed'),
  );
  return { embeds: [e], components: [row] };
}

async function setStatus(client, ev, status) {
  events.setStatus(ev.id, status);
  const updated = { ...ev, status };
  const guild = client.guilds.cache.get(ev.guild_id);
  if (!guild) return;
  const s = settings.get(guild.id);
  const ch = guild.channels.cache.get(ev.channel_id || s.channels.events);
  if (!ch?.isTextBased()) return;
  const msg = ev.message_id && await ch.messages.fetch(ev.message_id).catch(() => null);
  if (msg) await msg.edit(render(guild.id, updated)).catch(() => {});
  const ping = [s.roles.eventPing && `<@&${s.roles.eventPing}>`, ...events.participants(ev.id).slice(0, 40).map((u) => `<@${u}>`)].filter(Boolean).join(' ');
  await ch.send({ content: ping || undefined, allowedMentions: { roles: s.roles.eventPing ? [s.roles.eventPing] : [], users: events.participants(ev.id).slice(0, 40) }, embeds: [embeds.base(guild.id, status === 'open' ? 'success' : 'warning').setDescription(t(guild.id, status === 'open' ? 'events.openedNotice' : 'events.closedNotice', { name: ev.name }))] }).catch(() => {});
}

module.exports = {
  customIdPrefix: 'event', render, setStatus,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const ev = events.get(Number(args[0]));
    if (!ev || ev.status === 'closed') return interaction.reply({ embeds: [embeds.error(g, t(g, 'events.notFound'))], flags: MessageFlags.Ephemeral });
    if (action === 'join') events.join(ev.id, interaction.user.id); else events.leave(ev.id, interaction.user.id);
    await interaction.update(render(g, ev));
    return interaction.followUp({ embeds: [embeds.success(g, t(g, action === 'join' ? 'events.joined' : 'events.left', { name: ev.name }))], flags: MessageFlags.Ephemeral });
  },
};
