'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { members } = require('../../db/repositories');
const config = require('../../config');
const reply = require('../../utils/reply');
const { num } = require('../../utils/helpers');
module.exports = {
  data: new SlashCommandBuilder().setName('balance').setDescription('رصيدك من العملات').addUserOption((o) => o.setName('user').setDescription('العضو')),
  cooldown: 3,
  async execute(interaction) {
    const user = interaction.options.getUser('user') || interaction.user;
    const row = members.get(interaction.guildId, user.id);
    return reply.info(interaction, 'economy.balance', { user: `<@${user.id}>`, coins: num(row.coins), currency: config.economy.currency, rank: members.rankOf(interaction.guildId, user.id, 'coins'), streak: row.daily_streak });
  },
};
