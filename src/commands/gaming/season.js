'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const season = require('../../systems/fnseason');

/** Fortnite season countdown (staff set the end date; reminder 7 days before). */
module.exports = {
  data: new SlashCommandBuilder().setName('season').setDescription('عدّاد نهاية سيزون فورت نايت ⏳')
    .addSubcommand((s) => s.setName('show').setDescription('كم باقي على نهاية السيزون؟'))
    .addSubcommand((s) => s.setName('set').setDescription('حدّد تاريخ نهاية السيزون (للإدارة)')
      .addStringOption((o) => o.setName('date').setDescription('التاريخ بصيغة YYYY-MM-DD مثل 2027-03-07').setRequired(true).setMaxLength(10))
      .addStringOption((o) => o.setName('time').setDescription('الوقت UTC بصيغة HH:MM (الافتراضي 04:00)').setMaxLength(5))
      .addStringOption((o) => o.setName('name').setDescription('اسم السيزون مثل Chapter 7 Season 2').setMaxLength(60)))
    .addSubcommand((s) => s.setName('clear').setDescription('امسح تاريخ السيزون (للإدارة)')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand();
    if (sub !== 'show' && !season.isStaff(interaction.member)) throw new UserError('season.staffOnly');
    if (sub === 'set') {
      const s = season.set(g, { date: interaction.options.getString('date'), time: interaction.options.getString('time') || undefined, name: interaction.options.getString('name') });
      return reply.ok(interaction, 'season.setDone', { when: `<t:${Math.floor(s.endsAt / 1000)}:F>`, rel: `<t:${Math.floor(s.endsAt / 1000)}:R>` }, true);
    }
    if (sub === 'clear') { season.clear(g); return reply.ok(interaction, 'season.cleared', {}, true); }
    await interaction.deferReply();
    return interaction.editReply({ embeds: [await season.embed(g)] });
  },
};
