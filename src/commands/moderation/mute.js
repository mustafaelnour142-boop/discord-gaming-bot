'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../../systems/moderation');
const reply = require('../../utils/reply');
const { moderation } = require('../../db/repositories');
const { parseDuration, formatDuration } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
module.exports = {
  data: new SlashCommandBuilder().setName('mute').setDescription('ميوت (رتبة Muted) — كتابي وصوتي')
    .addSubcommand((s) => s.setName('add').setDescription('إعطاء ميوت')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
      .addStringOption((o) => o.setName('duration').setDescription('المدة مثل 30m (اختياري)'))
      .addStringOption((o) => o.setName('reason').setDescription('السبب')))
    .addSubcommand((s) => s.setName('remove').setDescription('فك الميوت').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  permission: 'mod', botPermissions: [PermissionFlagsBits.ManageRoles],
  async execute(interaction) {
    const user = interaction.options.getUser('user');
    const target = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!target) throw new UserError('errors.memberNotFound');
    mod.assertCanModerate(interaction, target);
    await interaction.deferReply();
    const role = await mod.ensureMutedRole(interaction.guild);
    if (interaction.options.getSubcommand() === 'remove') {
      await target.roles.remove(role);
      if (target.voice.channel) await target.voice.setMute(false).catch(() => {});
      moderation.cancelActions(interaction.guildId, user.id, 'unmute');
      await mod.record(interaction, 'unmute', user, '—');
      return reply.ok(interaction, 'mod.unmuted', { user: user.tag });
    }
    const durStr = interaction.options.getString('duration');
    const duration = durStr ? parseDuration(durStr) : null;
    if (durStr && !duration) throw new UserError('errors.invalidDuration');
    const reason = interaction.options.getString('reason') || '—';
    await target.roles.add(role, reason);
    if (target.voice.channel) await target.voice.setMute(true, reason).catch(() => {});
    await mod.notify(interaction.guild, user, 'mute', reason, duration);
    const id = await mod.record(interaction, 'mute', user, reason, duration);
    moderation.cancelActions(interaction.guildId, user.id, 'unmute');
    if (duration) moderation.schedule(interaction.guildId, user.id, 'unmute', Date.now() + duration);
    return reply.ok(interaction, 'mod.muted', { user: user.tag, duration: duration ? formatDuration(duration) : '∞', case: id });
  },
};
