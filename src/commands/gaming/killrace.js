'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const kr = require('../../systems/killrace');
const repo = require('../../db/repositories');

/** Kill race between two teams: join with buttons, submit kills + screenshot, staff confirm, coins for the winners. */
module.exports = {
  data: new SlashCommandBuilder().setName('killrace').setDescription('سباق كيلز بين فريقين 🔫: سجّل كيلزك مع سكرين والإدارة تؤكد والفائز ياخذ كوينز')
    .addSubcommand((s) => s.setName('create').setDescription('ابدأ سباق جديد (للإدارة)')
      .addStringOption((o) => o.setName('team_a').setDescription('اسم الفريق الأول').setRequired(true).setMaxLength(40))
      .addStringOption((o) => o.setName('team_b').setDescription('اسم الفريق الثاني').setRequired(true).setMaxLength(40))
      .addIntegerOption((o) => o.setName('reward').setDescription('كوينز لكل لاعب في الفريق الفائز').setMinValue(0).setMaxValue(100000)))
    .addSubcommand((s) => s.setName('submit').setDescription('سجّل كيلز فريقك مع صورة إثبات')
      .addIntegerOption((o) => o.setName('race').setDescription('رقم السباق #').setRequired(true).setMinValue(1))
      .addIntegerOption((o) => o.setName('kills').setDescription('إجمالي كيلز فريقك').setRequired(true).setMinValue(0).setMaxValue(kr.MAX_KILLS))
      .addAttachmentOption((o) => o.setName('screenshot').setDescription('سكرين شوت النتيجة').setRequired(true)))
    .addSubcommand((s) => s.setName('confirm').setDescription('أكّد النتيجة وأعلن الفائز (للإدارة)')
      .addIntegerOption((o) => o.setName('race').setDescription('رقم السباق #').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('cancel').setDescription('ألغِ سباق (للإدارة)')
      .addIntegerOption((o) => o.setName('race').setDescription('رقم السباق #').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('list').setDescription('آخر السباقات')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand();
    if (sub === 'create') {
      if (!kr.isStaff(interaction.member)) throw new UserError('killrace.staffOnly');
      await interaction.deferReply({ flags: reply.Ephemeral });
      const res = await kr.create(interaction, { teamA: interaction.options.getString('team_a'), teamB: interaction.options.getString('team_b'), reward: interaction.options.getInteger('reward') });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'killrace.created', { id: res.race.id, channel: `<#${res.channel.id}>` }))] });
    }
    if (sub === 'submit') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const res = await kr.submit(interaction, { id: interaction.options.getInteger('race'), kills: interaction.options.getInteger('kills'), screenshot: interaction.options.getAttachment('screenshot') });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'killrace.submitDone', { id: res.race.id, kills: res.kills }))] });
    }
    if (sub === 'confirm') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const res = await kr.confirm(interaction.guild, interaction.options.getInteger('race'), interaction.member);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'killrace.confirmed', { id: res.race.id, n: res.paid.length }))] });
    }
    if (sub === 'cancel') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const race = await kr.cancel(interaction.guild, interaction.options.getInteger('race'), interaction.member);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'killrace.cancelled', { id: race.id }))] });
    }
    return reply.embed(interaction, kr.listEmbed(g, repo.fnpack.races.recent(g, 10)), true);
  },
};
