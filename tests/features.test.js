'use strict';
/** Tests for: stream alerts, welcome card, level reward roles, tournament seeding/brackets. Offline (no network). */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, PermissionFlagsBits } = require('discord.js');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const tournaments = require('../src/systems/tournaments');
const leveling = require('../src/systems/leveling');
const streams = require('../src/systems/streams');
const cards = require('../src/systems/cards');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

// ---------- tournaments ----------
test('seedOrder keeps top seeds apart', () => {
  assert.deepStrictEqual(tournaments.seedOrder(2), [1, 2]);
  assert.deepStrictEqual(tournaments.seedOrder(4), [1, 4, 2, 3]);
  assert.deepStrictEqual(tournaments.seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  for (const size of [16, 32, 64]) {
    const o = tournaments.seedOrder(size);
    assert.deepStrictEqual([...o].sort((a, b) => a - b), Array.from({ length: size }, (_, i) => i + 1));
    assert.ok(o.indexOf(1) < size / 2 && o.indexOf(2) >= size / 2, 'seeds 1 and 2 in opposite halves');
  }
});

test('brackets for 2..33 players: byes go to top seeds, no empty matches', () => {
  for (let n = 2; n <= 33; n++) {
    const players = Array.from({ length: n }, (_, i) => `p${i + 1}`);
    const { rounds, matches } = tournaments.generateBracket(players);
    const size = 2 ** rounds;
    assert.ok(size >= n && size / 2 < n, `size for ${n}`);
    const r1 = matches.filter((m) => m.round === 1);
    assert.strictEqual(r1.length, size / 2);
    assert.ok(r1.every((m) => m.p1), 'no empty first-round match');
    const byes = r1.filter((m) => m.status === 'bye');
    assert.strictEqual(byes.length, size - n, `byes for ${n}`);
    const byeSeeds = byes.map((m) => Number(m.p1.slice(1))).sort((a, b) => a - b);
    assert.deepStrictEqual(byeSeeds, Array.from({ length: size - n }, (_, i) => i + 1), 'top seeds get the byes');
    const seen = r1.flatMap((m) => [m.p1, m.p2]).filter(Boolean);
    assert.strictEqual(new Set(seen).size, n, 'every player placed once');
    assert.strictEqual(matches.length, size - 1);
  }
});

test('orderParticipants: seeded, level, random', () => {
  const parts = [{ user_id: 'a', seed: null, joined_at: 1, level: 3 }, { user_id: 'b', seed: 2, joined_at: 2, level: 9 }, { user_id: 'c', seed: 1, joined_at: 3, level: 1 }, { user_id: 'd', seed: null, joined_at: 4, level: 5 }];
  assert.deepStrictEqual(tournaments.orderParticipants(parts, 'seeded'), ['c', 'b', 'a', 'd']);
  assert.deepStrictEqual(tournaments.orderParticipants(parts, 'level'), ['b', 'd', 'a', 'c']);
  assert.deepStrictEqual([...tournaments.orderParticipants(parts, 'random')].sort(), ['a', 'b', 'c', 'd']);
});

test('seeded 6-player tournament: byes, advancement, champion', () => {
  const g = 'g-seed';
  const id = repo.tournaments.create(g, { name: 'Seed Cup', game: 'fortnite', maxPlayers: 8, channelId: 'c', createdBy: 'u' });
  const ids = ['s1', 's2', 's3', 's4', 's5', 's6'];
  for (const u of ids) repo.tournaments.join(id, u);
  ids.forEach((u, i) => repo.tournaments.setSeed(id, u, i + 1));
  tournaments.start(repo.tournaments.get(id), 'seeded');
  const list = repo.tournaments.matches(id);
  const byes = list.filter((m) => m.status === 'bye').map((m) => m.p1).sort();
  assert.deepStrictEqual(byes, ['s1', 's2']);
  // seed 1 and 2 already wait in round 2
  const r2 = list.filter((m) => m.round === 2);
  assert.ok(r2.some((m) => m.p1 === 's1' || m.p2 === 's1') && r2.some((m) => m.p1 === 's2' || m.p2 === 's2'));
  // a non-ready match can't be reported
  const notReady = r2.find((m) => !(m.p1 && m.p2));
  assert.throws(() => tournaments.reportResult(g, repo.tournaments.get(id), notReady.id, 1, 0));
  // lower seed always wins → s1 champion; draws rejected
  const first = repo.tournaments.matches(id).find((m) => m.status === 'pending' && m.p1 && m.p2);
  assert.throws(() => tournaments.reportResult(g, repo.tournaments.get(id), first.id, 1, 1));
  let champion = null; let guard = 0;
  while (!champion && guard++ < 10) {
    const m = repo.tournaments.matches(id).find((x) => x.status === 'pending' && x.p1 && x.p2);
    const p1Better = Number(m.p1.slice(1)) < Number(m.p2.slice(1));
    champion = tournaments.reportResult(g, repo.tournaments.get(id), m.id, p1Better ? 3 : 0, p1Better ? 0 : 3).champion;
  }
  assert.strictEqual(champion, 's1');
  assert.strictEqual(repo.tournaments.get(id).winner_id, 's1');
  assert.ok(tournaments.bracketText(g, id).includes('BYE'));
});

test('bracket image renders a PNG', async () => {
  const g = 'g-img';
  const id = repo.tournaments.create(g, { name: 'Img Cup', game: 'freefire', maxPlayers: 8, channelId: 'c', createdBy: 'u' });
  for (const u of ['i1', 'i2', 'i3']) repo.tournaments.join(id, u);
  tournaments.start(repo.tournaments.get(id));
  const png = await tournaments.bracketImage(null, repo.tournaments.get(id));
  assert.ok(Buffer.isBuffer(png) && png.subarray(0, 4).equals(PNG) && png.length > 1000);
  const payload = await tournaments.bracketPayload(null, repo.tournaments.get(id));
  assert.strictEqual(payload.files.length, 1);
  assert.strictEqual(payload.embeds[0].data.image.url, 'attachment://bracket.png');
});

// ---------- welcome card ----------
test('welcome card renders PNG (Arabic + no avatar fallback)', async () => {
  const png = await cards.welcomeCard({ avatarURL: null, displayName: 'مصطفى | Mustafa', username: 'mustafa', memberCount: 128, serverName: 'TEAM FALCONS', title: 'أهلاً وسهلاً في TEAM FALCONS!', subtitle: 'أنت العضو رقم 128' });
  assert.ok(png.subarray(0, 4).equals(PNG) && png.length > 5000);
});

test('welcome falls back to the plain embed when the card fails', async () => {
  const M = require('./_mocks');
  const welcome = require('../src/systems/welcome');
  const guild = M.makeGuild();
  const ch = M.makeChannel(guild, 'welcome');
  const sent = []; ch.send = async (p) => { sent.push(p); return { id: 'm' }; };
  settings.set(guild.id, 'channels.welcome', ch.id);
  const member = M.makeMember(guild, M.makeUser('77', 'newbie'));
  const orig = cards.welcomeCard;
  cards.welcomeCard = async () => { throw new Error('boom'); };
  try { await welcome.onJoin(member); } finally { cards.welcomeCard = orig; }
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].files.length, 0);
  assert.ok(sent[0].embeds[0]);
  // with the card turned on and working → attachment
  cards.welcomeCard = async () => PNG; sent.length = 0;
  try { await welcome.onJoin(member); } finally { cards.welcomeCard = orig; }
  assert.strictEqual(sent[0].files.length, 1);
  assert.strictEqual(sent[0].embeds[0].data.image.url, 'attachment://welcome.png');
  // toggled off → no attachment
  settings.set(guild.id, 'welcome.card', false); sent.length = 0;
  await welcome.onJoin(member);
  assert.strictEqual(sent[0].files.length, 0);
});

// ---------- level reward roles ----------
test('planLevelRoles: stack vs replace', () => {
  const rewards = [{ level: 5, role_id: 'r5' }, { level: 10, role_id: 'r10' }, { level: 20, role_id: 'r20' }];
  assert.deepStrictEqual(leveling.planLevelRoles(rewards, 12, true, []), { add: ['r5', 'r10'], remove: [], keep: ['r5', 'r10'] });
  assert.deepStrictEqual(leveling.planLevelRoles(rewards, 12, false, ['r5']), { add: ['r10'], remove: ['r5'], keep: ['r10'] });
  assert.deepStrictEqual(leveling.planLevelRoles(rewards, 3, false, ['r5', 'x']), { add: [], remove: ['r5'], keep: [] });
  assert.deepStrictEqual(leveling.planLevelRoles(rewards, 25, true, ['r5', 'r10', 'r20']).add, []);
});

function guildWithBot({ manageRoles = true, botPos = 10 } = {}) {
  const M = require('./_mocks');
  const guild = M.makeGuild();
  guild.members.me = { permissions: { has: (p) => (p === PermissionFlagsBits.ManageRoles ? manageRoles : true) }, roles: { highest: { position: botPos } } };
  return { M, guild };
}

test('roleProblem: hierarchy, managed, missing, permissions', () => {
  const { M, guild } = guildWithBot();
  const low = M.makeRole(guild, 'Low', 3); const high = M.makeRole(guild, 'High', 15); const managed = M.makeRole(guild, 'Bot', 2); managed.managed = true;
  assert.strictEqual(leveling.roleProblem(guild, low.id), null);
  assert.strictEqual(leveling.roleProblem(guild, high.id), 'hierarchy');
  assert.strictEqual(leveling.roleProblem(guild, managed.id), 'managed');
  assert.strictEqual(leveling.roleProblem(guild, 'nope'), 'missing');
  const { guild: g2, M: M2 } = guildWithBot({ manageRoles: false });
  assert.strictEqual(leveling.roleProblem(g2, M2.makeRole(g2, 'X', 1).id), 'noPerms');
});

test('syncLevelRoles grants rewards, removes previous, skips roles above the bot', async () => {
  const { M, guild } = guildWithBot();
  const r5 = M.makeRole(guild, 'L5', 2); const r10 = M.makeRole(guild, 'L10', 3); const r50 = M.makeRole(guild, 'L50', 20);
  repo.economy.setLevelRole(guild.id, 5, r5.id); repo.economy.setLevelRole(guild.id, 10, r10.id); repo.economy.setLevelRole(guild.id, 50, r50.id);
  const member = M.makeMember(guild, M.makeUser('88', 'grinder'));
  settings.set(guild.id, 'leveling.stackRoles', false);
  let res = await leveling.syncLevelRoles(member, 6);
  assert.deepStrictEqual(res.added, [r5.id]);
  res = await leveling.syncLevelRoles(member, 11);
  assert.deepStrictEqual(res.added, [r10.id]); assert.deepStrictEqual(res.removed, [r5.id]);
  assert.ok(member.roles.cache.has(r10.id) && !member.roles.cache.has(r5.id));
  res = await leveling.syncLevelRoles(member, 60); // r50 is above the bot → reported, nothing thrown
  assert.deepStrictEqual(res.failed, [{ roleId: r50.id, reason: 'hierarchy' }]);
  assert.ok(member.roles.cache.has(r10.id), 'keeps current reward when the new one cannot be granted');
  settings.set(guild.id, 'leveling.stackRoles', true);
  const m2 = M.makeMember(guild, M.makeUser('89', 'stacker'));
  res = await leveling.syncLevelRoles(m2, 12);
  assert.deepStrictEqual(res.added.sort(), [r5.id, r10.id].sort());
});

// ---------- stream alerts ----------
test('parse YouTube / Twitch inputs', () => {
  const id = 'UCX6OQ3DkcsbYNE6H8uQQuVA';
  assert.deepStrictEqual(streams.parseYouTubeInput(id), { channelId: id });
  assert.deepStrictEqual(streams.parseYouTubeInput(`https://www.youtube.com/channel/${id}/videos`), { channelId: id });
  assert.deepStrictEqual(streams.parseYouTubeInput('https://youtube.com/@MrBeast'), { handle: 'MrBeast' });
  assert.deepStrictEqual(streams.parseYouTubeInput('@some.creator'), { handle: 'some.creator' });
  assert.strictEqual(streams.parseYouTubeInput('hello world'), null);
  assert.strictEqual(streams.parseTwitchInput('https://www.twitch.tv/Ninja'), 'ninja');
  assert.strictEqual(streams.parseTwitchInput('@shroud'), 'shroud');
  assert.strictEqual(streams.parseTwitchInput('bad name!'), null);
});

test('normalizeYouTube maps feed entries', () => {
  const items = streams.normalizeYouTube({ title: 'Chan', items: [
    { id: 'yt:video:abc123', videoId: 'abc123', title: 'New vid', link: 'https://www.youtube.com/watch?v=abc123', author: 'Chan', isoDate: '2026-12-10T10:00:00Z' },
    { id: 'yt:video:sh0rt', title: 'Short', link: 'https://www.youtube.com/shorts/sh0rt' },
  ] });
  assert.strictEqual(items[0].id, 'abc123'); assert.strictEqual(items[0].image, 'https://i.ytimg.com/vi/abc123/hqdefault.jpg'); assert.strictEqual(items[0].short, false);
  assert.strictEqual(items[1].id, 'sh0rt'); assert.strictEqual(items[1].short, true);
});

test('freshItems: silent seed on first sight, then only new items, never twice', () => {
  const src = streams.sourceKey('youtube', 'UCtest');
  const feed1 = [{ id: 'v2' }, { id: 'v1' }];
  assert.deepStrictEqual(streams.freshItems(src, feed1), []);
  assert.deepStrictEqual(streams.freshItems(src, feed1), []);
  const feed2 = [{ id: 'v4' }, { id: 'v3' }, { id: 'v2' }];
  assert.deepStrictEqual(streams.freshItems(src, feed2).map((x) => x.id), ['v3', 'v4']);
  assert.deepStrictEqual(streams.freshItems(src, feed2), []);
});

test('Twitch is disabled cleanly without credentials', async () => {
  delete process.env.TWITCH_CLIENT_ID; delete process.env.TWITCH_CLIENT_SECRET;
  assert.strictEqual(streams.twitchEnabled(), false);
  await streams.pollTwitch({ guilds: { cache: new Collection() } }); // no-op, no throw
});

test('stream creators repo: add/upsert/list/remove', () => {
  const g = 'g-streams';
  repo.streams.add(g, { platform: 'youtube', channelId: 'UCabc', name: 'A' });
  repo.streams.add(g, { platform: 'youtube', channelId: 'UCabc', name: 'A2' }); // upsert, no duplicate
  repo.streams.add(g, { platform: 'twitch', channelId: 'ninja', name: 'Ninja' });
  assert.strictEqual(repo.streams.count(g), 2);
  assert.strictEqual(repo.streams.list(g).find((r) => r.platform === 'youtube').name, 'A2');
  assert.strictEqual(repo.streams.byPlatform('twitch').length, 1);
  assert.strictEqual(repo.streams.remove(g, repo.streams.list(g)[0].id), 1);
  assert.strictEqual(repo.streams.count(g), 1);
});

test('stream alert posts to the configured channel with role ping', async () => {
  const M = require('./_mocks');
  const guild = M.makeGuild();
  const ch = M.makeChannel(guild, 'streams');
  const sent = []; ch.send = async (p) => { sent.push(p); return { id: 'x' }; };
  settings.set(guild.id, 'channels.streams', ch.id);
  settings.set(guild.id, 'streams.pingRole', 'role1');
  repo.streams.add(guild.id, { platform: 'youtube', channelId: 'UCpost', name: 'Poster' });
  const row = repo.streams.list(guild.id)[0];
  const e = streams.alertEmbed(guild.id, row, { id: 'v', title: 'Live!', url: 'https://youtu.be/v', author: 'Poster' }, 'live');
  assert.ok(e.data.description.includes('Poster'));
  const client = { guilds: { cache: new Collection([[guild.id, guild]]) } };
  const src = streams.sourceKey('youtube', 'UCpost');
  streams.freshItems(src, [{ id: 'old' }]);
  const fresh = streams.freshItems(src, [{ id: 'new1', title: 'T', url: 'https://youtu.be/new1' }, { id: 'old' }]);
  assert.deepStrictEqual(fresh.map((x) => x.id), ['new1']);
  await streams.__announceForTests(client, [row], fresh[0], 'upload');
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].content, '<@&role1>');
  assert.deepStrictEqual(sent[0].allowedMentions.roles, ['role1']);
  // disabled → nothing posted
  settings.set(guild.id, 'streams.enabled', false);
  await streams.__announceForTests(client, [row], fresh[0], 'upload');
  assert.strictEqual(sent.length, 1);
});
