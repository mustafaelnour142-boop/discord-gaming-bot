'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const reply = require('../../utils/reply');
const logging = require('../../systems/logging');
const { t } = require('../../utils/i18n');
module.exports = {
  data: new SlashCommandBuilder().setName('purge').setDescription('حذف رسائل جماعي مع فلاتر')
    .addIntegerOption((o) => o.setName('amount').setDescription('عدد الرسائل (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => o.setName('user').setDescription('رسائل عضو معين فقط'))
    .addStringOption((o) => o.setName('filter').setDescription('فلتر إضافي').addChoices(
      { name: 'البوتات فقط', value: 'bots' }, { name: 'روابط', value: 'links' }, { name: 'مرفقات/صور', value: 'attachments' }, { name: 'البشر فقط', value: 'humans' }))
    .addStringOption((o) => o.setName('contains').setDescription('تحتوي على نص'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  permission: 'mod', cooldown: 5, botPermissions: [PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory],
  async execute(interaction) {
    const amount = interaction.options.getInteger('amount');
    const user = interaction.options.getUser('user');
    const filter = interaction.options.getString('filter');
    const contains = interaction.options.getString('contains')?.toLowerCase();
    await interaction.deferReply({ flags: reply.Ephemeral });
    const fetched = await interaction.channel.messages.fetch({ limit: 100 });
    const twoWeeks = Date.now() - 14 * 864e5;
    const list = [...fetched.values()].filter((m) => m.createdTimestamp > twoWeeks && !m.pinned)
      .filter((m) => !user || m.author.id === user.id)
      .filter((m) => !filter || (filter === 'bots' ? m.author.bot : filter === 'humans' ? !m.author.bot : filter === 'links' ? /https?:\/\//i.test(m.content) : m.attachments.size > 0))
      .filter((m) => !contains || m.content.toLowerCase().includes(contains))
      .slice(0, amount);
    const deleted = list.length ? await interaction.channel.bulkDelete(list, true) : new Map();
    await logging.send(interaction.guild, 'moderation', logging.make(interaction.guild, 'warning', t(interaction.guildId, 'logs.purge'))
      .setDescription(`${deleted.size} • <#${interaction.channel.id}> • <@${interaction.user.id}>`));
    return reply.ok(interaction, 'mod.purged', { n: deleted.size });
  },
};
