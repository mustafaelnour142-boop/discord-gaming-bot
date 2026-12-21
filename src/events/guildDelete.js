'use strict';
const { Events } = require('discord.js');
const logger = require('../utils/logger');
const guildData = require('../db/repositories/guildData');

module.exports = {
  name: Events.GuildDelete,
  async execute(client, guild) {
    // guildDelete also fires when a guild becomes unavailable (Discord outage);
    // only delete data when the bot was actually removed / the guild deleted.
    if (guild.available === false) {
      logger.warn(`[bot] guild ${guild.id} unavailable — keeping its data`);
      return;
    }
    try {
      const { tables, rows } = guildData.deleteGuildData(guild.id);
      logger.info(`[bot] removed from guild ${guild.name || ''} (${guild.id}) — deleted ${rows} rows across ${tables} tables`);
    } catch (err) {
      logger.error(`[bot] guild data cleanup failed for ${guild.id}`, err);
    }
  },
};
