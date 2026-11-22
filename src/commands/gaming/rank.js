'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { members } = require('../../db/repositories');
const leveling = require('../../systems/leveling');
const config = require('../../config');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { num } = require('../../utils/helpers');

/** Level card (feature 16). */
module.exports = {
  data: new SlashCommandBuilder().setName('rank').setDescription('مستواك و XP وترتيبك').addUserOption((o) => o.setName('user').setDescription('العضو')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const user = interaction.options.getUser('user') || interaction.user;
    const row = members.get(g, user.id);
    const { level, current, needed } = leveling.levelFromXp(row.xp);
    const vip = row.vip_tier && require('../../systems/rates').vipTiers(interaction.guildId)[row.vip_tier];
    return reply.embed(interaction, embeds.base(g).setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
      .setTitle(t(g, 'levels.cardTitle', { level }))
      .setDescription(`\`${embeds.bar(current, needed, 20)}\` ${num(current)}/${num(needed)} XP`)
      .addFields(
        { name: t(g, 'levels.rank'), value: `#${members.rankOf(g, user.id)}`, inline: true },
        { name: t(g, 'levels.totalXp'), value: num(row.xp), inline: true },
        { name: t(g, 'levels.multiplier'), value: `x${leveling.multiplier(row)}`, inline: true },
        { name: 'VIP', value: vip ? `${vip.emoji} ${row.vip_tier}` : '—', inline: true },
      ));
  },
};
