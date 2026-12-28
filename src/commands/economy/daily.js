'use strict';
const { SlashCommandBuilder } = require('discord.js');
const economy = require('../../systems/economy');
const config = require('../../config');
const reply = require('../../utils/reply');
const { num } = require('../../utils/helpers');
/** Daily reward (feature 27) + weekly bonus. */
module.exports = {
  data: new SlashCommandBuilder().setName('daily').setDescription('مكافأتك اليومية (والأسبوعية)')
    .addStringOption((o) => o.setName('type').setDescription('النوع').addChoices({ name: 'يومية', value: 'daily' }, { name: 'أسبوعية', value: 'weekly' }, { name: 'شهرية', value: 'monthly' })),
  cooldown: 3,
  async execute(interaction) {
    const g = interaction.guildId;
    if (interaction.options.getString('type') === 'monthly') {
      const r = economy.claimMonthly(g, interaction.user.id);
      return reply.ok(interaction, 'economy.monthlyClaimed', { amount: num(r.amount), balance: num(r.balance), currency: config.economy.currency });
    }
    if (interaction.options.getString('type') === 'weekly') {
      const r = economy.claimWeekly(g, interaction.user.id);
      return reply.ok(interaction, 'economy.weeklyClaimed', { amount: num(r.amount), balance: num(r.balance), currency: config.economy.currency });
    }
    const r = economy.claimDaily(g, interaction.user.id);
    return reply.ok(interaction, 'economy.dailyClaimed', { amount: num(r.amount), streak: r.streak, vip: r.vipBonus, balance: num(r.balance), currency: config.economy.currency });
  },
};
