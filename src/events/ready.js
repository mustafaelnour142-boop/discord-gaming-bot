'use strict';
const { Events } = require('discord.js');
const logger = require('../utils/logger');
const { registerGlobalCommands } = require('../utils/registerCommands');
module.exports = {
  name: Events.ClientReady, once: true,
  async execute(client) {
    logger.info(`[bot] ✅ ${client.user.tag} متصل — ${client.guilds.cache.size} سيرفر، ${client.commands.size} أمر`);
    // Opt-in (REGISTER_GLOBAL_COMMANDS=true): publish commands to every server; never blocks startup.
    registerGlobalCommands(client).catch(() => {});
    for (const guild of client.guilds.cache.values()) await guild.members.fetch().catch(() => {});
    // bring the fnvote panels up to date with the current code (e.g. after the switch to user selects)
    for (const guild of client.guilds.cache.values()) {
      try { if (require('../db/repositories/settings').get(guild.id).fnvote.channelId) await require('../systems/fnvote').refreshPanel(guild); } catch (e) { logger.warn('[fnvote] startup refresh', e.message); }
    }
    require('../systems/scheduler').start(client);
  },
};
