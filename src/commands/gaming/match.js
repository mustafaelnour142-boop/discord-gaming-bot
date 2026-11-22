'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const { matches, members, stats } = require('../../db/repositories');
const matchSys = require('../../systems/matches');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

const fmtPlayer = (id) => (id?.startsWith('clan:') ? `🛡️ Clan#${id.slice(5)}` : `<@${id}>`);

/** Match recording & history (feature 36). */
module.exports = {
  data: new SlashCommandBuilder().setName('match').setDescription('تسجيل المباريات وسجل النتائج')
    .addSubcommand((s) => s.setName('record').setDescription('سجّل نتيجة مباراة ضد لاعب (يؤكدها الخصم)')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addUserOption((o) => o.setName('opponent').setDescription('الخصم').setRequired(true))
      .addIntegerOption((o) => o.setName('my_score').setDescription('نتيجتك (أهداف/نقاط/قتلات)').setRequired(true).setMinValue(0).setMaxValue(999))
      .addIntegerOption((o) => o.setName('opponent_score').setDescription('نتيجة الخصم').setRequired(true).setMinValue(0).setMaxValue(999)))
    .addSubcommand((s) => s.setName('history').setDescription('سجل المباريات').addUserOption((o) => o.setName('user').setDescription('اللاعب')).addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('h2h').setDescription('المواجهات المباشرة بين لاعبين').addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true)).addUserOption((o) => o.setName('user2').setDescription('اللاعب الثاني (فارغ = أنت)'))),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'record') {
      const opp = interaction.options.getUser('opponent');
      if (opp.bot || opp.id === interaction.user.id) throw new UserError('matches.invalidOpponent');
      const s1 = interaction.options.getInteger('my_score'); const s2 = interaction.options.getInteger('opponent_score');
      const game = interaction.options.getString('game');
      const winner = s1 === s2 ? null : s1 > s2 ? interaction.user.id : opp.id;
      const id = matches.create({ guildId: g, game, type: 'casual', p1: interaction.user.id, p2: opp.id, score1: s1, score2: s2, winner, status: 'pending', createdBy: interaction.user.id });
      stats.gameActivity(g, game, 'match');
      return interaction.reply({ content: `<@${opp.id}>`, embeds: [embeds.base(g).setTitle(t(g, 'matches.confirmTitle', { id })).setDescription(t(g, 'matches.confirmDesc', { p1: `<@${interaction.user.id}>`, p2: `<@${opp.id}>`, s1, s2, game: games.displayName(game) }))], components: [matchSys.confirmRow(g, id)] });
    }
    if (sub === 'h2h') {
      const a = interaction.options.getUser('user'); const b = interaction.options.getUser('user2') || interaction.user;
      const list = matches.h2h(g, a.id, b.id);
      const wa = list.filter((m) => m.winner === a.id).length; const wb = list.filter((m) => m.winner === b.id).length;
      return reply.embed(interaction, embeds.info(g, `<@${a.id}> **${wa}** — **${list.length - wa - wb}** — **${wb}** <@${b.id}>\n\n` + list.map((m) => `${games.get(m.game)?.emoji || ''} ${fmtPlayer(m.p1)} **${m.score1}-${m.score2}** ${fmtPlayer(m.p2)} ${ts(m.created_at, 'R')}`).join('\n')).setTitle(t(g, 'matches.h2hTitle')));
    }
    const user = interaction.options.getUser('user') || interaction.user;
    const game = interaction.options.getString('game');
    const list = matches.history(g, user.id, game, 15);
    const st = matches.userStats(g, user.id, game);
    const row = members.get(g, user.id);
    const e = embeds.base(g).setTitle(t(g, 'matches.historyTitle', { user: user.username }))
      .setDescription(list.map((m) => `${games.get(m.game)?.emoji || ''} ${m.winner === user.id ? '🟢' : m.winner ? '🔴' : '⚪'} ${fmtPlayer(m.p1)} **${m.score1}-${m.score2}** ${fmtPlayer(m.p2)} • ${t(g, `matches.types.${m.type}`)} • ${ts(m.created_at, 'R')}`).join('\n') || t(g, 'matches.none'))
      .addFields({ name: t(g, 'matches.summary'), value: t(g, 'matches.summaryValue', { played: st.played || 0, w: st.wins || 0, l: st.losses || 0, d: st.draws || 0, gf: st.goals_for || 0, ga: st.goals_against || 0, total: `${row.wins}W/${row.losses}L` }) });
    return reply.embed(interaction, e);
  },
};
