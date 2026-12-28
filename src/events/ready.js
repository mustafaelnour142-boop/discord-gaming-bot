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
    // «مساعد-الإدارة» private staff channel in every guild (existing + new; idempotent, dashboard-toggleable)
    for (const guild of client.guilds.cache.values()) {
      await require('../systems/aiadmin').ensureChannel(guild, client.user.id)
        .catch((e) => logger.warn('[aiadmin] ensureChannel on startup failed for ' + guild.id + ': ' + e.message));
    }
    // «غرفة-الفريق» private AI-team room in every guild (idempotent, dashboard-toggleable)
    for (const guild of client.guilds.cache.values()) {
      await require('../systems/ai/teamRoom').ensureChannel(guild, client.user.id)
        .catch((e) => logger.warn('[ai-team-room] ensureChannel on startup failed for ' + guild.id + ': ' + e.message));
    }
    // Adopt each guild's existing welcome channel (e.g. 〔📊〕welcome) into
    // channels.welcome at startup, so joins never miss it or duplicate it.
    for (const guild of client.guilds.cache.values()) {
      await require('../systems/welcome').adoptExistingWelcomeChannel(guild)
        .catch((e) => logger.warn('[welcome] adopt on startup failed for ' + guild.id + ': ' + e.message));
    }
    // «Anpassen» questions stay professional where onboarding is already enabled
    for (const guild of client.guilds.cache.values()) {
      await require('../systems/onboardingPrompts').sync(guild)
        .catch((e) => logger.warn('[anpassen] sync on startup failed for ' + guild.id + ': ' + e.message));
    }
    for (const guild of client.guilds.cache.values()) await require('../systems/ori').snapshotInvites(guild).catch(() => {});
    require('../systems/scheduler').start(client);
  },
};
