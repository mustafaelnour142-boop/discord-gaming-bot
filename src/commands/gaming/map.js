'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const maps = require('../../systems/creativeMaps');

const TYPE_CHOICES = maps.TYPES.map((x) => ({ name: x.name, value: x.value }));
/** Fortnite Creative map code library. */
module.exports = {
  data: new SlashCommandBuilder().setName('map').setDescription('مكتبة أكواد خرائط فورت نايت كرييتف 🗺️')
    .addSubcommand((s) => s.setName('add').setDescription('أضف كود خريطة')
      .addStringOption((o) => o.setName('code').setDescription('الكود مثل 1234-5678-9012').setRequired(true).setMaxLength(20))
      .addStringOption((o) => o.setName('name').setDescription('اسم الخريطة').setRequired(true).setMaxLength(60))
      .addStringOption((o) => o.setName('type').setDescription('النوع').setRequired(true).addChoices(...TYPE_CHOICES))
      .addStringOption((o) => o.setName('description').setDescription('وصف قصير (اختياري)').setMaxLength(200)))
    .addSubcommand((s) => s.setName('search').setDescription('دوّر على خريطة بالاسم أو الكود')
      .addStringOption((o) => o.setName('query').setDescription('كلمة من الاسم أو الوصف أو الكود'))
      .addStringOption((o) => o.setName('type').setDescription('النوع').addChoices(...TYPE_CHOICES)))
    .addSubcommand((s) => s.setName('list').setDescription('آخر الخرائط المضافة')
      .addStringOption((o) => o.setName('type').setDescription('النوع').addChoices(...TYPE_CHOICES))
      .addIntegerOption((o) => o.setName('page').setDescription('رقم الصفحة').setMinValue(1)))
    .addSubcommand((s) => s.setName('remove').setDescription('احذف خريطة (اللي أضافها أو الإدارة)')
      .addStringOption((o) => o.setName('code').setDescription('كود الخريطة').setRequired(true).setMaxLength(20))),
  cooldown: 3,
  async execute(interaction) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand(); const o = interaction.options;
    if (sub === 'add') {
      const m = maps.add(g, interaction.user.id, { code: o.getString('code'), name: o.getString('name'), type: o.getString('type'), description: o.getString('description') });
      return reply.embed(interaction, embeds.success(g, t(g, 'map.added', { name: m.name, code: m.code, type: maps.typeLabel(m.type) })), false, { allowedMentions: { parse: [] } });
    }
    if (sub === 'remove') {
      const row = maps.remove(g, interaction.member, o.getString('code'));
      return reply.ok(interaction, 'map.removed', { name: row.name, code: row.code }, true);
    }
    if (sub === 'search') return reply.embed(interaction, maps.search(g, o.getString('query'), { type: o.getString('type') }), false, { allowedMentions: { parse: [] } });
    return reply.embed(interaction, maps.list(g, { type: o.getString('type'), page: o.getInteger('page') || 1 }), false, { allowedMentions: { parse: [] } });
  },
};
