'use strict';
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const games = require('../../config/games');
const fun = require('../../data/fun');
const fortniteApi = require('../../systems/fortniteApi');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { pick, shuffle, cid } = require('../../utils/helpers');
const minigames = require('../../systems/minigames');

/** Fun commands for every supported game (feature 30). */
module.exports = {
  data: new SlashCommandBuilder().setName('fun').setDescription('أوامر ترفيهية لكل الألعاب: فورت نايت، GTA، فري فاير والمزيد')
    .addSubcommand((s) => s.setName('joke').setDescription('نكتة عن اللعبة').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('challenge').setDescription('تحدٍ عشوائي للعب').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('drop').setDescription('وين ننزل؟ (فورت نايت / فري فاير)').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choicesWith('pois'))))
    .addSubcommand((s) => s.setName('skin').setDescription('سكن/عنصر عشوائي من فورت نايت مع صورة'))
    .addSubcommand((s) => s.setName('mission').setDescription('نشاط عشوائي تلعبه مع الكرو (GTA Online)'))
    .addSubcommand((s) => s.setName('teams').setDescription('قسّم لاعبي رومك الصوتي إلى فريقين').addIntegerOption((o) => o.setName('count').setDescription('عدد الفرق').setMinValue(2).setMaxValue(6)))
    .addSubcommand((s) => s.setName('coinflip').setDescription('ملك أو كتابة 🪙'))
    .addSubcommand((s) => s.setName('guess').setDescription('لعبة تخمين الرقم (1-100) بمكافأة نقاط')
      .addIntegerOption((o) => o.setName('number').setDescription('تخمينك (اتركه فارغاً لبدء لعبة جديدة)').setMinValue(1).setMaxValue(100)))
    .addSubcommand((s) => s.setName('quiz').setDescription('سؤال سريع بمكافأة 50 نقطة'))
    .addSubcommand((s) => s.setName('wheel').setDescription('عجلة الحظ: 20 نقطة للفة واحدة'))
    .addSubcommand((s) => s.setName('rate').setDescription('كم مستواك؟ 😄').addUserOption((o) => o.setName('user').setDescription('العضو'))),
  cooldown: 5, customIdPrefix: 'mg',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const gameId = interaction.options.getString('game') || pick(games.list()).id;
    const game = games.get(gameId);
    /** Selected game if it has the data list, otherwise a random game that has it. */
    const forData = (key) => { const sel = games.get(interaction.options.getString('game')); return sel && Array.isArray(sel[key]) ? sel : pick(games.withData(key)); };
    switch (sub) {
      case 'guess': {
        const n = interaction.options.getInteger('number');
        if (n === null) { minigames.startGuess(g, interaction.user.id); return reply.info(interaction, 'minigames.guessStart', {}, true); }
        const r = minigames.guess(g, interaction.user.id, n);
        if (r.state === 'none') return reply.warn(interaction, 'minigames.noGame', {}, true);
        if (r.state === 'win') return reply.ok(interaction, 'minigames.guessWin', { answer: r.answer, tries: r.tries, reward: r.reward });
        if (r.state === 'lose') return reply.warn(interaction, 'minigames.guessLose', { answer: r.answer }, true);
        return reply.info(interaction, r.state === 'higher' ? 'minigames.guessHigher' : 'minigames.guessLower', { left: r.left }, true);
      }
      case 'quiz': {
        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        const session = await minigames.startQuizAI(g, interaction.user.id);
        const row = new ActionRowBuilder().addComponents(session.item.options.map((opt, i) =>
          new ButtonBuilder().setCustomId(cid('mg', 'quiz', interaction.user.id, i)).setLabel(opt.slice(0, 80)).setStyle(ButtonStyle.Primary)));
        return reply.embed(interaction, embeds.base(g).setTitle(t(g, 'minigames.quizTitle')).setDescription(`**${session.item.q}**`), true, { components: [row] });
      }
      case 'wheel': {
        const r = minigames.playWheel(g, interaction.user.id);
        if (!r.ok) return reply.warn(interaction, r.reason === 'coins' ? 'minigames.wheelNoCoins' : 'minigames.wheelCooldown', { cost: minigames.WHEEL_COST }, true);
        return reply.embed(interaction, embeds.base(g).setTitle(t(g, 'minigames.wheelTitle'))
          .setDescription(t(g, 'minigames.wheelResult', { segment: r.segment.label, coins: r.segment.coins, balance: r.balance })));
      }
      case 'joke': return reply.embed(interaction, embeds.base(g).setColor(game.color).setTitle(`${game.emoji} ${t(g, 'fun.joke')}`).setDescription(pick(fun.jokes[gameId] || fun.jokes.fortnite)));
      case 'challenge': return reply.embed(interaction, embeds.base(g).setColor(game.color).setTitle(`${game.emoji} ${t(g, 'fun.challenge')}`).setDescription(`**${pick(fun.challenges[gameId] || fun.challenges.fortnite)}**`));
      case 'drop': { const gm = forData('pois'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.drop')}`).setDescription(`📍 **${pick(gm.pois)}**`)); }
      case 'mission': { const gm = games.get('gta'); return reply.embed(interaction, embeds.base(g).setColor(gm.color).setTitle(`${gm.emoji} ${t(g, 'fun.mission')}`).setDescription(`🎯 **${pick(gm.activities)}**`)); }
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
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    if (action !== 'quiz') return undefined;
    if (args[0] !== interaction.user.id) return interaction.reply({ embeds: [embeds.warning(g, t(g, 'minigames.notYourGame'))], flags: MessageFlags.Ephemeral });
    const r = minigames.answerQuiz(g, interaction.user.id, Number(args[1]));
    const text = r.state === 'none' ? t(g, 'minigames.noGame')
      : r.state === 'win' ? t(g, 'minigames.quizWin', { reward: r.reward })
        : t(g, 'minigames.quizLose', { correct: r.correct });
    return interaction.update({ embeds: [embeds.base(g, r.state === 'win' ? 'success' : 'warning').setDescription(text)], components: [] });
  },
};
