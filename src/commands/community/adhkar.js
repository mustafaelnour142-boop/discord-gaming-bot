'use strict';
const { SlashCommandBuilder } = require('discord.js');
const community = require('../../systems/communityPlus');
const settings = require('../../db/repositories/settings');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');

/** Dhikr/verse of the day (ZMN). Same pick the daily auto-post uses. */
module.exports = {
  data: new SlashCommandBuilder().setName('adhkar').setDescription('ذكر أو آية اليوم'),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    if (settings.get(g).adhkar?.enabled === false) {
      return reply.embed(interaction, embeds.warning(g, 'الأذكار معطّلة في هذا السيرفر.'), true);
    }
    return reply.embed(interaction, community.adhkarEmbed(g));
  },
};
