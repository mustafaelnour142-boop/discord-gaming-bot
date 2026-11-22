'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const news = require('../../systems/news');
const fortniteApi = require('../../systems/fortniteApi');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** Latest news / updates (features 22, 23). Auto-posting runs in the scheduler. */
module.exports = {
  data: new SlashCommandBuilder().setName('news').setDescription('آخر أخبار وتحديثات الألعاب')
    .addSubcommand((s) => s.setName('latest').setDescription('آخر الأخبار').addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('version').setDescription('إصدار فورت نايت الحالي'))
    .addSubcommand((s) => s.setName('check').setDescription('فحص المصادر ونشر الجديد الآن (للإدارة)')),
  cooldown: 15, subPermissions: { check: 'admin' },
  async execute(interaction, client) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply();
    if (sub === 'check') { await news.poll(client); return reply.ok(interaction, 'news.checked'); }
    if (sub === 'version') {
      const b = await fortniteApi.build().catch(() => null);
      if (!b) throw new UserError('news.unavailable');
      return reply.info(interaction, 'news.currentVersion', { version: fortniteApi.parseVersion(b), build: b });
    }
    const game = interaction.options.getString('game');
    const items = await news.fetchItems(game, require('../../db/repositories/settings').get(g).language);
    if (!items.length) throw new UserError('news.unavailable');
    return interaction.editReply({ embeds: items.slice(0, 3).map((it) => news.itemEmbed(g, game, it)), content: t(g, 'news.latestHeader', { game: games.displayName(game) }) });
  },
};
