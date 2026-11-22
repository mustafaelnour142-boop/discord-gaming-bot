'use strict';
const { Events } = require('discord.js');
const logger = require('../utils/logger');
module.exports = {
  name: Events.GuildCreate,
  async execute(client, guild) {
    logger.info(`[bot] joined guild ${guild.name} (${guild.id})`);
    await guild.members.fetch().catch(() => {});
  },
};
