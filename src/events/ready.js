'use strict';
const { Events } = require('discord.js');
const logger = require('../utils/logger');
module.exports = {
  name: Events.ClientReady, once: true,
  async execute(client) {
    logger.info(`[bot] ✅ ${client.user.tag} متصل — ${client.guilds.cache.size} سيرفر، ${client.commands.size} أمر`);
    for (const guild of client.guilds.cache.values()) await guild.members.fetch().catch(() => {});
    require('../systems/scheduler').start(client);
  },
};
