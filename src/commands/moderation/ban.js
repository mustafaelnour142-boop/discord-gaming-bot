'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../../systems/moderation');
const reply = require('../../utils/reply');
const { moderation } = require('../../db/repositories');
const { parseDuration } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
module.exports = {
  data: new SlashCommandBuilder().setName('ban').setDescription('حظر عضو (يمكن تحديد مدة)')
    .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('السبب').setMaxLength(500))
    .addStringOption((o) => o.setName('duration').setDescription('مدة الحظر المؤقت مثل 7d (اتركه فارغاً للدائم)'))
    .addIntegerOption((o) => o.setName('delete_days').setDescription('حذف رسائل آخر كم يوم (0-7)').setMinValue(0).setMaxValue(7))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  permission: 'mod', cooldown: 3, botPermissions: [PermissionFlagsBits.BanMembers],
  async execute(interaction) {
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason') || '—';
    const durStr = interaction.options.getString('duration');
    const duration = durStr ? parseDuration(durStr) : null;
    if (durStr && !duration) throw new UserError('errors.invalidDuration');
    const target = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (target) mod.assertCanModerate(interaction, target);
    await mod.notify(interaction.guild, user, 'ban', reason, duration);
    await interaction.guild.members.ban(user.id, { reason: `${interaction.user.tag}: ${reason}`, deleteMessageSeconds: (interaction.options.getInteger('delete_days') || 0) * 86400 });
    const id = await mod.record(interaction, 'ban', user, reason, duration);
    if (duration) moderation.schedule(interaction.guildId, user.id, 'unban', Date.now() + duration); // persisted, survives restarts
    return reply.ok(interaction, 'mod.banned', { user: user.tag, reason, case: id });
  },
};
