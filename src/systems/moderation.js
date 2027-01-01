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

/** Escalation ladder: warns → timeout → longer timeout. Pure, for tests. */
function escalationFor(warnCount, cfg = {}) {
  const after = cfg.timeoutAfterWarns ?? 3;
  if (!after || warnCount < after) return null;
  const base = cfg.timeoutMinutes ?? 10;
  const minutes = Math.min(base * 2 ** (warnCount - after), 7 * 24 * 60);
  return { action: 'timeout', minutes };
}

/** Record case + log (feature 8, 12). Warns auto-escalate per automod settings. */
async function record(interaction, action, user, reason, duration = null) {
  const g = interaction.guildId;
  const id = moderation.addCase(g, action, user.id, interaction.user.id, reason, duration);
  if (action === 'warn') {
    const esc = escalationFor(moderation.countWarns(g, user.id), settings.get(g).automod);
    const member = interaction.guild.members.cache.get(user.id);
    if (esc && member?.moderatable) {
      await member.timeout(esc.minutes * 60_000, `تصعيد تلقائي بعد ${moderation.countWarns(g, user.id)} تحذيرات`).catch(() => {});
      moderation.addCase(g, 'timeout', user.id, interaction.client.user.id, 'تصعيد تلقائي (تحذيرات)', esc.minutes);
    }
  }
  await logging.send(interaction.guild, 'moderation', logging.make(interaction.guild, 'warning', `${t(g, `mod.actions.${action}`)} • Case #${id}`)
    .addFields({ name: t(g, 'common.user'), value: `<@${user.id}> (${user.id})`, inline: true }, { name: t(g, 'common.moderator'), value: `<@${interaction.user.id}>`, inline: true },
      { name: t(g, 'common.reason'), value: reason || '—' }, ...(duration ? [{ name: t(g, 'common.duration'), value: formatDuration(duration), inline: true }] : [])), [], { action });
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

module.exports = { assertCanModerate, notify, record, ensureMutedRole, escalationFor, PermissionFlagsBits };
