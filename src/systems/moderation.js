'use strict';
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { moderation } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logging = require('./logging');
const perms = require('../utils/permissions');
const { UserError } = require('../utils/errors');
const { formatDuration } = require('../utils/time');

/** Ensure the actor may act on target (hierarchy). Throws UserError. */
function assertCanModerate(interaction, target) {
  const key = perms.canModerate(interaction.member, target, interaction.guild.members.me);
  if (key) throw new UserError(key);
}

async function notify(guild, user, action, reason, duration) {
  const g = guild.id;
  await user.send({ embeds: [embeds.warning(g, t(g, 'mod.dm', { server: guild.name, action: t(g, `mod.actions.${action}`), reason: reason || '—', duration: duration ? formatDuration(duration) : '—' }))] }).catch(() => {});
}

/** Record case + log (feature 8, 12). */
async function record(interaction, action, user, reason, duration = null) {
  const g = interaction.guildId;
  const id = moderation.addCase(g, action, user.id, interaction.user.id, reason, duration);
  await logging.send(interaction.guild, 'moderation', logging.make(interaction.guild, 'warning', `${t(g, `mod.actions.${action}`)} • Case #${id}`)
    .addFields({ name: t(g, 'common.user'), value: `<@${user.id}> (${user.id})`, inline: true }, { name: t(g, 'common.moderator'), value: `<@${interaction.user.id}>`, inline: true },
      { name: t(g, 'common.reason'), value: reason || '—' }, ...(duration ? [{ name: t(g, 'common.duration'), value: formatDuration(duration), inline: true }] : [])));
  return id;
}

/** Get (or create) the muted role, denying Send/Speak in all channels. */
async function ensureMutedRole(guild) {
  const s = settings.get(guild.id);
  let role = s.roles.muted && guild.roles.cache.get(s.roles.muted);
  if (role) return role;
  role = await guild.roles.create({ name: 'Muted', color: 0x555555, permissions: [], reason: 'Mute role' });
  for (const ch of guild.channels.cache.values()) {
    if (!ch.permissionOverwrites) continue;
    await ch.permissionOverwrites.create(role, { SendMessages: false, Speak: false, AddReactions: false, SendMessagesInThreads: false, CreatePublicThreads: false }).catch(() => {});
  }
  settings.set(guild.id, 'roles.muted', role.id);
  return role;
}

module.exports = { assertCanModerate, notify, record, ensureMutedRole, PermissionFlagsBits };
