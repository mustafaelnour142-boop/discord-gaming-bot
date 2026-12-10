'use strict';
/**
 * One-off helper: run the same setup as `/efootball setup` without a slash command.
 *   node scripts/efootball-setup.js <guildId> <leaderboardChannelId> <reviewChannelId> [kingRoleId] [staffRoleId]
 * Uses the REST API only (no gateway login) and the configured database. Never prints the token.
 */
const { Client } = require('discord.js');
const config = require('../src/config');
require('../src/db').init(config.databasePath);
const ef = require('../src/systems/efootball');

(async () => {
  const [guildId, boardId, reviewId, kingId, staffId] = process.argv.slice(2);
  if (!config.token || !guildId || !boardId || !reviewId) { console.error('usage: node scripts/efootball-setup.js <guildId> <leaderboardChannelId> <reviewChannelId> [kingRoleId] [staffRoleId]'); process.exit(1); }
  const client = new Client({ intents: [] });
  client.rest.setToken(config.token);
  const self = await client.rest.get('/users/@me');
  client.user = { id: self.id }; // REST-only: no gateway login, so give the client its own id for `guild.members.me`
  const guild = await client.guilds.fetch(guildId);
  await guild.channels.fetch(); await guild.roles.fetch();
  await guild.members.fetch(self.id);
  const res = await ef.setup(guild, {
    leaderboardChannel: guild.channels.cache.get(boardId), reviewChannel: guild.channels.cache.get(reviewId),
    kingRole: kingId ? guild.roles.cache.get(kingId) : null, staffRole: staffId ? guild.roles.cache.get(staffId) : null,
  });
  console.log(`setup ok: king role ${res.role.name} (${res.role.id}), holder ${res.king.kingId || 'none'}`);
  process.exit(0);
})().catch((e) => { console.error('setup failed:', e.key || e.message, process.env.EF_DEBUG ? e.stack : ''); process.exit(1); });
