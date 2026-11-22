'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../../systems/moderation');
const reply = require('../../utils/reply');
const { parseDuration, formatDuration } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
const MAX = 28 * 864e5;
module.exports = {
  data: new SlashCommandBuilder().setName('timeout').setDescription('إسكات مؤقت (تايم أوت) لعضو أو إزالته')
    .addSubcommand((s) => s.setName('set').setDescription('إعطاء تايم أوت')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
      .addStringOption((o) => o.setName('duration').setDescription('المدة مثل 10m أو 1h أو 2d (حد أقصى 28d)').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('السبب')))
    .addSubcommand((s) => s.setName('remove').setDescription('إزالة التايم أوت')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  permission: 'mod', botPermissions: [PermissionFlagsBits.ModerateMembers],
  async execute(interaction) {
    const user = interaction.options.getUser('user');
    const target = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!target) throw new UserError('errors.memberNotFound');
    mod.assertCanModerate(interaction, target);
    if (interaction.options.getSubcommand() === 'remove') {
      await target.timeout(null);
      await mod.record(interaction, 'untimeout', user, '—');
      return reply.ok(interaction, 'mod.untimedOut', { user: user.tag });
    }
    const duration = parseDuration(interaction.options.getString('duration'));
    if (!duration || duration > MAX) throw new UserError('errors.invalidDuration');
    const reason = interaction.options.getString('reason') || '—';
    await target.timeout(duration, reason);
    await mod.notify(interaction.guild, user, 'timeout', reason, duration);
    const id = await mod.record(interaction, 'timeout', user, reason, duration);
    return reply.ok(interaction, 'mod.timedOut', { user: user.tag, duration: formatDuration(duration), case: id });
  },
};
