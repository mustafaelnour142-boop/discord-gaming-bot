'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../../systems/moderation');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
module.exports = {
  data: new SlashCommandBuilder().setName('kick').setDescription('طرد عضو من السيرفر')
    .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('السبب').setMaxLength(500))
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
  permission: 'mod', cooldown: 3, botPermissions: [PermissionFlagsBits.KickMembers],
  async execute(interaction) {
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason') || '—';
    const target = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!target) throw new UserError('errors.memberNotFound');
    mod.assertCanModerate(interaction, target);
    await mod.notify(interaction.guild, user, 'kick', reason);
    await target.kick(`${interaction.user.tag}: ${reason}`);
    const id = await mod.record(interaction, 'kick', user, reason);
    return reply.ok(interaction, 'mod.kicked', { user: user.tag, reason, case: id });
  },
};
