'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const kalja = require('../../systems/kalja');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** دفتر كلجات: record funny slips, see the top "kalja kings", list and manage entries. */
module.exports = {
  data: new SlashCommandBuilder().setName('kalja').setDescription('دفتر الكلجات: سجّل كلجة، شوف ملك الكلجات، واعرض آخر الكلجات')
    .addSubcommand((s) => s.setName('add').setDescription('سجّل كلجة على عضو')
      .addUserOption((o) => o.setName('user').setDescription('صاحب الكلجة').setRequired(true))
      .addStringOption((o) => o.setName('quote').setDescription('الكلجة: وش قال بالضبط؟').setRequired(true).setMinLength(1).setMaxLength(kalja.QUOTE_MAX))
      .addStringOption((o) => o.setName('meant').setDescription('وش كان يقصد؟ (اختياري)').setMaxLength(kalja.MEANT_MAX)))
    .addSubcommand((s) => s.setName('top').setDescription('أكثر 10 أعضاء عندهم كلجات — 👑 ملك الكلجات'))
    .addSubcommand((s) => s.setName('list').setDescription('آخر 10 كلجات في السيرفر أو لعضو معيّن')
      .addUserOption((o) => o.setName('user').setDescription('اعرض كلجات هذا العضو فقط')))
    .addSubcommand((s) => s.setName('delete').setDescription('احذف كلجة (اللي سجّلها أو الإدارة)')
      .addIntegerOption((o) => o.setName('id').setDescription('رقم الكلجة #').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('setup').setDescription('حدّد قناة دفتر الكلجات (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('القناة اللي تنزل فيها الكلجات').setRequired(true).addChannelTypes(ChannelType.GuildText))),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'add') {
      await interaction.deferReply();
      const res = await kalja.add(interaction, { user: interaction.options.getUser('user'), quote: interaction.options.getString('quote'), meant: interaction.options.getString('meant') });
      const user = `<@${res.entry.user_id}>`;
      let text;
      if (res.message && res.postedInLog) text = t(g, 'kalja.addedLinked', { id: res.entry.id, user, link: res.message.url, channel: `<#${res.channel.id}>` });
      else if (res.message) text = t(g, 'kalja.added', { id: res.entry.id, user, channel: `<#${res.channel.id}>` });
      else text = t(g, 'kalja.addedNotPosted', { id: res.entry.id, user });
      return interaction.editReply({ embeds: [embeds.success(g, text)] });
    }
    if (sub === 'top') return reply.embed(interaction, kalja.topEmbed(g));
    if (sub === 'list') return reply.embed(interaction, kalja.listEmbed(g, interaction.options.getUser('user')));
    if (sub === 'delete') {
      const id = interaction.options.getInteger('id');
      await interaction.deferReply({ flags: reply.Ephemeral });
      const res = await kalja.remove(interaction, id);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, res.messageDeleted ? 'kalja.deletedWithMessage' : 'kalja.deleted', { id }))] });
    }
    if (!kalja.isAdmin(interaction.member)) throw new UserError('kalja.adminOnly');
    const channel = interaction.options.getChannel('channel');
    await kalja.setup(interaction.guild, channel);
    return reply.ok(interaction, 'kalja.setupDone', { channel: `<#${channel.id}>` }, true);
  },
};
