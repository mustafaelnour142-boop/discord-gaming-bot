'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const settings = require('../../db/repositories/settings');
const weeklySummary = require('../../systems/weeklySummary');
const reply = require('../../utils/reply');

module.exports = {
  data: new SlashCommandBuilder().setName('summary').setDescription('الملخص الأسبوعي للسيرفر')
    .addSubcommand((s) => s.setName('now').setDescription('نشر ملخص آخر 7 أيام الآن في هذه القناة'))
    .addSubcommand((s) => s.setName('setup').setDescription('إعداد النشر التلقائي الأسبوعي')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة النشر').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addIntegerOption((o) => o.setName('day').setDescription('يوم النشر').addChoices(
        { name: 'الأحد', value: 0 }, { name: 'الاثنين', value: 1 }, { name: 'الثلاثاء', value: 2 },
        { name: 'الأربعاء', value: 3 }, { name: 'الخميس', value: 4 }, { name: 'الجمعة', value: 5 }, { name: 'السبت', value: 6 }))
      .addIntegerOption((o) => o.setName('hour').setDescription('ساعة النشر (0-23)').setMinValue(0).setMaxValue(23))
      .addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل النشر التلقائي')))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin', cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    if (interaction.options.getSubcommand() === 'now') {
      await interaction.deferReply({ ephemeral: true });
      const ok = await weeklySummary.post(interaction.guild, interaction.channelId);
      return interaction.editReply(ok ? '✅' : '❌');
    }
    const channel = interaction.options.getChannel('channel');
    settings.set(g, 'weeklySummary.channelId', channel.id);
    settings.set(g, 'weeklySummary.day', interaction.options.getInteger('day') ?? 5);
    settings.set(g, 'weeklySummary.hour', interaction.options.getInteger('hour') ?? 18);
    settings.set(g, 'weeklySummary.enabled', interaction.options.getBoolean('enabled') ?? true);
    return reply.ok(interaction, 'summary.setupDone', { channel: `<#${channel.id}>` }, true);
  },
};
