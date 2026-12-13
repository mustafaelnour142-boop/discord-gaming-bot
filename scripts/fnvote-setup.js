'use strict';
/**
 * One-off helper: run the same setup as `/fnvote setup` without a slash command.
 *   node scripts/fnvote-setup.js <guildId> <channelId> [aimRoleId] [editRoleId]
 * Uses the REST API only (no gateway login) and the configured database. Never prints the token.
 */
const { Client } = require('discord.js');
const config = require('../src/config');
require('../src/db').init(config.databasePath);
const fn = require('../src/systems/fnvote');

(async () => {
  const [guildId, channelId, aimId, editId] = process.argv.slice(2);
  if (!config.token || !guildId || !channelId) { console.error('usage: node scripts/fnvote-setup.js <guildId> <channelId> [aimRoleId] [editRoleId]'); process.exit(1); }
  const client = new Client({ intents: [] });
  client.rest.setToken(config.token);
  const self = await client.rest.get('/users/@me');
  client.user = { id: self.id }; // REST-only: give the client its own id for `guild.members.me`
  const guild = await client.guilds.fetch(guildId);
  await guild.channels.fetch(); await guild.roles.fetch();
  await guild.members.fetch(self.id);
  const res = await fn.setup(guild, guild.channels.cache.get(channelId), {
    aimRole: aimId ? guild.roles.cache.get(aimId) : null, editRole: editId ? guild.roles.cache.get(editId) : null,
  });
  console.log(`setup ok: aim role ${res.roles.aim.name} (${res.roles.aim.id}), edit role ${res.roles.edit.name} (${res.roles.edit.id}), board message ${res.message?.id || 'none'}`);
  process.exit(0);
})().catch((e) => { console.error('setup failed:', e.key || e.message, process.env.FN_DEBUG ? e.stack : ''); process.exit(1); });
