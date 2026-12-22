'use strict';
/** «مساعد-الإدارة» private staff channel: auto-create, permissions, listening, dashboard toggle. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY;
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
require('../src/db').init(':memory:');
const aiadmin = require('../src/systems/aiadmin');
const settings = require('../src/db/repositories/settings');
const modules = require('../src/config/modules');
const M = require('./_mocks');

function world(gid) {
  const guild = M.makeGuild(); guild.id = gid; guild.ownerId = '1';
  const bot = M.makeMember(guild, M.makeUser('555', 'NEXORA'), 50); guild.members.me = bot;
  const staff = M.makeMember(guild, M.makeUser('2', 'mod'), 40);
  const target = M.makeMember(guild, M.makeUser('123456789012345678', 'spammer'), 5);
  const calls = []; target.timeout = async (ms) => { calls.push('timeout:' + ms); };
  const sent = [];
  guild.channels = {
    cache: new Map(),
    create: async (opts) => {
      const c = { id: 'ch-' + guild.channels.cache.size, ...opts,
        send: async (m) => { sent.push(m); return { pin: async () => {} }; } };
      guild.channels.cache.set(c.id, c); return c;
    },
  };
  // everyone + a mod role (ManageMessages) + a plain role
  guild.roles.everyone = { id: gid, name: '@everyone', managed: false, permissions: { any: () => false, has: () => false } };
  guild.roles.cache.set(gid, guild.roles.everyone);
  guild.roles.cache.set('role-mod', { id: 'role-mod', name: 'Mod', managed: false,
    permissions: { any: (flags) => flags.includes(PermissionFlagsBits.ManageMessages), has: () => false } });
  guild.roles.cache.set('role-plain', { id: 'role-plain', name: 'Member', managed: false,
    permissions: { any: () => false, has: () => false } });
  return { guild, staff, target, calls, sent };
}

test('ensureChannel creates private staff channel once, saves setting, posts intro', async () => {
  const w = world('g-aiadmin-1');
  const first = await aiadmin.ensureChannel(w.guild, '555');
  assert.strictEqual(first.created, true);
  assert.strictEqual(first.channel.name, 'مساعد-الإدارة');
  assert.strictEqual(settings.get('g-aiadmin-1').aiAdmin.channelId, first.channel.id);
  const ow = first.channel.permissionOverwrites;
  const everyone = ow.find((o) => o.id === 'g-aiadmin-1');
  assert.ok(everyone.deny.includes(PermissionFlagsBits.ViewChannel), '@everyone cannot see it');
  assert.ok(ow.some((o) => o.id === 'role-mod' && o.allow.includes(PermissionFlagsBits.ViewChannel)), 'mod role can see it');
  assert.ok(!ow.some((o) => o.id === 'role-plain'), 'plain role gets no access');
  assert.ok(ow.some((o) => o.id === '555'), 'bot can post');
  assert.strictEqual(w.sent.length, 1);
  assert.match(w.sent[0].content, /مساعد الإدارة/);
  assert.match(w.sent[0].content, /باند/);
  const second = await aiadmin.ensureChannel(w.guild, '555');
  assert.strictEqual(second.created, false, 'existing channel is reused, not duplicated');
  assert.strictEqual(second.channel.id, first.channel.id);
  assert.strictEqual(w.sent.length, 1, 'intro not reposted');
});

test('ensureChannel respects dashboard toggle off', async () => {
  const w = world('g-aiadmin-2');
  settings.set('g-aiadmin-2', 'aiAdmin.enabled', false);
  assert.strictEqual(await aiadmin.ensureChannel(w.guild, '555'), null);
  assert.strictEqual(w.guild.channels.cache.size, 0, 'nothing created while disabled');
  assert.ok(modules.byId.get('aiAdmin'), 'module registered for dashboard toggle');
  assert.strictEqual(modules.isEnabled(settings.get('g-aiadmin-2'), 'aiAdmin'), false);
});

test('onMessage listens only in the dedicated channel and executes staff commands', async () => {
  const w = world('g-aiadmin-3');
  const { channel } = await aiadmin.ensureChannel(w.guild, '555');
  const replies = [];
  const msg = (channelId, content) => ({
    guild: w.guild, channel: { id: channelId }, author: w.staff.user, member: w.staff,
    content, system: false, client: { user: { id: '555' } },
    mentions: { users: new Map([['123456789012345678', w.target.user]]), roles: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  assert.strictEqual(await aiadmin.onMessage(msg('elsewhere', 'تايم أوت <@123456789012345678> 10 دقائق')), null, 'other channels ignored');
  assert.deepStrictEqual(w.calls, []);
  assert.strictEqual(await aiadmin.onMessage(msg(channel.id, 'تايم أوت <@123456789012345678> 10 دقائق')), 'executed');
  assert.deepStrictEqual(w.calls, ['timeout:600000']);
  assert.strictEqual(await aiadmin.onMessage(msg(channel.id, 'سلام')), 'chat', 'ordinary staff chat gets an automatic reply');
  assert.match(replies.at(-1).content, /مساعد الإدارة/);
  settings.set('g-aiadmin-3', 'aiAdmin.enabled', false);
  assert.strictEqual(await aiadmin.onMessage(msg(channel.id, 'تايم أوت <@123456789012345678> 5 دقائق')), null, 'disabled module stays silent');
});

test('onMessage auto-replies to staff chat via Groq, ignores non-staff and bots, questions are not orders', async () => {
  const w = world('g-aiadmin-4');
  const { channel } = await aiadmin.ensureChannel(w.guild, '555');
  const replies = [];
  const msg = (member, content, bot = false) => ({
    guild: w.guild, channel: { id: channel.id, sendTyping: async () => {} },
    author: { ...member.user, bot }, member, content, system: false,
    client: { user: { id: '555' } }, mentions: { users: new Map(), roles: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  process.env.GROQ_API_KEY = 'test-key';
  const realFetch = global.fetch;
  let fetched = 0;
  global.fetch = async (url, opts) => {
    fetched++;
    assert.match(String(url), /api\.groq\.com/);
    assert.strictEqual(JSON.parse(opts.body).response_format, undefined, 'chat reply is free text, not JSON');
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'أهلًا! أقدر أساعدك في إدارة السيرفر.' } }], usage: { total_tokens: 10 } }) };
  };
  try {
    assert.strictEqual(await aiadmin.onMessage(msg(w.staff, 'إزاي أعمل تايم أوت لعضو؟')), 'chat', 'question answered, not executed');
    assert.deepStrictEqual(w.calls, []);
    assert.match(replies.at(-1).content, /أقدر أساعدك/);
    const plain = M.makeMember(w.guild, M.makeUser('77', 'plain'), 1);
    plain.permissions = { has: () => false, any: () => false };
    const before = replies.length;
    assert.strictEqual(await aiadmin.onMessage(msg(plain, 'سلام')), 'ignored', 'non-staff ignored');
    assert.strictEqual(await aiadmin.onMessage(msg(w.staff, 'سلام', true)), null, 'bots ignored');
    assert.strictEqual(replies.length, before, 'no replies to non-staff/bots');
    assert.strictEqual(fetched, 1, 'only the staff chat hit the provider');
  } finally {
    global.fetch = realFetch;
    delete process.env.GROQ_API_KEY;
  }
});
