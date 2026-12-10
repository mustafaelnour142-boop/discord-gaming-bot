'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');

/** Features available for a game, derived from the registry. */
function features(guildId, game) {
  const f = [t(guildId, 'games.feat.roles'), t(guildId, 'games.feat.lfg'), t(guildId, 'games.feat.link'), t(guildId, 'games.feat.matches'), t(guildId, 'games.feat.fun')];
  if (game.news && game.news.type !== 'none') f.push(t(guildId, 'games.feat.news'));
  if (game.stats?.provider === 'fortnite-api') f.push(t(guildId, 'games.feat.stats'));
  return f;
}

/** Supported games: list + info card for each game. */
module.exports = {
  data: new SlashCommandBuilder().setName('games').setDescription('الألعاب المدعومة في البوت ومعلومات كل لعبة')
    .addSubcommand((s) => s.setName('list').setDescription('قائمة كل الألعاب المدعومة'))
    .addSubcommand((s) => s.setName('info').setDescription('معلومات عن لعبة وميزاتها في البوت')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))),
  cooldown: 3,
  async execute(interaction) {
    const g = interaction.guildId;
    const lang = settings.get(g).language;
    const name = (game) => game.name[lang] || game.name.en;
    if (interaction.options.getSubcommand() === 'list') {
      const e = embeds.base(g).setTitle(t(g, 'games.listTitle', { count: games.list().length })).setDescription(t(g, 'games.listDesc'));
      for (const game of games.list()) e.addFields({ name: `${game.emoji} ${name(game)}`, value: `${game.info?.about?.[lang] || game.info?.about?.ar || ''}\n🎮 ${game.modes.slice(0, 4).join(' • ')}`.slice(0, 1024), inline: false });
      return reply.embed(interaction, e);
    }
    const game = games.get(interaction.options.getString('game'));
    const e = embeds.base(g).setColor(game.color).setTitle(`${game.emoji} ${name(game)}`)
      .setDescription(game.info?.about?.[lang] || game.info?.about?.ar || null)
      .addFields(
        { name: t(g, 'games.publisher'), value: game.info?.publisher || '—', inline: true },
        { name: t(g, 'games.platforms'), value: game.info?.platforms || '—', inline: true },
        { name: t(g, 'games.account'), value: game.accountLabel[lang] || game.accountLabel.en, inline: true },
        { name: t(g, 'games.modes'), value: game.modes.join(' • ').slice(0, 1024) },
        { name: t(g, 'games.ranks'), value: game.ranks.join(' • ').slice(0, 1024) },
        { name: t(g, 'games.features'), value: features(g, game).join('\n').slice(0, 1024) },
      );
    if (game.info?.website) e.setURL(game.info.website);
    return reply.embed(interaction, e);
  },
};
