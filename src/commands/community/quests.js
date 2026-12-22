'use strict';
const { SlashCommandBuilder } = require('discord.js');
const challenges = require('../../systems/challenges');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { t } = require('../../utils/i18n');

/** Daily/weekly quests with progress bars (built on the challenges engine). */
function questLines(guildId, userId, period) {
  return challenges.status(guildId, userId, period).map((c) => {
    const icon = c.status === 'claimed' ? '✅' : c.done ? '🎁' : '⏳';
    const bar = c.kind === 'manual' ? '' : `\n${embeds.bar(Math.min(c.progress, c.target), c.target, 14)} ${Math.min(c.progress, c.target)}/${c.target}`;
    return `${icon} **${c.title}** — 🪙 ${c.reward}${bar}`;
  }).join('\n\n');
}

module.exports = {
  data: new SlashCommandBuilder().setName('quests').setDescription('مهامك اليومية والأسبوعية ومكافآتها')
    .addSubcommand((s) => s.setName('view').setDescription('عرض المهام وتقدمك'))
    .addSubcommand((s) => s.setName('claim').setDescription('استلام مكافآت المهام المكتملة')),
  cooldown: 5,
  questLines,
  async execute(interaction) {
    const g = interaction.guildId;
    if (interaction.options.getSubcommand() === 'claim') {
      const { claimed, coins } = challenges.claimAll(g, interaction.user.id);
      if (!claimed.length) return reply.warn(interaction, 'quests.nothingToClaim', {}, true);
      return reply.ok(interaction, 'quests.claimed', { n: claimed.length, coins }, true);
    }
    const e = embeds.base(g).setTitle(t(g, 'quests.title'))
      .setDescription(t(g, 'quests.intro'))
      .addFields(
        { name: t(g, 'quests.daily'), value: questLines(g, interaction.user.id, 'daily').slice(0, 1024) },
        { name: t(g, 'quests.weekly'), value: questLines(g, interaction.user.id, 'weekly').slice(0, 1024) },
      )
      .setFooter({ text: t(g, 'quests.footer') });
    return reply.embed(interaction, e, true);
  },
};
