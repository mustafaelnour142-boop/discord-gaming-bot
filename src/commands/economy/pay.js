'use strict';
const { SlashCommandBuilder } = require('discord.js');
const economy = require('../../systems/economy');
const config = require('../../config');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
module.exports = {
  data: new SlashCommandBuilder().setName('pay').setDescription('تحويل عملات لعضو')
    .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('المبلغ').setRequired(true).setMinValue(1).setMaxValue(1_000_000)),
  cooldown: 10,
  async execute(interaction) {
    const user = interaction.options.getUser('user');
    if (user.bot) throw new UserError('errors.noBots');
    const amount = interaction.options.getInteger('amount');
    economy.transfer(interaction.guildId, interaction.user.id, user.id, amount);
    return reply.ok(interaction, 'economy.paid', { amount, user: `<@${user.id}>`, currency: config.economy.currency });
  },
};
