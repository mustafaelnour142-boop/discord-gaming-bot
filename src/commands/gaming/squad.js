'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const { lfg, members, stats } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');

const hourOpt = (o, name, desc) => o.setName(name).setDescription(desc).setMinValue(0).setMaxValue(23);

/** Squad / match finder by game, time and rank (feature 25). */
module.exports = {
  data: new SlashCommandBuilder().setName('squad').setDescription('البحث عن سكواد أو خصم حسب اللعبة والوقت والرتبة')
    .addSubcommand((s) => s.setName('find').setDescription('ابحث عن لاعبين متاحين وطلبات LFG مطابقة')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addStringOption((o) => o.setName('mode').setDescription('الطور').setAutocomplete(true))
      .addStringOption((o) => o.setName('rank').setDescription('الرانك').setAutocomplete(true))
      .addIntegerOption((o) => hourOpt(o, 'hour', 'الساعة التي تريد اللعب فيها (0-23)')))
    .addSubcommand((s) => s.setName('available').setDescription('سجّل أوقات توفرك ليجدك الآخرون')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addIntegerOption((o) => hourOpt(o, 'from', 'من الساعة').setRequired(true))
      .addIntegerOption((o) => hourOpt(o, 'to', 'إلى الساعة').setRequired(true))
      .addStringOption((o) => o.setName('mode').setDescription('الطور المفضل').setAutocomplete(true))
      .addStringOption((o) => o.setName('rank').setDescription('رانكك').setAutocomplete(true))
      .addStringOption((o) => o.setName('note').setDescription('ملاحظة').setMaxLength(200)))
    .addSubcommand((s) => s.setName('unavailable').setDescription('إزالة توفرك').addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const game = interaction.options.getString('game');
    if (sub === 'available') {
      members.setAvailability(g, interaction.user.id, { game, mode: interaction.options.getString('mode'), rank: interaction.options.getString('rank'),
        fromHour: interaction.options.getInteger('from'), toHour: interaction.options.getInteger('to'), note: interaction.options.getString('note') });
      return reply.ok(interaction, 'squad.saved', { game: games.displayName(game) }, true);
    }
    if (sub === 'unavailable') { members.removeAvailability(g, interaction.user.id, game); return reply.ok(interaction, 'squad.removed', {}, true); }
    const mode = interaction.options.getString('mode'); const rank = interaction.options.getString('rank'); const hour = interaction.options.getInteger('hour');
    stats.gameActivity(g, game, 'search');
    const posts = lfg.open(g, game).filter((p) => (!mode || p.mode === mode) && (!rank || !p.rank || p.rank === rank) && p.members.length < p.slots);
    const players = members.findAvailable(g, { game, mode, rank, hour }).filter((a) => a.user_id !== interaction.user.id);
    const e = embeds.base(g).setColor(games.get(game).color).setTitle(t(g, 'squad.resultsTitle', { game: games.displayName(game) }))
      .addFields(
        { name: t(g, 'squad.openLfg', { n: posts.length }), value: posts.slice(0, 8).map((p) => `**#${p.id}** ${p.mode} • ${p.rank || '—'} • ${p.members.length}/${p.slots}${p.start_at ? ` • ${ts(p.start_at, 'R')}` : ''} [↗](https://discord.com/channels/${g}/${p.channel_id}/${p.message_id})`).join('\n') || '—' },
        { name: t(g, 'squad.availablePlayers', { n: players.length }), value: players.slice(0, 12).map((a) => `<@${a.user_id}> • ${a.mode || '—'} • ${a.rank || '—'} • 🕒 ${a.from_hour}:00-${a.to_hour}:00${a.note ? ` • ${a.note}` : ''}`).join('\n') || '—' },
      ).setFooter({ text: t(g, 'squad.tip') });
    return reply.embed(interaction, e, true);
  },
  autocomplete: require('./lfg').autocomplete,
};
