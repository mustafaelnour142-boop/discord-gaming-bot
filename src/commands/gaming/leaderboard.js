'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { members, clans } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { num } = require('../../utils/helpers');

const MEDALS = ['🥇', '🥈', '🥉'];

/** Leaderboards (feature 18). */
module.exports = {
  data: new SlashCommandBuilder().setName('leaderboard').setDescription('لوحة الصدارة لأفضل اللاعبين')
    .addStringOption((o) => o.setName('type').setDescription('النوع').addChoices(
      { name: 'المستوى (XP)', value: 'xp' }, { name: 'العملات', value: 'coins' }, { name: 'الانتصارات', value: 'wins' },
      { name: 'الرسائل', value: 'messages' }, { name: 'الوقت الصوتي', value: 'voice_minutes' }, { name: 'الكلانات', value: 'clans' }))
    .addIntegerOption((o) => o.setName('page').setDescription('الصفحة').setMinValue(1).setMaxValue(50)),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const type = interaction.options.getString('type') || 'xp';
    const page = (interaction.options.getInteger('page') || 1) - 1;
    let lines;
    if (type === 'clans') lines = clans.list(g).slice(page * 10, page * 10 + 10).map((c, i) => `${MEDALS[page * 10 + i] || `**${page * 10 + i + 1}.**`} [${c.tag}] ${c.name} — ${c.points} 🏅`);
    else {
      const rows = members.top(g, type, 10, page * 10);
      const val = (r) => (type === 'xp' ? `Lv ${r.level} • ${num(r.xp)} XP` : type === 'coins' ? `${num(r.coins)} 🪙` : type === 'wins' ? `${r.wins} 🏆 (${r.losses}L)` : type === 'messages' ? `${num(r.messages)} 💬` : `${num(r.voice_minutes)}m 🔊`);
      lines = rows.map((r, i) => `${MEDALS[page * 10 + i] || `**${page * 10 + i + 1}.**`} <@${r.user_id}> — ${val(r)}`);
    }
    return reply.embed(interaction, embeds.base(g).setTitle(t(g, 'leaderboard.title', { type: t(g, `leaderboard.types.${type}`) })).setDescription(lines.join('\n') || t(g, 'leaderboard.empty')).setFooter({ text: t(g, 'leaderboard.page', { n: page + 1 }) }));
  },
};
