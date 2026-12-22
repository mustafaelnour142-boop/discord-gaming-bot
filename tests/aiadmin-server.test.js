'use strict';
/** AI admin assistant server tools: live knowledge, channel reading, server edits. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY;
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType, PermissionFlagsBits, Collection } = require('discord.js');
require('../src/db').init(':memory:');
const aiadmin = require('../src/systems/aiadmin');
const server = require('../src/systems/aiadminServer');
const settings = require('../src/db/repositories/settings');
const M = require('./_mocks');

function world(gid) {
  const guild = M.makeGuild(); guild.id = gid; guild.ownerId = '1'; guild.name = 'UCHIHA CLAN';
  guild.memberCount = 4;
  const bot = M.makeMember(guild, M.makeUser('555', 'NEXORA'), 50); guild.members.me = bot;
  const staff = M.makeMember(guild, M.makeUser('2', 'mod'), 40); // permissions.has()=true => admin level
  const alice = M.makeMember(guild, M.makeUser('111111111111111111', 'alice'), 5);
  const bob = M.makeMember(guild, M.makeUser('222222222222222222', 'bob'), 5);
  const vip = M.makeRole(guild, 'VIP', 10);
  vip.editable = true; vip.managed = false;
  vip.setName = async (n) => { vip.name = n; }; vip.setColor = async () => {};
  vip.delete = async () => { guild.roles.cache.delete(vip.id); };
  alice.roles.cache.set(vip.id, vip); bob.roles.cache.set(vip.id, vip);
  guild.roles.everyone = { id: gid, name: '@everyone', managed: false, position: 0,
    permissions: { any: () => false, has: () => false } };
  guild.roles.cache.set(gid, guild.roles.everyone);

  const calls = [];
  const general = {
    id: 'ch-general', name: 'general', type: ChannelType.GuildText, parentId: null, position: 1,
    topic: null,
    messages: { fetch: async () => new Collection([
      ['m1', { id: 'm1', content: 'سلام يا شباب', createdTimestamp: Date.now() - 600_000,
        author: alice.user, member: alice, attachments: new Collection(), embeds: [] }],
      ['m2', { id: 'm2', content: 'مين يلعب فورتنايت الليلة؟', createdTimestamp: Date.now() - 300_000,
        author: bob.user, member: bob, attachments: new Collection(), embeds: [] }],
      ['m3', { id: 'm3', content: 'أنا جاهز الساعة ٩', createdTimestamp: Date.now() - 60_000,
        author: alice.user, member: alice, attachments: new Collection(), embeds: [] }],
    ]) },
    setName: async (n) => { calls.push('rename:' + n); general.name = n; },
    setTopic: async (t) => { calls.push('topic:' + t); general.topic = t; },
    delete: async () => { calls.push('delete-channel'); guild.channels.cache.delete(general.id); },
    permissionOverwrites: { edit: async (target, ow) => { calls.push('perms:' + target.id + ':' + JSON.stringify(ow)); } },
    permissionsFor: () => ({ has: () => true }),
  };
  const secret = {
    id: 'ch-secret', name: 'secret-room', type: ChannelType.GuildText, parentId: null, position: 2,
    messages: { fetch: async () => new Collection() },
    permissionsFor: () => ({ has: () => false }), // bot cannot view
  };
  const adminCh = { id: 'ch-admin', name: 'مساعد-الإدارة', type: ChannelType.GuildText, sendTyping: async () => {},
    send: async (m) => ({ id: 'sent-1', ...m }) };
  guild.channels = {
    cache: new Map([[general.id, general], [secret.id, secret], [adminCh.id, adminCh]]),
    create: async (opts) => {
      const c = { id: 'ch-new-' + guild.channels.cache.size, ...opts,
        setName: async (n) => { c.name = n; }, delete: async () => guild.channels.cache.delete(c.id) };
      guild.channels.cache.set(c.id, c); calls.push('create:' + opts.type + ':' + opts.name); return c;
    },
  };
  guild.roles.create = async (opts) => {
    const r = M.makeRole(guild, opts.name, 3); r.editable = true; r.managed = false;
    calls.push('role-create:' + opts.name); return r;
  };
  settings.set(gid, 'aiAdmin.channelId', adminCh.id);
  const replies = [];
  const msg = (content, member = staff, mentions = {}) => ({
    guild, channel: adminCh, author: member.user, member, content, system: false,
    client: { user: { id: '555' } },
    mentions: { users: mentions.users || new Map(), roles: mentions.roles || new Map(),
      channels: mentions.channels || new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  return { guild, staff, alice, bob, vip, general, secret, adminCh, calls, replies, msg };
}

test('role member count answered with the real number and names (the VIP complaint)', async () => {
  const w = world('g-srv-1');
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('كم عدد الأعضاء الذين لديهم رتبة VIP')), 'info');
  assert.match(w.replies.at(-1).content, /VIP/);
  assert.match(w.replies.at(-1).content, /\*\*2\*\*/);
  assert.match(w.replies.at(-1).content, /alice/);
  assert.match(w.replies.at(-1).content, /bob/);
  assert.doesNotMatch(w.replies.at(-1).content, /تحقق|Members|ما أقدر/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('كم عدد أعضاء السيرفر؟')), 'info');
  assert.match(w.replies.at(-1).content, /الأعضاء: \*\*4\*\*/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ايش الرتب اللي في السيرفر؟')), 'info');
  assert.match(w.replies.at(-1).content, /VIP.*2 عضو/);
});

test('read channel: «إيش قال فلان في قناة كذا قبل شوي» quotes with time; hidden channel refused', async () => {
  const w = world('g-srv-2');
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('ايش قال alice في قناة general قبل شوي؟')), 'info');
  const out = w.replies.at(-1).content;
  assert.match(out, /أنا جاهز الساعة ٩/);
  assert.match(out, /سلام يا شباب/);
  assert.doesNotMatch(out, /مين يلعب/, 'only the asked member quoted');
  assert.match(out, /<t:\d+:t>/, 'quoted with time');
  assert.strictEqual(await aiadmin.onMessage(w.msg('ايش آخر رسائل قناة secret-room؟')), 'info');
  assert.match(w.replies.at(-1).content, /مخفية عن البوت/);
});

test('server edits: create/rename/topic run directly; delete waits for text confirmation', async () => {
  const w = world('g-srv-3');
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('انشئ قناة اسمها clips')), 'executed');
  assert.ok(w.calls.includes('create:' + ChannelType.GuildText + ':clips'));
  assert.strictEqual(await aiadmin.onMessage(w.msg('غير اسم قناة general الى main-chat')), 'executed');
  assert.ok(w.calls.includes('rename:main-chat'));
  assert.strictEqual(await aiadmin.onMessage(w.msg('غير موضوع قناة main-chat الى قوانين الشات')), 'executed');
  assert.ok(w.calls.includes('topic:قوانين الشات'));
  // delete is dangerous: confirmation first, «نعم» executes the same plan
  assert.strictEqual(await aiadmin.onMessage(w.msg('احذف قناة main-chat')), 'confirm');
  assert.ok(!w.calls.includes('delete-channel'), 'nothing deleted before confirmation');
  assert.match(w.replies.at(-1).content, /تأكيد مطلوب.*حذف قناة #main-chat/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('نعم')), 'confirmed');
  assert.ok(w.calls.includes('delete-channel'));
  assert.match(w.replies.at(-1).content, /تم حذف قناة #main-chat/);
});

test('role create/rename and system toggle with confirmation; Administrator grant refused', async () => {
  const w = world('g-srv-4');
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('انشئ رتبة اسمها Champion')), 'executed');
  assert.ok(w.calls.includes('role-create:Champion'));
  assert.strictEqual(await aiadmin.onMessage(w.msg('غير اسم رتبة VIP الى VIP Plus')), 'executed');
  assert.strictEqual(w.vip.name, 'VIP Plus');
  assert.strictEqual(settings.get('g-srv-4').welcome.enabled, true);
  assert.strictEqual(await aiadmin.onMessage(w.msg('عطّل الترحيب')), 'confirm', 'system toggle needs confirmation');
  assert.strictEqual(settings.get('g-srv-4').welcome.enabled, true, 'not toggled before confirmation');
  assert.strictEqual(await aiadmin.onMessage(w.msg('تمام أكد')), 'confirmed');
  assert.strictEqual(settings.get('g-srv-4').welcome.enabled, false);
  // granting Administrator is refused even after confirmation
  assert.strictEqual(await aiadmin.onMessage(w.msg('اعط رتبة VIP Plus صلاحية ادمن')), 'confirm');
  assert.strictEqual(await aiadmin.onMessage(w.msg('نعم')), 'confirmed');
  assert.match(w.replies.at(-1).content, /ما أمنح صلاحية Administrator/);
});

test('edits are admin-only; info still works for mod; summary carries live numbers', async () => {
  const w = world('g-srv-5');
  aiadmin._reset();
  const mod = M.makeMember(w.guild, M.makeUser('333333333333333333', 'onlymod'), 20);
  mod.permissions = { has: (f) => f === PermissionFlagsBits.ManageMessages,
    any: (flags) => flags.includes(PermissionFlagsBits.ManageMessages) };
  assert.strictEqual(await aiadmin.onMessage(w.msg('كم عدد أعضاء رتبة VIP؟', mod)), 'info', 'mod can ask');
  assert.strictEqual(await aiadmin.onMessage(w.msg('انشئ قناة اسمها hack', mod)), 'executed');
  assert.match(w.replies.at(-1).content, /للإدارة العليا/, 'mod cannot edit the server');
  assert.ok(!w.calls.some((c) => c.includes('hack')));
  const summary = server.serverSummary(w.guild, settings.get('g-srv-5'));
  assert.match(summary, /الأعضاء: 4/);
  assert.match(summary, /VIP \(2\)/);
  assert.match(summary, /#general/);
  assert.match(summary, /لا تطلب من الآدمن التحقق يدويًا/);
});

test('member info, tickets, tournaments, settings answered from DB/settings', async () => {
  const w = world('g-srv-6');
  const repos = require('../src/db/repositories');
  repos.members.addCoins('g-srv-6', w.alice.id, 250);
  repos.moderation.addWarn('g-srv-6', w.alice.id, w.staff.id, 'سب');
  repos.tickets.create('g-srv-6', 'ch-t1', w.bob.id, 'support', 'مساعدة');
  repos.tournaments.create('g-srv-6', { name: 'كأس فورتنايت', game: 'fortnite', maxPlayers: 16, channelId: 'ch-general', createdBy: w.staff.id });
  aiadmin._reset();
  const mention = { users: new Map([[w.alice.id, w.alice.user]]) };
  assert.strictEqual(await aiadmin.onMessage(w.msg('معلومات العضو <@' + w.alice.id + '>', w.staff, mention)), 'info');
  assert.match(w.replies.at(-1).content, /النقاط: 250/);
  assert.match(w.replies.at(-1).content, /تحذيرات: 1/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('كم تذكرة مفتوحة؟')), 'info');
  assert.match(w.replies.at(-1).content, /مفتوحة \*\*1\*\*/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ايش آخر البطولات؟')), 'info');
  assert.match(w.replies.at(-1).content, /كأس فورتنايت/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ايش إعدادات البوت الحالية؟')), 'info');
  assert.match(w.replies.at(-1).content, /إعدادات البوت الحالية/);
});

test('daily report, search history, inactive suggestions, health, goals', async () => {
  const w = world('g-srv-7');
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('تقرير اليوم')), 'info');
  assert.match(w.replies.at(-1).content, /تقرير الإدارة اليومي/);
  assert.match(w.replies.at(-1).content, /تذاكر مفتوحة/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('مين قال «فورتنايت»؟')), 'info');
  assert.match(w.replies.at(-1).content, /bob.*فورتنايت|فورتنايت/);
  assert.match(w.replies.at(-1).content, /#general/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('مين الأعضاء الخاملين من 30 يوم؟')), 'info');
  assert.match(w.replies.at(-1).content, /خامل|صاحي/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('صحة السيرفر')), 'info');
  assert.match(w.replies.at(-1).content, /تحليل صحة/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ضيف هدف: نوصل 100 عضو')), 'executed');
  assert.match(w.replies.at(-1).content, /أهداف/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('تقدم الهدف 40')), 'executed');
  assert.match(w.replies.at(-1).content, /40% \(40\/100\)/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('أهداف السيرفر')), 'info');
  assert.match(w.replies.at(-1).content, /نوصل 100 عضو/);
});

test('tournament by voice with confirmation, poll, reminder, scheduled post, backup', async () => {
  const w = world('g-srv-8');
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('انشئ بطولة فورتنايت اسمها كأس الجمعة 16 لاعب')), 'confirm');
  assert.match(w.replies.at(-1).content, /تأكيد مطلوب.*بطولة/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('نعم')), 'confirmed');
  assert.match(w.replies.at(-1).content, /تم إنشاء بطولة/);
  const tours = require('../src/db/repositories').tournaments.list('g-srv-8');
  assert.strictEqual(tours.length, 1);
  assert.strictEqual(tours[0].game, 'fortnite');
  assert.strictEqual(await aiadmin.onMessage(w.msg('استطلاع: أفضل لعبة؟ فورتنايت، فري فاير، GTA')), 'executed');
  assert.match(w.replies.at(-1).content, /تم نشر الاستطلاع/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ذكرني بعد ساعة بمراجعة التذاكر')), 'executed');
  assert.match(w.replies.at(-1).content, /ح أذكّر الإدارة/);
  assert.strictEqual(settings.get('g-srv-8').aiAdmin.reminders.length, 1);
  assert.strictEqual(await aiadmin.onMessage(w.msg('جدول منشور في قناة general بعد ساعتين: بطولة الليلة الساعة 9')), 'executed');
  assert.strictEqual(settings.get('g-srv-8').aiAdmin.announcements.length, 1);
  assert.strictEqual(await aiadmin.onMessage(w.msg('اعمل نسخة احتياطية')), 'executed');
  assert.match(w.replies.at(-1).content, /تم إنشاء نسخة احتياطية/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('استعيد النسخة الاحتياطية')), 'confirm');
  assert.strictEqual(await aiadmin.onMessage(w.msg('إلغاء')), 'cancelled');
});

test('clone channel settings with confirmation; summarize/translate fall back without provider', async () => {
  const w = world('g-srv-9');
  const other = { id: 'ch-other', name: 'clips', type: ChannelType.GuildText, parentId: null,
    setTopic: async (t) => { other.topic = t; },
    permissionOverwrites: { set: async (ows) => { other.ows = ows; } },
    messages: { fetch: async () => new Collection() }, permissionsFor: () => ({ has: () => true }) };
  w.general.topic = 'قوانين الشات';
  w.general.permissionOverwrites.cache = new Map([['g-srv-9', { id: 'g-srv-9', allow: [], deny: [] }]]);
  w.guild.channels.cache.set(other.id, other);
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('انسخ إعدادات قناة general الى قناة clips')), 'confirm');
  assert.strictEqual(await aiadmin.onMessage(w.msg('نعم')), 'confirmed');
  assert.strictEqual(other.topic, 'قوانين الشات');
  assert.strictEqual(await aiadmin.onMessage(w.msg('لخص قناة general اليوم')), 'info');
  assert.match(w.replies.at(-1).content, /general/);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ترجم الى الانجليزية: «أهلًا بالجميع»')), 'info');
  assert.match(w.replies.at(-1).content, /الترجمة غير متاحة|Translation/);
});

test('announcement draft needs approval before publishing; alt signals alert-only', async () => {
  const w = world('g-srv-10');
  const sent = [];
  w.general.send = async (m) => { sent.push(m); return { id: 'ann-1' }; };
  aiadmin._reset();
  assert.strictEqual(await aiadmin.onMessage(w.msg('صيغ إعلان عن بطولة فورتنايت الليلة وانشره في قناة general')), 'confirm');
  assert.match(w.replies.at(-1).content, /نشر هذا الإعلان في #general/);
  assert.deepStrictEqual(sent, [], 'nothing published before approval');
  assert.strictEqual(await aiadmin.onMessage(w.msg('تمام أكد')), 'confirmed');
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0].content, /بطولة فورتنايت/);
  // alt detection: new account + same avatar as alice
  const alt = M.makeMember(w.guild, { ...M.makeUser('444444444444444444', 'alice2'),
    avatar: 'same-hash', createdTimestamp: Date.now() - 3600_000 }, 1);
  w.alice.user.avatar = 'same-hash';
  const signals = server.altSignals(w.guild, alt);
  assert.ok(signals.some((x) => x.includes('نفس صورة')));
  assert.ok(signals.some((x) => x.includes('أقل من يوم')));
});

test('tick posts morning report once and fires due reminders', async () => {
  const w = world('g-srv-11');
  const sent = [];
  w.adminCh.send = async (m) => { sent.push(m.content); return { id: 'x' }; };
  const morning = new Date(); morning.setHours(10, 0, 0, 0);
  settings.set('g-srv-11', 'aiAdmin.reminders', [{ text: 'راجع التذاكر', at: morning.getTime() - 1000, by: '2' }]);
  const client = { guilds: { cache: new Map([['g-srv-11', w.guild]]) } };
  await server.tick(client, morning);
  assert.ok(sent.some((c) => c.includes('تقرير الإدارة اليومي')), 'morning report posted');
  assert.ok(sent.some((c) => c.includes('تذكير للإدارة')), 'reminder fired');
  const before = sent.length;
  await server.tick(client, morning);
  assert.strictEqual(sent.length, before, 'report not repeated same day, reminder cleared');
});
