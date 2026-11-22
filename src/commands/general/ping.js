'use strict';
const { SlashCommandBuilder } = require('discord.js');
const reply = require('../../utils/reply');
module.exports = {
  data: new SlashCommandBuilder().setName('ping').setDescription('سرعة استجابة البوت'),
  cooldown: 5,
  async execute(interaction, client) {
    const start = Date.now();
    await interaction.deferReply();
    return reply.info(interaction, 'info.pong', { ws: client.ws.ping, rt: Date.now() - start });
  },
};
