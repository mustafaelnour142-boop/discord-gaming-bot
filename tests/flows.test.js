'use strict';
/** Component (button/select/modal) flows against mocks. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType } = require('discord.js');
require('../src/db').init(':memory:');
const { loadCommands, loadComponentHandlers } = require('../src/handlers/loader');
const { parseCid } = require('../src/utils/helpers');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const M = require('./_mocks');

function setup() {
  const commands = loadCommands();
  const guild = M.makeGuild();
  const client = M.makeClient(commands);
  client.components = loadComponentHandlers(commands);
  client.guilds.cache.set(guild.id, guild);
  guild.members.me = M.makeMember(guild, M.makeUser('0', 'Bot'), 100);
  const owner = M.makeMember(guild, M.makeUser('1', 'owner'), 50);
  const p2 = M.makeMember(guild, M.makeUser('2', 'p2'), 5);
  p2.permissions = { has: () => false, any: () => false };
  const ch = M.makeChannel(guild, 'general');
  const run = async (commandName, member, sub, values = {}) => {
    const i = M.makeInteraction({ client, guild, member, channel: ch, commandName, options: M.makeOptions({ sub, values }) });
    await commands.get(commandName).execute(i, client);
    return i;
  };
  const click = async (customId, member, extra = {}) => {
    const parsed = parseCid(customId);
    const i = M.makeInteraction({ client, guild, member, channel: ch, commandName: null, options: M.makeOptions({}) });
    Object.assign(i, { customId, values: extra.values, fields: extra.fields, message: { embeds: [] } });
    await client.components.get(parsed.system).handleComponent(i, parsed, client);
    return i;
  };
  return { commands, guild, client, owner, p2, ch, run, click };
}

const ids = (payload) => (payload.components || []).flatMap((r) => r.components.map((c) => c.data.custom_id));

test('LFG: create → join → full', async () => {
  const s = setup();
  await s.run('lfg', s.owner, 'create', { game: 'fortnite', mode: 'Duo', players: 2 });
  const post = repo.lfg.open(s.guild.id)[0];
  assert.ok(post);
  await s.click(`lfg:join:${post.id}`, s.p2);
  assert.strictEqual(repo.lfg.get(post.id).status, 'full');
  assert.deepStrictEqual(repo.lfg.get(post.id).members, ['1', '2']);
});

test('Tickets: panel select → modal → channel; claim + close', async () => {
  const s = setup();
  settings.set(s.guild.id, 'channels.transcripts', s.ch.id);
  const modal = await s.click('ticket:open', s.p2, { values: ['support'] });
  assert.ok(modal.replies[0].modal);
  await s.click('ticket:modal:support', s.p2, { fields: { getTextInputValue: () => 'لا أستطيع الدخول' } });
  const ticket = repo.tickets.openByUser(s.guild.id, '2')[0];
  assert.ok(ticket?.channel_id);
  await s.click(`ticket:claim:${ticket.id}`, s.owner);
  assert.strictEqual(repo.tickets.get(ticket.id).claimed_by, '1');
  await s.click(`ticket:close:${ticket.id}`, s.p2);
  assert.strictEqual(repo.tickets.get(ticket.id).status, 'closed');
});

test('Polls: vote, switch vote, multiple', async () => {
  const s = setup();
  const i = await s.run('poll', s.owner, 'create', { question: 'أفضل لعبة؟', options: 'Fortnite | eFootball' });
  const pollId = Number(ids(i.replies[0])[0].split(':')[2]);
  await s.click(`poll:v:${pollId}:0`, s.p2);
  await s.click(`poll:v:${pollId}:1`, s.p2);
  assert.deepStrictEqual(repo.polls.votesOf(pollId, '2'), [1]);
});

test('Giveaway: enter and end picks winner', async () => {
  const s = setup();
  await s.run('giveaway', s.owner, 'start', { prize: 'V-Bucks', duration: '1h' });
  const gw = repo.giveaways.active(s.guild.id)[0];
  await s.click(`gw:enter:${gw.id}`, s.p2);
  const require_ = require('../src/systems/giveaways');
  const winners = await require_.end(s.client, gw.id);
  assert.deepStrictEqual(winners, ['2']);
});

test('Clans: create, invite, accept; clan war accept + result', async () => {
  const s = setup();
  await s.run('clan', s.owner, 'create', { name: 'Falcons', tag: 'FLC', game: 'fortnite' });
  const c1 = repo.clans.memberClan(s.guild.id, '1');
  assert.ok(c1.text_channel_id);
  const p3 = M.makeMember(s.guild, M.makeUser('3', 'p3'), 5);
  await s.run('clan', s.owner, 'invite', { user: p3.user });
  await s.click(`clan:accept:${c1.id}`, p3);
  assert.strictEqual(repo.clans.members(c1.id).length, 2);
  await s.run('clan', s.p2, 'create', { name: 'Lions', tag: 'LNS', game: 'fortnite' });
  const c2 = repo.clans.memberClan(s.guild.id, '2');
  await s.run('clanwar', s.owner, 'challenge', { clan: String(c2.id), game: 'fortnite' });
  const war = repo.clans.wars(s.guild.id)[0];
  await s.click(`cwar:accept:${war.id}`, s.p2);
  assert.strictEqual(repo.clans.getWar(war.id).status, 'accepted');
  await s.run('clanwar', s.owner, 'result', { id: war.id, score_a: 3, score_b: 1 });
  assert.strictEqual(repo.clans.getWar(war.id).winner, c1.id);
  assert.ok(repo.clans.get(c1.id).points > 1000);
});

test('Match: record → opponent confirms → stats', async () => {
  const s = setup();
  const rec = await s.run('match', s.owner, 'record', { game: 'efootball', opponent: s.p2.user, my_score: 3, opponent_score: 1 });
  const matchId = Number(ids(rec.replies[0])[0].split(':')[2]);
  assert.strictEqual(repo.matches.get(matchId).status, 'pending');
  await s.click(`match:ok:${matchId}`, s.p2);
  assert.strictEqual(repo.matches.get(matchId).status, 'confirmed');
  assert.strictEqual(repo.members.get(s.guild.id, '1').wins, 1);
});

test('Reports: submit → staff warns', async () => {
  const s = setup();
  settings.set(s.guild.id, 'channels.reports', s.ch.id);
  await s.run('report', s.p2, 'user', { user: s.owner.user, reason: 'تيم كيل' });
  const r = repo.moderation.listReports(s.guild.id)[0];
  await s.click(`report:warn:${r.id}`, s.owner);
  assert.strictEqual(repo.moderation.getReport(r.id).status, 'warned');
});

test('POTW: nominate → start → vote → close', async () => {
  const s = setup();
  const p3 = M.makeMember(s.guild, M.makeUser('3', 'p3'), 5);
  await s.run('potw', s.owner, 'nominate', { user: s.p2.user });
  await s.run('potw', s.p2, 'nominate', { user: p3.user });
  await s.run('potw', s.owner, 'start', {});
  const cur = repo.potw.current(s.guild.id);
  await s.click(`potw:vote:${cur.id}`, s.owner, { values: ['2'] });
  const winner = await require('../src/systems/potw').close(s.client, cur.id);
  assert.strictEqual(winner, '2');
  assert.ok(repo.members.get(s.guild.id, '2').coins >= 1000);
});

test('Game roles select + setup panel toggle + theme', async () => {
  const s = setup();
  await s.click('groles:pick', s.p2, { values: ['fortnite'] });
  const roleId = settings.get(s.guild.id).gameRoles.fortnite;
  assert.ok(s.p2.roles.cache.has(roleId));
  await s.click('groles:setrank:fortnite', s.p2, { values: ['Champion'] });
  assert.strictEqual(repo.members.getLink(s.guild.id, '2', 'fortnite').rank, 'Champion');
  await s.click('setup:toggle:automod.enabled', s.owner);
  assert.strictEqual(settings.get(s.guild.id).automod.enabled, false);
  await s.click('setup:theme', s.owner);
  assert.strictEqual(settings.get(s.guild.id).theme, 'light');
});

test('Setup quick creates channels, hub and roles', async () => {
  const s = setup();
  const i = M.makeInteraction({ client: s.client, guild: s.guild, member: s.owner, channel: s.ch, commandName: 'setup', options: M.makeOptions({ sub: 'quick' }) });
  await s.commands.get('setup').execute(i, s.client);
  const cfg = settings.get(s.guild.id);
  for (const k of ['welcome', 'logs', 'news', 'lfg', 'reports', 'transcripts']) assert.ok(cfg.channels[k], `channel ${k}`);
  assert.ok(cfg.tempVoice.hubChannel && cfg.roles.muted && cfg.gameRoles.efootball);
  void ChannelType;
});
