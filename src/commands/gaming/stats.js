'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const fortniteApi = require('../../systems/fortniteApi');
const { members, matches, stats, clans, tournaments } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { daysAgoKey } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
const { num } = require('../../utils/helpers');

/** Player stats (feature 24) + server-wide stats (feature 45). */
module.exports = {
  data: new SlashCommandBuilder().setName('stats').setDescription('الإحصائيات: لاعب، السيرفر، أو فورت نايت (API)')
    .addSubcommand((s) => s.setName('fortnite').setDescription('إحصائيات فورت نايت (Fortnite API)')
      .addStringOption((o) => o.setName('name').setDescription('اسم Epic (فارغ = حسابك المربوط)'))
      .addUserOption((o) => o.setName('user').setDescription('أو عضو ربط حسابه'))
      .addStringOption((o) => o.setName('platform').setDescription('نوع الحساب').addChoices({ name: 'Epic', value: 'epic' }, { name: 'PlayStation', value: 'psn' }, { name: 'Xbox', value: 'xbl' }))
      .addStringOption((o) => o.setName('window').setDescription('الفترة').addChoices({ name: 'كل الوقت', value: 'lifetime' }, { name: 'الموسم الحالي', value: 'season' })))
    .addSubcommand((s) => s.setName('player').setDescription('إحصائيات لاعب داخل السيرفر (مباريات/لفل)').addUserOption((o) => o.setName('user').setDescription('اللاعب')).addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('server').setDescription('إحصائيات السيرفر العامة').addIntegerOption((o) => o.setName('days').setDescription('آخر كم يوم (افتراضي 7)').setMinValue(1).setMaxValue(90))),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'fortnite') {
      const user = interaction.options.getUser('user') || interaction.user;
      const name = interaction.options.getString('name') || members.getLink(g, user.id, 'fortnite')?.account;
      if (!name) throw new UserError('stats.noLinked');
      await interaction.deferReply();
      let data;
      try { data = await fortniteApi.stats(name, { accountType: interaction.options.getString('platform') || 'epic', timeWindow: interaction.options.getString('window') || 'lifetime' }); }
      catch (e) { throw new UserError(e.code === 'NO_KEY' ? 'stats.noApiKey' : e.code === 'NOT_FOUND' ? 'stats.notFound' : e.code === 'PRIVATE' ? 'stats.private' : 'stats.apiError'); }
      const o = data.stats?.all?.overall || {};
      const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(`🪂 ${data.account?.name || name}`)
        .addFields(
          { name: '🏆 Wins', value: num(o.wins), inline: true }, { name: '🎯 Kills', value: num(o.kills), inline: true }, { name: '📊 K/D', value: String(o.kd ?? '—'), inline: true },
          { name: '🎮 Matches', value: num(o.matches), inline: true }, { name: '📈 Win %', value: `${o.winRate ?? '—'}%`, inline: true }, { name: '⏱️ Minutes', value: num(o.minutesPlayed), inline: true },
          { name: '🔝 Top 10', value: num(o.top10), inline: true }, { name: '🔝 Top 25', value: num(o.top25), inline: true }, { name: '🎫 Battle Pass', value: data.battlePass ? `Lv ${data.battlePass.level} (${data.battlePass.progress}%)` : '—', inline: true },
        ).setFooter({ text: 'fortnite-api.com' });
      if (data.image) e.setImage(data.image);
      return interaction.editReply({ embeds: [e] });
    }
    if (sub === 'player') {
      const user = interaction.options.getUser('user') || interaction.user;
      const game = interaction.options.getString('game');
      const row = members.get(g, user.id);
      const st = matches.userStats(g, user.id, game);
      const clan = clans.memberClan(g, user.id);
      const links = members.getLinks(g, user.id);
      const winRate = st.played ? Math.round(((st.wins || 0) / st.played) * 100) : 0;
      return reply.embed(interaction, embeds.base(g).setTitle(t(g, 'stats.playerTitle', { user: user.username })).setThumbnail(user.displayAvatarURL())
        .addFields(
          { name: t(g, 'stats.level'), value: `${row.level} (${num(row.xp)} XP)`, inline: true }, { name: t(g, 'stats.coins'), value: num(row.coins), inline: true },
          { name: t(g, 'stats.matches'), value: `${st.played || 0} • ${winRate}% 🏆`, inline: true },
          { name: t(g, 'stats.record'), value: `${st.wins || 0}W / ${st.losses || 0}L / ${st.draws || 0}D`, inline: true },
          { name: t(g, 'stats.goals'), value: `${st.goals_for || 0} : ${st.goals_against || 0}`, inline: true },
          { name: t(g, 'stats.clan'), value: clan ? `[${clan.tag}] ${clan.name}` : '—', inline: true },
          { name: t(g, 'stats.activity'), value: `💬 ${num(row.messages)} • 🔊 ${num(row.voice_minutes)}m`, inline: true },
          { name: t(g, 'stats.links'), value: links.map((l) => `${games.get(l.game)?.emoji || ''} ${l.account || '—'} ${l.rank ? `(${l.rank})` : ''}`).join('\n') || '—', inline: true },
        ));
    }
    // server stats (feature 45)
    const days = interaction.options.getInteger('days') || 7;
    const since = daysAgoKey(days);
    const act = stats.activePlayers(g, since);
    const ranking = stats.gamesRanking(g, since);
    const topCmds = stats.topCommands(g, 5);
    const topActive = stats.topActive(g, since, 5);
    const guild = interaction.guild;
    const s = require('../../db/repositories/settings').get(g);
    const online = guild.members.cache.filter((m) => m.presence && m.presence.status !== 'offline').size;
    const inVoice = guild.voiceStates.cache.filter((v) => v.channelId).size;
    const gameRoleCounts = games.list().map((x) => { const r = s.gameRoles?.[x.id] && guild.roles.cache.get(s.gameRoles[x.id]); return `${x.emoji} ${x.name.ar}: ${r ? r.members.size : 0}`; });
    const e = embeds.base(g).setTitle(t(g, 'stats.serverTitle', { days })).setThumbnail(guild.iconURL())
      .addFields(
        { name: t(g, 'stats.members'), value: `${guild.memberCount}${online ? ` • 🟢 ${online}` : ''} • 🔊 ${inVoice}`, inline: true },
        { name: t(g, 'stats.activePlayers'), value: String(act?.c || 0), inline: true },
        { name: t(g, 'stats.messagesVoice'), value: `💬 ${num(act?.msgs)} • 🔊 ${num(act?.vm)}m`, inline: true },
        { name: t(g, 'stats.mostRequested'), value: ranking.map((r, i) => `${i + 1}. ${games.displayName(r.game)} — ${r.total}`).join('\n') || '—', inline: true },
        { name: t(g, 'stats.gamePlayers'), value: gameRoleCounts.join('\n'), inline: true },
        { name: t(g, 'stats.topActive'), value: topActive.map((r, i) => `${i + 1}. <@${r.user_id}> (${r.msgs}💬/${r.vm}🔊)`).join('\n') || '—' },
        { name: t(g, 'stats.topCommands'), value: topCmds.map((c) => `/${c.command} (${c.uses})`).join(' • ') || '—' },
        { name: t(g, 'stats.competitive'), value: `🏆 ${tournaments.list(g).length} • 🛡️ ${clans.list(g).length}`, inline: true },
      );
    return reply.embed(interaction, e);
  },
};
