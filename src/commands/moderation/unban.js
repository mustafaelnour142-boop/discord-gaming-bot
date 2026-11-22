'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../../systems/moderation');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
module.exports = {
  data: new SlashCommandBuilder().setName('unban').setDescription('فك الحظر عن مستخدم')
    .addStringOption((o) => o.setName('user_id').setDescription('ID المستخدم').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('السبب'))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  permission: 'mod', botPermissions: [PermissionFlagsBits.BanMembers],
  async execute(interaction) {
    const id = interaction.options.getString('user_id').replace(/\D/g, '');
    const reason = interaction.options.getString('reason') || '—';
    const ban = await interaction.guild.bans.fetch(id).catch(() => null);
    if (!ban) throw new UserError('mod.notBanned');
    await interaction.guild.members.unban(id, reason);
    const c = await mod.record(interaction, 'unban', ban.user, reason);
    return reply.ok(interaction, 'mod.unbanned', { user: ban.user.tag, case: c });
  },
};
