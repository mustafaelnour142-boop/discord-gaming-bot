'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const ori = require('../src/systems/ori');
const streams = require('../src/systems/streams');
const settings = require('../src/db/repositories/settings');
const { ori: repo, members } = require('../src/db/repositories');
const { buildSchema, validateValue } = require('../src/dashboard/schema');

test('autoresponder: keyword/exact matching and dashboard rule sanitization', async () => {
  const rules = [{ keyword: 'سلام', response: 'وعليكم {user}' }, { keyword: 'hi', response: 'hello', exact: true }];
  assert.strictEqual(ori.matchRule(rules, 'السلام عليكم').response, 'وعليكم {user}');
  assert.strictEqual(ori.matchRule(rules, 'hi there'), null);
  assert.strictEqual(ori.matchRule(rules, 'HI').response, 'hello');
  settings.set('g-ori', 'autoresponders.rules', rules);
  let replied = null;
  const msg = { guild: { id: 'g-ori', name: 'S' }, author: { id: 'u1' }, content: 'سلام', reply: async (p) => { replied = p; } };
  assert.strictEqual(await ori.onAutorespond(msg), true);
  assert.ok(replied.content.includes('<@u1>'));
  settings.set('g-ori', 'autoresponders.enabled', false);
  assert.strictEqual(await ori.onAutorespond(msg), false);
  const schema = buildSchema([]);
  assert.deepStrictEqual(validateValue('autoresponders.rules', schema['autoresponders.rules'],
    [{ keyword: ' x ', response: ' y ', exact: 1, evil: 1 }], {}), [{ keyword: 'x', response: 'y', exact: true }]);
  assert.throws(() => validateValue('autoresponders.rules', schema['autoresponders.rules'], [{ keyword: '', response: 'y' }], {}));
});

test('verification: panel button, role grant, approval request lifecycle', async () => {
  settings.set('g-ver', 'verification.roleId', 'role1');
  const panel = ori.verifyPanel('g-ver');
  assert.strictEqual(panel.components[0].components[0].data.custom_id, 'ori:verify');
  const added = [];
  const member = { guild: { id: 'g-ver', roles: { cache: new Map([['role1', { id: 'role1', position: 1 }]]) },
    members: { me: { roles: { highest: { position: 5 } } } } },
    roles: { cache: new Map(), add: async (id) => { added.push(id); member.roles.cache.set(id, {}); } } };
  assert.deepStrictEqual(await ori.grantVerified(member), { ok: true });
  assert.deepStrictEqual(added, ['role1']);
  const req = repo.verifyCreate('g-ver', 'u9');
  assert.strictEqual(repo.verifyCreate('g-ver', 'u9').id, req.id, 'no duplicate pending request');
  assert.strictEqual(repo.verifyDecide(req.id, 'approved', 'mod1'), 1);
  assert.strictEqual(repo.verifyDecide(req.id, 'rejected', 'mod1'), 0, 'already handled');
});

test('invite tracker: diff, join/leave stats', () => {
  const before = new Map([['abc', { uses: 2, inviterId: 'inv1' }], ['xyz', { uses: 0, inviterId: 'inv2' }]]);
  const after = new Map([['abc', { uses: 3, inviterId: 'inv1' }], ['xyz', { uses: 0, inviterId: 'inv2' }]]);
  assert.deepStrictEqual(ori.diffInvites(before, after), { code: 'abc', inviterId: 'inv1', inviterBot: false, inviterName: null });
  repo.inviteJoin('g-inv', 'new1', 'inv1', 'abc');
  repo.inviteJoin('g-inv', 'new2', 'inv1', 'abc');
  repo.inviteLeave('g-inv', 'new2');
  const st = repo.inviteStats('g-inv', 'inv1');
  assert.strictEqual(st.total, 2); assert.strictEqual(st.active, 1);
  assert.strictEqual(repo.invitedBy('g-inv', 'new1').inviter_id, 'inv1');
});

test('counters: names and rename only on change', async () => {
  const cache = new Map([['1', { user: { bot: false }, presence: { status: 'online' } }],
    ['2', { user: { bot: true }, presence: { status: 'online' } }], ['3', { user: { bot: false }, presence: { status: 'offline' } }]]);
  cache.filter = (fn) => new Map([...cache].filter(([, v]) => fn(v)));
  // Map.filter shim returns Map; size works
  const guild = { id: 'g-cnt', memberCount: 13, members: { cache }, channels: { cache: new Map() } };
  const names = ori.counterNames(guild);
  assert.ok(names.members.includes('13')); assert.ok(names.bots.includes('1')); assert.ok(names.online.includes('2'));
  let renamed = 0;
  const ch = { name: '👥 Members: 1', setName: async (n) => { renamed++; ch.name = n; } };
  guild.channels.cache.set('c1', ch);
  settings.set('g-cnt', 'counters.membersChannelId', 'c1');
  const client = { guilds: { cache: new Map([['g-cnt', guild]]) } };
  await ori.tickCounters(client); await ori.tickCounters(client);
  assert.strictEqual(renamed, 1, 'second tick is a no-op');
  // A real room picked by mistake as a counter is never renamed.
  for (const room of ['〔🔊〕public #1', '🚗 GTA 6 Voice', '🔫 Free Fire Voice', '🪂 Fortnite Voice']) {
    ch.name = room;
    await ori.tickCounters(client);
    assert.strictEqual(renamed, 1, `${room} untouched`);
    assert.strictEqual(ch.name, room);
  }
});

test('sticky: repost replaces old message and saves id', async () => {
  settings.set('g-stk', 'sticky.channelId', 'ch1');
  settings.set('g-stk', 'sticky.text', 'القوانين هنا');
  settings.set('g-stk', 'sticky.messageId', 'old1');
  let deleted = false;
  const channel = { id: 'ch1', guild: { id: 'g-stk' },
    messages: { fetch: async () => ({ delete: async () => { deleted = true; } }) },
    send: async () => ({ id: 'new1' }) };
  const msg = await ori.repostSticky(channel);
  assert.strictEqual(msg.id, 'new1'); assert.strictEqual(deleted, true);
  assert.strictEqual(settings.get('g-stk').sticky.messageId, 'new1');
});

test('achievements: persisted unlocks, no duplicates', async () => {
  members.update('g-ach', 'u1', { level: 12, messages: 1500, wins: 3 });
  const guild = { id: 'g-ach', channels: { cache: new Map() } };
  const fresh = await ori.syncAchievements(guild, 'u1', { announce: false });
  assert.ok(fresh.includes('level10') && fresh.includes('msgs1000'));
  assert.deepStrictEqual(await ori.syncAchievements(guild, 'u1', { announce: false }), []);
  assert.strictEqual(repo.achList('g-ach', 'u1').length, fresh.length);
});

test('kick: slug parsing and live normalization (official API shape)', () => {
  assert.strictEqual(streams.parseKickInput('https://kick.com/Some_Streamer'), 'some_streamer');
  assert.strictEqual(streams.parseKickInput('bad slug!'), null);
  const live = streams.normalizeKickChannel({ slug: 'x', username: 'X', is_live: true,
    stream: { id: 42, session_title: 'Live now', viewer_count: 7, category: { name: 'Fortnite' } } });
  assert.strictEqual(live.item.url, 'https://kick.com/x');
  assert.strictEqual(live.item.game, 'Fortnite');
  const off = streams.normalizeKickChannel({ slug: 'x', username: 'X', is_live: false, stream: null });
  assert.strictEqual(off.item, null);
  assert.strictEqual(streams.PLATFORM.kick.label, 'Kick');
});

test('starboard + auto reactions', async () => {
  settings.set('g-star', 'starboard.channelId', 'hall');
  settings.set('g-star', 'starboard.threshold', 2);
  let sent = 0;
  const hall = { id: 'hall', isTextBased: () => true, send: async () => { sent++; return { id: 's1' }; } };
  const guild = { id: 'g-star', channels: { cache: new Map([['hall', hall]]) } };
  const reaction = { emoji: { name: '⭐' }, count: 2, message: { id: 'm1', guild, channel: { id: 'chat' },
    author: { id: 'u1', bot: false }, content: 'great play', url: 'https://discord.com/x', attachments: new Map() } };
  assert.strictEqual(await ori.onStarReaction(reaction), true);
  assert.strictEqual(await ori.onStarReaction(reaction), false, 'once only');
  assert.strictEqual(sent, 1);
  settings.set('g-star', 'autoReactions.rules', [{ keyword: 'فوز', emoji: '🏆' }]);
  let reacted = null;
  const msg = { guild: { id: 'g-star' }, content: 'فوز كبير', react: async (e) => { reacted = e; } };
  assert.strictEqual(await ori.onAutoReact(msg), 1);
  assert.strictEqual(reacted, '🏆');
});

test('reddit: parse + normalize RSS', () => {
  assert.strictEqual(streams.parseRedditInput('https://www.reddit.com/r/fortnite/'), 'r:fortnite');
  assert.strictEqual(streams.parseRedditInput('u/SomeUser'), 'u:someuser');
  assert.strictEqual(streams.parseRedditInput('bad name!'), null);
  const items = streams.normalizeReddit({ items: [{ id: 't3_1', title: 'Post', link: 'https://reddit.com/x', author: '/u/a' }] }, 'r:fortnite');
  assert.strictEqual(items[0].title, 'Post');
  assert.strictEqual(streams.PLATFORM.reddit.label, 'Reddit');
});
