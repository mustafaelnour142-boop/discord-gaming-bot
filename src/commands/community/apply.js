'use strict';
const { SlashCommandBuilder } = require('discord.js');
const staff = require('../../systems/staff');
const reply = require('../../utils/reply');

/** Apply to join the staff (ZMN): opens a modal with the configured questions; submit is handled in systems/staff.js (app:modal). */
module.exports = {
  data: new SlashCommandBuilder().setName('apply').setDescription('قدّم طلب انضمام لطاقم السيرفر'),
  cooldown: 60,

  async execute(interaction) {
    const cfg = staff.applicationsConfig(interaction.guildId);
    if (!cfg.enabled) return reply.fail(interaction, 'applications.disabled');
    if (!cfg.questions?.length) return reply.fail(interaction, 'applications.noQuestions');
    return interaction.showModal(staff.buildApplyModal(interaction.guildId));
  },
};
