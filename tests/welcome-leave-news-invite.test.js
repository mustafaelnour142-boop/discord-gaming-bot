'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { ChannelType } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const welcome = require('../src/systems/welcome');
const ori = require('../src/systems/ori');

function ch(guild, id, name, sent, extra = {}) {
  const c = { id, name, type: ChannelType.GuildText, isTextBased: () => true,
    send: async (m) => { sent.push({ ch: id, payload: m }); return { id: 'm-' + id, react: async () => {} }; }, ...extra };
  guild.channels.cache.set(id, c);
  return c;
}

test('leave: goodbye goes to existing news channel, persisted, even if leave pointed at welcome', async () => {
  const guild = M.makeGuild(); guild.id = 'g-leave-news'; guild.memberCount = 16;
  const sent = [];
  ch(guild, 'ch-wel', '〔📊〕welcome', sent);
  ch(guild, 'ch-news', '〔📰〕news', sent);
  settings.set('g-leave-news', 'channels.leave', 'ch-wel'); // old setup default
  const member = M.makeMember(guild, M.makeUser('101010101010101010', 'Leaver'), 1);
  await welcome.onLeave(member);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].ch, 'ch-news', 'goodbye in news, not welcome');
  assert.match(sent[0].payload.embeds[0].data.description, /Leaver/);
  assert.strictEqual(settings.get('g-leave-news').channels.news, 'ch-news', 'news channel persisted');
});

test('leave: read-only news channel — bot grants itself send, then posts', async () => {
  const guild = M.makeGuild(); guild.id = 'g-leave-perm'; guild.memberCount = 16;
  const sent = []; let writable = false; let edited = null;
  ch(guild, 'ch-news2', '📰・news', sent, {
    permissionsFor: () => ({ has: () => writable }),
    permissionOverwrites: { edit: async (id, perms) => { edited = { id, perms }; writable = true; } },
  });
  guild.members.me = { id: 'bot1' };
  const member = M.makeMember(guild, M.makeUser('202020202020202020', 'Goner'), 1);
  await welcome.onLeave(member);
  assert.ok(edited && edited.id === 'bot1' && edited.perms.SendMessages === true, 'self-grant attempted');
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].ch, 'ch-news2');
});

test('inviteLine: member / external bot / public link / unknown', () => {
  const guild = M.makeGuild(); guild.id = 'g-inv-line';
  const member = M.makeMember(guild, M.makeUser('303030303030303030', 'Newbie'), 1);
  assert.match(welcome.inviteLine(member, { tracked: true, inviterId: '404040404040404040', inviterBot: false }),
    /<@404040404040404040>.*داخل السيرفر/);
  assert.match(welcome.inviteLine(member, { tracked: true, inviterId: '505050505050505050', inviterBot: true, inviterName: 'DISBOARD' }),
    /موقع خارجي \(DISBOARD\)/);
  assert.match(welcome.inviteLine(member, { tracked: true, inviterId: null, code: null }), /رابط عام \/ موقع خارجي/);
  assert.strictEqual(welcome.inviteLine(member, { tracked: false, inviterId: null }), '', 'unknown source: no guess');
  assert.strictEqual(welcome.inviteLine(member, null), '');
});

test('onJoin: welcome embed names the inviter', async () => {
  const guild = M.makeGuild(); guild.id = 'g-join-inv'; guild.memberCount = 17;
  const sent = [];
  ch(guild, 'ch-w2', 'welcome', sent);
  settings.set('g-join-inv', 'channels.welcome', 'ch-w2');
  settings.set('g-join-inv', 'welcome.background', 'none');
  settings.set('g-join-inv', 'welcome.card', false);
  const member = M.makeMember(guild, M.makeUser('606060606060606060', 'Joiner'), 1);
  await welcome.onJoin(member, { invite: { tracked: true, inviterId: '707070707070707070', inviterBot: false, code: 'abc' } });
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0].payload.embeds[0].data.description, /دعاه <@707070707070707070> من داخل السيرفر/);
});

test('invite diff carries inviter bot/name for external classification', () => {
  const before = new Map([['db1', { uses: 1, inviterId: 'bot9', inviterBot: true, inviterName: 'DISBOARD' }]]);
  const after = new Map([['db1', { uses: 2, inviterId: 'bot9', inviterBot: true, inviterName: 'DISBOARD' }]]);
  assert.deepStrictEqual(ori.diffInvites(before, after),
    { code: 'db1', inviterId: 'bot9', inviterBot: true, inviterName: 'DISBOARD' });
});

test('leave: news locked and self-grant fails — goodbye falls back to writable channel', async () => {
  const guild = M.makeGuild(); guild.id = 'g-leave-fallback'; guild.memberCount = 16;
  const sent = [];
  ch(guild, 'ch-news3', '📰・news', sent, {
    permissionsFor: () => ({ has: () => false }),
    permissionOverwrites: { edit: async () => { throw new Error('Missing Permissions'); } },
  });
  ch(guild, 'ch-main3', 'main-chat', sent);
  guild.members.me = { id: 'bot1' };
  const member = M.makeMember(guild, M.makeUser('808080808080808080', 'Fallbacker'), 1);
  await welcome.onLeave(member);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].ch, 'ch-main3', 'goodbye landed in fallback, not lost');
});
