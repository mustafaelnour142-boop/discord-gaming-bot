'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const fun = require('../../data/fun');
const fortniteApi = require('../../systems/fortniteApi');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { pick, shuffle } = require('../../utils/helpers');

/** Fun commands for every supported game (feature 30). */
module.exports = {
  data: new SlashCommandBuilder().setName('fun').setDescription('أوامر ترفيهية لكل الألعاب: فورت نايت، FC، GTA، سكيت، فري فاير والمزيد')
    .addSubcommand((s) => s.setName('joke').setDescription('نكتة عن اللعبة').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('challenge').setDescription('تحدٍ عشوائي للعب').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('drop').setDescription('وين ننزل؟ (فورت نايت / فري فاير)').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choicesWith('pois'))))
    .addSubcommand((s) => s.setName('skin').setDescription('سكن/عنصر عشوائي من فورت نايت مع صورة'))
    .addSubcommand((s) => s.setName('formation').setDescription('تشكيلة عشوائية (eFootball / EA FC)').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choicesWith('formations'))))
    .addSubcommand((s) => s.setName('team').setDescription('فريق عشوائي للعب به (eFootball / EA FC)').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choicesWith('teams'))))
    .addSubcommand((s) => s.setName('mission').setDescription('نشاط عشوائي تلعبه مع الكرو (GTA Online)'))
    .addSubcommand((s) => s.setName('trick').setDescription('تريك عشوائي جرّبه (skate.)'))
    .addSubcommand((s) => s.setName('teams').setDescription('قسّم لاعبي رومك الصوتي إلى فريقين').addIntegerOption((o) => o.setName('count').setDescription('عدد الفرق').setMinValue(2).setMaxValue(6)))
    .addSubcommand((s) => s.setName('coinflip').setDescription('ملك أو كتابة 🪙'))
    .addSubcommand((s) => s.setName('rate').setDescription('كم مستواك؟ 😄').addUserOption((o) => o.setName('user').setDescription('العضو'))),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const gameId = interaction.options.getString('game') || pick(games.list()).id;
    const game = games.get(gameId);
    /** Selected game if it has the data list, otherwise a random game that has it. */
    const forData = (key) => { const sel = games.get(interaction.options.getString('game')); return sel && Array.isArray(sel[key]) ? sel : pick(games.withData(key)); };
    switch (sub) {
      case 'joke': return reply.embed(interaction, embeds.base(g).setColor(game.color).setTitle(`${game.emoji} ${t(g, 'fun.joke')}`).setDescription(pick(fun.jokes[gameId] || fun.jokes.fortnite)));
      case 'challenge': return reply.embed(interaction, embeds.base(g).setColor(game.color).setTitle(`${game.emoji} ${t(g, 'fun.challenge')}`).setDescription(`**${pick(fun.challenges[gameId] || fun.challenges.fortnite)}**`));
      case 'drop': { const gm = forData('pois'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.drop')}`).setDescription(`📍 **${pick(gm.pois)}**`)); }
      case 'formation': { const gm = forData('formations'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.formation')}`).setDescription(`📋 **${pick(gm.formations)}**`)); }
      case 'team': { const gm = forData('teams'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.team')}`).setDescription(`⚽ **${pick(gm.teams)}**`)); }
      case 'mission': { const gm = games.get('gta'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.mission')}`).setDescription(`🎯 **${pick(gm.activities)}**`)); }
      case 'trick': { const gm = games.get('skate'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.trick')}`).setDescription(`🛹 **${pick(gm.tricks)}**`)); }
      case 'coinflip': return reply.info(interaction, 'fun.coin', { side: Math.random() < 0.5 ? t(g, 'fun.heads') : t(g, 'fun.tails') });
      case 'rate': { const u = interaction.options.getUser('user') || interaction.user; return reply.info(interaction, 'fun.rated', { user: `<@${u.id}>`, n: Math.floor(Math.random() * 101) }); }
      case 'skin': {
        await interaction.deferReply();
        const item = await fortniteApi.randomCosmetic().catch(() => null);
        if (!item) return reply.warn(interaction, 'fun.skinUnavailable');
        return interaction.editReply({ embeds: [embeds.base(g).setColor(games.get('fortnite').color).setTitle(`🪂 ${item.name}`).setDescription(`${item.description || ''}\n${item.rarity ? `✨ ${item.rarity}` : ''}`).setImage(item.image)] });
      }
      case 'teams': {
        const ch = interaction.member.voice.channel;
        if (!ch) return reply.fail(interaction, 'voice.noChannel');
        const n = interaction.options.getInteger('count') || 2;
        const players = shuffle([...ch.members.filter((m) => !m.user.bot).keys()]);
        const teams = Array.from({ length: n }, () => []);
        players.forEach((p, i) => teams[i % n].push(p));
        const e = embeds.base(g).setTitle(t(g, 'fun.teamsTitle'));
        teams.forEach((tm, i) => e.addFields({ name: `${t(g, 'fun.teamN', { n: i + 1 })}`, value: tm.map((x) => `<@${x}>`).join('\n') || '—', inline: true }));
        return reply.embed(interaction, e);
      }
    }
  },
};
