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

test('hand-made «مساعد-الإدارة» works by name even when saved channelId points at a duplicate', async () => {
  const w = world('g-aiadmin-5');
  // The reported case: staff made the channel by hand before the feature existed, then
  // ensureChannel created/saved a second one — messages in the hand-made channel were
  // silently ignored because only the saved id was accepted.
  const manual = { id: 'manual-1', name: 'مساعد-الإدارة', type: ChannelType.GuildText, sendTyping: async () => {} };
  const duplicate = { id: 'dup-1', name: 'مساعد-الإدارة', type: ChannelType.GuildText, sendTyping: async () => {} };
  w.guild.channels.cache.set(manual.id, manual);
  w.guild.channels.cache.set(duplicate.id, duplicate);
  settings.set('g-aiadmin-5', 'aiAdmin.channelId', duplicate.id);
  const replies = [];
  const msg = (channel, content) => ({
    guild: w.guild, channel, author: w.staff.user, member: w.staff,
    content, system: false, client: { user: { id: '555' } },
    mentions: { users: new Map([['123456789012345678', w.target.user]]), roles: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  assert.strictEqual(await aiadmin.onMessage(msg(manual, 'سلام')), 'chat', 'chat in hand-made channel answered by name');
  assert.match(replies.at(-1).content, /مساعد الإدارة/);
  assert.strictEqual(await aiadmin.onMessage(msg(manual, 'تايم أوت <@123456789012345678> 10 دقائق')), 'executed', 'order in hand-made channel executed');
  assert.deepStrictEqual(w.calls, ['timeout:600000']);
  assert.strictEqual(await aiadmin.onMessage(msg(duplicate, 'سلام')), 'chat', 'saved duplicate channel still answered too');
  // name variants a human might type; a voice channel with the name is not a text channel
  for (const name of ['مساعد-الإدارة', '🤖・مساعد-الإدارة', 'مساعد-الادارة', 'مساعد الإدارة', 'ai-admin']) {
    assert.ok(aiadmin.isAdminChannelName(name), 'variant recognized: ' + name);
    assert.ok(aiadmin.isAdminChannel({ id: 'x-' + name, name, type: ChannelType.GuildText }, settings.get('g-aiadmin-5')));
  }
  assert.ok(!aiadmin.isAdminChannel({ id: 'v1', name: 'مساعد-الإدارة', type: ChannelType.GuildVoice }, settings.get('g-aiadmin-5')));
  assert.ok(!aiadmin.isAdminChannel({ id: 'g1', name: 'general', type: ChannelType.GuildText }, settings.get('g-aiadmin-5')));
});

test('ensureChannel adopts the hand-made channel by name and saves its id, never duplicates', async () => {
  // channelId never saved (hand-made channel predates the feature)
  const w = world('g-aiadmin-6');
  const manual = { id: 'manual-6', name: '🤖・مساعد-الإدارة', type: ChannelType.GuildText };
  w.guild.channels.cache.set(manual.id, manual);
  const adopted = await aiadmin.ensureChannel(w.guild, '555');
  assert.strictEqual(adopted.created, false);
  assert.strictEqual(adopted.channel.id, manual.id);
  assert.strictEqual(settings.get('g-aiadmin-6').aiAdmin.channelId, manual.id, 'adopted id saved');
  assert.strictEqual(w.guild.channels.cache.size, 1, 'no duplicate created');
  assert.strictEqual(w.sent.length, 0, 'no intro posted into the hand-made channel');

  // saved id is stale/foreign (points at another channel): the named channel wins
  const w2 = world('g-aiadmin-7');
  const general = { id: 'general-7', name: 'general', type: ChannelType.GuildText };
  const manual2 = { id: 'manual-7', name: 'مساعد-الادارة', type: ChannelType.GuildText };
  w2.guild.channels.cache.set(general.id, general);
  w2.guild.channels.cache.set(manual2.id, manual2);
  settings.set('g-aiadmin-7', 'aiAdmin.channelId', general.id);
  const adopted2 = await aiadmin.ensureChannel(w2.guild, '555');
  assert.strictEqual(adopted2.created, false);
  assert.strictEqual(adopted2.channel.id, manual2.id, 'named channel adopted over foreign saved id');
  assert.strictEqual(settings.get('g-aiadmin-7').aiAdmin.channelId, manual2.id);
  assert.strictEqual(w2.guild.channels.cache.size, 2, 'no duplicate created');

  // incomplete cache at startup: refresh before creating, then adopt
  const w3 = world('g-aiadmin-8');
  const manual3 = { id: 'manual-8', name: 'مساعد-الإدارة', type: ChannelType.GuildText };
  w3.guild.channels.fetch = async () => { w3.guild.channels.cache.set(manual3.id, manual3); return w3.guild.channels.cache; };
  const adopted3 = await aiadmin.ensureChannel(w3.guild, '555');
  assert.strictEqual(adopted3.created, false, 'fetched hand-made channel adopted, not duplicated');
  assert.strictEqual(adopted3.channel.id, manual3.id);
  assert.strictEqual(settings.get('g-aiadmin-8').aiAdmin.channelId, manual3.id);
});

test('ignored messages log the reason once (channel mismatch / non-staff), throttled', async () => {
  const w = world('g-aiadmin-9');
  const manual = { id: 'manual-9', name: 'مساعد-الإدارة', type: ChannelType.GuildText, sendTyping: async () => {} };
  w.guild.channels.cache.set(manual.id, manual);
  settings.set('g-aiadmin-9', 'aiAdmin.channelId', 'some-other-id');
  const logger = require('../src/utils/logger');
  const lines = []; const realInfo = logger.info;
  logger.info = (m) => lines.push(String(m));
  aiadmin._reset();
  try {
    const plain = M.makeMember(w.guild, M.makeUser('88', 'plain'), 1);
    plain.permissions = { has: () => false, any: () => false };
    const msg = (channel, member, content) => ({
      guild: w.guild, channel, author: member.user, member, content, system: false,
      client: { user: { id: '555' } }, mentions: { users: new Map(), roles: new Map() },
      reply: async (m) => m,
    });
    const lookalike = { id: 'look-9', name: 'مساعد-الإدارة-خاص', type: ChannelType.GuildText };
    assert.strictEqual(await aiadmin.onMessage(msg(lookalike, w.staff, 'اقفل القناة')), null);
    assert.strictEqual(await aiadmin.onMessage(msg(lookalike, w.staff, 'اقفل القناة')), null);
    assert.strictEqual(lines.filter((l) => l.includes('channel mismatch')).length, 1, 'mismatch logged once, throttled');
    assert.match(lines[0], /savedChannelId=some-other-id/);
    assert.strictEqual(await aiadmin.onMessage(msg(manual, plain, 'سلام')), 'ignored');
    assert.strictEqual(lines.filter((l) => l.includes('not staff')).length, 1, 'non-staff reason logged');
    // ordinary chat elsewhere: no info log noise
    const before = lines.length;
    assert.strictEqual(await aiadmin.onMessage(msg({ id: 'gen-9', name: 'general', type: ChannelType.GuildText }, w.staff, 'سلام يا شباب')), null);
    assert.strictEqual(lines.length, before, 'ordinary chat does not spam the log');
  } finally {
    logger.info = realInfo;
    aiadmin._reset();
  }
});

test('text confirmation («تمام أكد») executes the pending ban with target+reason kept; memory persists in DB', async () => {
  const w = world('g-aiadmin-mem1');
  const { channel } = await aiadmin.ensureChannel(w.guild, '555');
  w.target.bannable = true;
  const bans = []; w.target.ban = async (opts) => { bans.push(opts); };
  const replies = [];
  const msg = (content) => ({
    guild: w.guild, channel: { id: channel.id, name: channel.name, type: ChannelType.GuildText, sendTyping: async () => {} },
    author: w.staff.user, member: w.staff, content, system: false,
    client: { user: { id: '555' } },
    mentions: { users: new Map([['123456789012345678', w.target.user]]), roles: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(msg('اعطِ باند لـ <@123456789012345678> بسبب السب')), 'confirm');
  assert.deepStrictEqual(bans, [], 'ban waits for confirmation');
  assert.match(replies.at(-1).content, /اكتب «نعم»/);
  assert.strictEqual(await aiadmin.onMessage(msg('تمام أكد')), 'confirmed', 'text confirmation executes the pending plan');
  assert.strictEqual(bans.length, 1, 'the same pending ban ran');
  assert.match(bans[0].reason, /السب/, 'original reason kept, not forgotten');
  assert.match(replies.at(-1).content, /تم باند/);
  // Persistent DB memory: survives _reset() (process state) like a bot restart.
  aiadmin._reset();
  const history = aiadmin.loadMemory('g-aiadmin-mem1', channel.id);
  assert.ok(history.some((t) => t.q.includes('باند') && t.a.includes('تأكيد مطلوب')), 'order + confirmation prompt remembered');
  assert.ok(history.some((t) => t.q === 'تمام أكد' && t.a.includes('تم باند')), 'confirmation + result remembered');
});

test('expired text confirmation does not execute and says so; cancel text drops the pending plan', async () => {
  const w = world('g-aiadmin-mem2');
  const { channel } = await aiadmin.ensureChannel(w.guild, '555');
  w.target.bannable = true; w.target.kickable = true;
  const calls = [];
  w.target.ban = async () => { calls.push('ban'); };
  w.target.kick = async () => { calls.push('kick'); };
  const replies = [];
  const msg = (content) => ({
    guild: w.guild, channel: { id: channel.id, name: channel.name, type: ChannelType.GuildText, sendTyping: async () => {} },
    author: w.staff.user, member: w.staff, content, system: false,
    client: { user: { id: '555' } },
    mentions: { users: new Map([['123456789012345678', w.target.user]]), roles: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(msg('اعطِ باند لـ <@123456789012345678>')), 'confirm');
  for (const p of aiadmin._pending.values()) p.at = Date.now() - aiadmin.CONFIRM_TTL_MS - 1000;
  assert.strictEqual(await aiadmin.onMessage(msg('نعم')), 'confirm-expired');
  assert.deepStrictEqual(calls, [], 'expired confirmation executes nothing');
  assert.match(replies.at(-1).content, /انتهت مهلة/);
  assert.strictEqual(await aiadmin.onMessage(msg('اطرد <@123456789012345678>')), 'confirm');
  assert.strictEqual(await aiadmin.onMessage(msg('إلغاء')), 'cancelled');
  assert.deepStrictEqual(calls, [], 'cancelled plan never runs');
  assert.strictEqual(aiadmin.confirmationIntent('تمام يا شباب ايش الاخبار'), null, 'ordinary chat is not a confirmation');
});

test('channel memory is passed to the model on follow-ups (repeated question is remembered)', async () => {
  const w = world('g-aiadmin-mem3');
  const { channel } = await aiadmin.ensureChannel(w.guild, '555');
  const replies = [];
  const msg = (content) => ({
    guild: w.guild, channel: { id: channel.id, name: channel.name, type: ChannelType.GuildText, sendTyping: async () => {} },
    author: w.staff.user, member: w.staff, content, system: false,
    client: { user: { id: '555' } }, mentions: { users: new Map(), roles: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  process.env.GROQ_API_KEY = 'test-key';
  const realFetch = global.fetch;
  const bodies = [];
  global.fetch = async (url, opts) => {
    bodies.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'تمام، سجلتها عندي.' } }], usage: { total_tokens: 10 } }) };
  };
  try {
    aiadmin._reset();
    assert.strictEqual(await aiadmin.onMessage(msg('أنا مصطفى وبحب فورتنايت')), 'chat');
    assert.strictEqual(await aiadmin.onMessage(msg('إيش قلت لك قبل شوي؟')), 'chat');
    assert.strictEqual(bodies.length, 2);
    const second = bodies[1].messages;
    assert.ok(second.some((m) => m.role === 'user' && m.content.includes('بحب فورتنايت')), 'previous user turn passed as context');
    assert.ok(second.some((m) => m.role === 'assistant' && m.content.includes('سجلتها')), 'previous assistant turn passed as context');
    assert.strictEqual(second.at(-1).content, 'إيش قلت لك قبل شوي؟');
    assert.match(second[0].content, /ذاكرة دائمة/, 'system prompt tells the model it remembers the channel');
  } finally {
    global.fetch = realFetch;
    delete process.env.GROQ_API_KEY;
  }
});

test('aiadmin channel memory is exempt from the 7-day AI memory prune', async () => {
  const repo = require('../src/db/repositories').ai;
  const base = require('../src/db/repositories/_base');
  aiadmin.saveMemory('g-aiadmin-mem4', 'ch-mem4', '2', 'سؤال قديم', 'جواب قديم');
  repo.memory.add('g-aiadmin-mem4', 'u:2', '2', 'سؤال عادي', 'جواب عادي', 6);
  base.run('UPDATE ai_memory SET at = ? WHERE guild_id = ?', Date.now() - 30 * 86_400_000, 'g-aiadmin-mem4');
  repo.prune({ memoryDays: 7 });
  assert.strictEqual(aiadmin.loadMemory('g-aiadmin-mem4', 'ch-mem4').length, 1, 'channel memory kept however old');
  assert.strictEqual(repo.memory.recent('g-aiadmin-mem4', 'u:2', 6, null).length, 0, 'ordinary memory still pruned');
});
