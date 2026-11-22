'use strict';
/** Gateway event handlers against mocks. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const { Collection, ChannelType } = require('discord.js');
require('../src/db').init(':memory:');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const M = require('./_mocks');
const { loadEvents } = require('../src/handlers/loader');

const events = Object.fromEntries(loadEvents().map((e) => [e.name, e]));

function msg(guild, member, channel, content) {
  const m = M.makeMessage(channel, content);
  let deleted = false;
  Object.assign(m, { author: member.user, member, system: false, mentions: { users: new Collection(), roles: new Collection() }, client: { user: { id: '0' } }, delete: async () => { deleted = true; } });
  m.wasDeleted = () => deleted;
  return m;
}

test('messageCreate: XP/coins/activity, automod link removal, AFK', async () => {
  const guild = M.makeGuild();
  guild.members.me = M.makeMember(guild, M.makeUser('0', 'Bot'), 100);
  const user = M.makeMember(guild, M.makeUser('7', 'gamer'), 2);
  user.permissions = { has: () => false, any: () => false };
  const ch = M.makeChannel(guild, 'chat');
  await events.messageCreate.execute({}, msg(guild, user, ch, 'السلام عليكم'));
  const row = repo.members.get(guild.id, '7');
  assert.ok(row.xp >= 15 && row.messages === 1 && row.coins >= 1);
  const bad = msg(guild, user, ch, 'free skins https://scam.example/x');
  await events.messageCreate.execute({}, bad);
  assert.ok(bad.wasDeleted());
  assert.strictEqual(repo.moderation.countWarns(guild.id, '7'), 1);
  repo.members.update(guild.id, '7', { afk_reason: 'نوم', afk_since: Date.now() });
  await events.messageCreate.execute({}, msg(guild, user, ch, 'رجعت'));
  assert.strictEqual(repo.members.get(guild.id, '7').afk_since, null);
});

test('voiceStateUpdate: join-to-create temp channel, deleted when empty', async () => {
  const guild = M.makeGuild();
  const hub = M.makeChannel(guild, 'hub', ChannelType.GuildVoice);
  settings.set(guild.id, 'tempVoice.hubChannel', hub.id);
  const member = M.makeMember(guild, M.makeUser('8', 'v'), 2);
  let movedTo = null; member.voice.setChannel = async (c) => { movedTo = c; };
  const oldState = { guild, channelId: null, channel: null, member, id: '8' };
  const newState = { guild, channelId: hub.id, channel: hub, member, id: '8', setChannel: async (c) => { movedTo = c; } };
  await events.voiceStateUpdate.execute({}, oldState, newState);
  assert.ok(movedTo, 'moved to new temp channel');
  assert.ok(repo.tempVoice.get(movedTo.id));
  let deleted = false; movedTo.delete = async () => { deleted = true; };
  await events.voiceStateUpdate.execute({}, { guild, channelId: movedTo.id, channel: movedTo, member, id: '8' }, { guild, channelId: null, channel: null, member, id: '8' });
  assert.ok(deleted && !repo.tempVoice.get(movedTo.id));
});

test('guildMemberAdd: welcome message + auto roles', async () => {
  const guild = M.makeGuild();
  const ch = M.makeChannel(guild, 'welcome');
  let sent = null; ch.send = async (p) => { sent = p; };
  const role = M.makeRole(guild, 'Member', 1);
  settings.set(guild.id, 'channels.welcome', ch.id);
  settings.set(guild.id, 'roles.autoJoin', [role.id]);
  const member = M.makeMember(guild, M.makeUser('9', 'newbie'), 1);
  await events.guildMemberAdd.execute({}, member);
  assert.ok(sent.embeds[0].data.title.includes('Test Server'));
  assert.ok(member.roles.cache.has(role.id));
});

test('scheduler starts and stops cleanly', () => {
  const scheduler = require('../src/systems/scheduler');
  scheduler.start({ guilds: { cache: new Collection() } });
  scheduler.stop();
});
