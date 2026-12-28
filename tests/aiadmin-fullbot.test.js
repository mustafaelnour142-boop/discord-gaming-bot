'use strict';
/** «مساعد الإدارة = البوت نفسه»: full-bot capabilities by natural language. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY;
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType, Collection } = require('discord.js');
require('../src/db').init(':memory:');
const aiadmin = require('../src/systems/aiadmin');
const bot = require('../src/systems/aiadminBot');
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const defaults = require('../src/config/defaults');
const { buildSchema, validatePatch } = require('../src/dashboard/schema');
const M = require('./_mocks');

let seq = 0;
function world() {
  const gid = 'fullbot-' + (++seq);
  const guild = M.makeGuild(); guild.id = gid; guild.ownerId = '1'; guild.name = 'UCHIHA CLAN';
  const botMember = M.makeMember(guild, M.makeUser('555', 'NEXORA'), 50); guild.members.me = botMember;
  const staff = M.makeMember(guild, M.makeUser('2', 'mod'), 40);
  const alice = M.makeMember(guild, M.makeUser('111111111111111111', 'alice'), 5);
  const bob = M.makeMember(guild, M.makeUser('222222222222222222', 'bob'), 5);
  const vipRole = M.makeRole(guild, 'VIP', 10); vipRole.managed = false; vipRole.editable = true;
  guild.roles.everyone = { id: gid, name: '@everyone', managed: false, position: 0,
    permissions: { any: () => false, has: () => false } };
  guild.roles.cache.set(gid, guild.roles.everyone);
  const sent = []; const dms = [];
  alice.user.send = async (m) => { dms.push(m); return m; };
  alice.setNickname = async (n) => { alice.nickname = n; alice.displayName = n || 'alice'; };
  const general = {
    id: 'ch-general-' + seq, name: 'general', type: ChannelType.GuildText, guild,
    isTextBased: () => true, rateLimit: null,
    setRateLimitPerUser: async (n) => { general.rateLimit = n; },
    send: async (m) => { sent.push(m); return { id: 'sent-' + sent.length, ...m }; },
    messages: { fetch: async () => new Collection([['m1', { id: 'm1', content: 'سلام', author: alice.user, pin: async () => { general.pinned = true; } }]]),
      fetchPinned: async () => new Collection(general.pinned ? [['m1', { id: 'm1', unpin: async () => { general.pinned = false; } }]] : []) },
    permissionOverwrites: { edit: async () => {}, delete: async () => {} },
    permissionsFor: () => ({ has: () => true }),
  };
  const voice = {
    id: 'ch-voice-' + seq, name: 'روم-اللعب', type: ChannelType.GuildVoice, guild,
    members: new Collection(), limit: null, overwrites: [],
    setUserLimit: async (n) => { voice.limit = n; },
    permissionOverwrites: { edit: async (t, ow) => { voice.overwrites.push(ow); } },
  };
  const adminCh = { id: 'ch-admin-' + seq, name: 'مساعد-الإدارة', type: ChannelType.GuildText, sendTyping: async () => {},
    send: async (m) => ({ id: 'sent-a', ...m }) };
  guild.channels.cache.set(general.id, general);
  guild.channels.cache.set(voice.id, voice);
  guild.channels.cache.set(adminCh.id, adminCh);
  guild.channels.create = async (opts) => {
    const c = { id: 'ch-new-' + guild.channels.cache.size + '-' + seq, ...opts, guild,
      isTextBased: () => opts.type === ChannelType.GuildText,
      send: async (m) => ({ id: 'sent-c', ...m }),
      permissionOverwrites: { edit: async () => {} }, delete: async () => guild.channels.cache.delete(c.id) };
    guild.channels.cache.set(c.id, c); return c;
  };
  guild.roles.create = async (opts) => { const r = M.makeRole(guild, opts.name, 3); r.managed = false; r.editable = true; return r; };
  guild.client = { guilds: { cache: new Map([[gid, guild]]) }, user: botMember.user, ws: { ping: 42 } };
  settings.set(gid, 'aiAdmin.channelId', adminCh.id);
  const replies = [];
  const say = async (text, member = staff, extra = {}) => {
    replies.length = 0;
    const status = await aiadmin.onMessage({
      guild, channel: adminCh, author: member.user, member, content: text, system: false,
      client: guild.client,
      mentions: { users: new Map((extra.mentionedIds || []).map((id) => [id, {}])),
        roles: new Map((extra.mentionedRoleIds || []).map((id) => [id, {}])),
        channels: new Map((extra.mentionedChannelIds || []).map((id) => [id, {}])) },
      reply: async (m) => { replies.push(m); return m; },
    });
    return { status, reply: replies.at(-1)?.content || '', components: replies.at(-1)?.components };
  };
  return { gid, guild, staff, alice, bob, vipRole, general, voice, adminCh, sent, dms, say };
}

test('dashboard switch aiAdmin.fullBot defaults on, validates, and gates server-side', async () => {
  assert.strictEqual(defaults.aiAdmin.fullBot, true);
  const schema = buildSchema([]);
  assert.deepStrictEqual(validatePatch({ 'aiAdmin.fullBot': false }, schema, {}), [['aiAdmin.fullBot', false]]);
  const w = world();
  repo.members.addCoins(w.gid, w.alice.id, 300);
  let r = await w.say('رصيد <@' + w.alice.id + '>');
  assert.match(r.reply, /300/);
  settings.set(w.gid, 'aiAdmin.fullBot', false);
  r = await w.say('رصيد <@' + w.alice.id + '>');
  assert.match(r.reply, /قدرات البوت الكاملة.*مقفولة/);
  // basic moderation still works while fullBot is off
  r = await w.say('احذف 5 رسائل');
  assert.ok(!/مقفولة/.test(r.reply));
});

test('non-staff are refused and nothing runs', async () => {
  const w = world();
  w.alice.permissions = { has: () => false, any: () => false };
  const r = await w.say('اخصم من <@' + w.bob.id + '> 100 عملة', w.alice);
  assert.strictEqual(r.status, 'ignored');
  assert.strictEqual(repo.members.get(w.gid, w.bob.id).coins, 0);
});

test('economy: balance, deduct, big deduct confirms, shop, VIP, inventory, daily', async () => {
  const w = world();
  repo.members.addCoins(w.gid, w.alice.id, 500);
  let r = await w.say('اخصم من <@' + w.alice.id + '> 200 عملة');
  assert.match(r.reply, /300/);
  r = await w.say('اخصم من <@' + w.alice.id + '> 99999 عملة');
  assert.strictEqual(r.status, 'confirm');
  assert.strictEqual(repo.members.get(w.gid, w.alice.id).coins, 300);
  r = await w.say('تمام');
  assert.match(r.reply, /رصيده الآن 0/);
  r = await w.say('أضف للمتجر: رتبة ذهبية بسعر 100');
  assert.match(r.reply, /أضفت للمتجر/);
  r = await w.say('المتجر');
  assert.match(r.reply, /رتبة ذهبية/);
  r = await w.say('امنح <@' + w.alice.id + '> VIP ذهبي 30 يوم');
  assert.match(r.reply, /VIP \*\*gold\*\*/);
  assert.strictEqual(repo.members.get(w.gid, w.alice.id).vip_tier, 'gold');
  r = await w.say('حالة VIP <@' + w.alice.id + '>');
  assert.match(r.reply, /gold/);
  r = await w.say('اسحب VIP من <@' + w.alice.id + '>');
  assert.strictEqual(r.status, 'confirm');
  r = await w.say('نعم');
  assert.strictEqual(repo.members.get(w.gid, w.alice.id).vip_tier, null);
  r = await w.say('استلم اليومي');
  assert.match(r.reply, /اليومي/);
});

test('levels/profile/leaderboard: XP grant uses leveling path', async () => {
  const w = world();
  let r = await w.say('اعطي <@' + w.alice.id + '> 500 XP');
  assert.match(r.reply, /500 XP/);
  assert.ok(repo.members.get(w.gid, w.alice.id).xp >= 500);
  r = await w.say('بروفايل <@' + w.alice.id + '>');
  assert.match(r.reply, /مستوى/);
  r = await w.say('الصدارة');
  assert.match(r.reply, /alice|111111111111111111/);
});

test('giveaways, events, quests, challenges', async () => {
  const w = world();
  let r = await w.say('ابدأ سحب على نيترو لمدة ساعتين');
  assert.match(r.reply, /بدأت سحب/);
  assert.strictEqual(repo.giveaways.active(w.gid).length, 1);
  r = await w.say('قائمة السحوبات النشطة');
  assert.match(r.reply, /نيترو/);
  r = await w.say('اعمل فعالية اسمها بطولة الليلة بعد ساعتين');
  assert.match(r.reply, /أنشأت فعالية/);
  r = await w.say('قائمة الفعاليات');
  assert.match(r.reply, /بطولة الليلة/);
  r = await w.say('مهام <@' + w.alice.id + '>');
  assert.match(r.reply, /مهام/);
  r = await w.say('أضف تحدي يومي: العب مباريات مكافأة 100 هدف 3');
  assert.match(r.reply, /أضفت تحدي/);
  assert.strictEqual(repo.challenges.listCustom(w.gid, 'daily').length, 1);
});

test('clans and LFG and matches', async () => {
  const w = world();
  const clanId = repo.clans.create(w.gid, { name: 'الذئاب', tag: 'WLF', game: 'fortnite', leaderId: w.bob.id });
  let r = await w.say('قائمة الكلانات');
  assert.match(r.reply, /الذئاب/);
  r = await w.say('ضم <@' + w.alice.id + '> لكلان الذئاب');
  assert.match(r.reply, /ضميت/);
  assert.strictEqual(repo.clans.memberClan(w.gid, w.alice.id).id, clanId);
  r = await w.say('انشئ منشور LFG فورت نايت 4 لاعبين');
  assert.match(r.reply, /LFG/);
  assert.strictEqual(repo.lfg.open(w.gid).length, 1);
  r = await w.say('سجل مباراة <@' + w.alice.id + '> ضد <@' + w.bob.id + '> النتيجة 3-1');
  assert.strictEqual(r.status, 'confirm');
  r = await w.say('تمام');
  assert.match(r.reply, /سجلت مباراة/);
  assert.strictEqual(repo.members.get(w.gid, w.alice.id).wins, 1);
});

test('tickets, verification, autoresponders, sticky, counters, starboard', async () => {
  const w = world();
  let r = await w.say('إحصائيات التذاكر');
  assert.match(r.reply, /التذاكر/);
  r = await w.say('انشر لوحة التذاكر في قناة general');
  assert.match(r.reply, /لوحة التذاكر/);
  r = await w.say('إعداد التحقق برتبة <@&' + w.vipRole.id + '>', w.staff, { mentionedRoleIds: [w.vipRole.id] });
  assert.match(r.reply, /ضبطت التحقق/);
  r = await w.say('وافق على تحقق <@' + w.alice.id + '>');
  assert.match(r.reply, /وثقت/);
  assert.ok(w.alice.roles.cache.has(w.vipRole.id));
  r = await w.say('أضف رد تلقائي: «سلام => وعليكم السلام»');
  assert.match(r.reply, /أضفت القاعدة/);
  r = await w.say('قائمة الردود التلقائية');
  assert.match(r.reply, /سلام/);
  r = await w.say('حط رسالة لاصقة في قناة general: «القوانين فوق»');
  assert.match(r.reply, /لاصقة/);
  r = await w.say('إعداد الستار بورد في قناة general حد 3');
  assert.match(r.reply, /ستار بورد/);
  assert.strictEqual(settings.get(w.gid).starboard.threshold, 3);
});

test('template list/apply confirms, summary, voice-ai status, streams list, news shape', async () => {
  const w = world();
  let r = await w.say('اعرض قوالب السيرفر');
  assert.match(r.reply, /قوالب/);
  r = await w.say('طبق قالب قيمنق');
  assert.strictEqual(r.status, 'confirm');
  r = await w.say('إلغاء');
  assert.match(r.reply, /إلغاء/);
  r = await w.say('حالة الصوت المباشر');
  assert.match(r.reply, /الصوت المباشر/);
  r = await w.say('قائمة صناع المحتوى');
  assert.match(r.reply, /صناع محتوى/);
});

test('moderation extras: unban, mute/unmute, slowmode, pin, nickname, voice move/disconnect', async () => {
  const w = world();
  w.guild.bans = { fetch: async (id) => (id === '999999999999999999' ? { user: { id, tag: 'bad#1' } } : null) };
  let unbanned = null;
  w.guild.members.unban = async (id) => { unbanned = id; };
  let r = await w.say('فك حظر 999999999999999999');
  assert.match(r.reply, /فكيت حظر/);
  assert.strictEqual(unbanned, '999999999999999999');
  r = await w.say('حط سلو مود 10 ثواني في قناة general');
  assert.strictEqual(w.general.rateLimit, 10);
  r = await w.say('ثبت آخر رسالة في قناة general');
  assert.strictEqual(w.general.pinned, true);
  r = await w.say('غير لقب <@' + w.alice.id + '> إلى «الأسطورة»');
  assert.strictEqual(w.alice.nickname, 'الأسطورة');
  w.alice.voice.channel = w.voice;
  let movedTo = 'unset';
  w.alice.voice.setChannel = async (ch) => { movedTo = ch; w.alice.voice.channel = ch; };
  r = await w.say('افصل <@' + w.alice.id + '> من الصوت');
  assert.strictEqual(movedTo, null);
});

test('send message and single DM confirm; bulk DM refused outright', async () => {
  const w = world();
  let r = await w.say('ابعت DM لكل الأعضاء: سلام');
  assert.match(r.reply, /جماعي ممنوع/);
  assert.strictEqual(w.dms.length, 0);
  r = await w.say('ابعت DM لـ <@' + w.alice.id + '>: أهلًا بيك');
  assert.strictEqual(r.status, 'confirm');
  assert.strictEqual(w.dms.length, 0);
  r = await w.say('نعم');
  assert.strictEqual(w.dms.length, 1);
  r = await w.say('ابعت في قناة general: مرحبا بالجميع');
  assert.strictEqual(r.status, 'confirm');
  r = await w.say('تمام');
  assert.ok(w.sent.some((m) => String(m.content).includes('مرحبا بالجميع')));
});

test('birthdays, afk, invites, achievements, reports, fun, capabilities', async () => {
  const w = world();
  let r = await w.say('سجل عيد ميلاد <@' + w.alice.id + '> 16/11');
  assert.match(r.reply, /16\/11/);
  r = await w.say('قائمة أعياد الميلاد');
  assert.match(r.reply, /alice|111111111111111111/);
  r = await w.say('حطني AFK: راجع بعد ساعة');
  assert.match(r.reply, /AFK/);
  r = await w.say('مين AFK؟ قائمة AFK');
  assert.match(r.reply, /AFK/);
  r = await w.say('دعوات <@' + w.alice.id + '>');
  assert.match(r.reply, /دعوات/);
  r = await w.say('إنجازات <@' + w.alice.id + '>');
  assert.match(r.reply, /إنجازات/);
  repo.moderation.addReport({ guildId: w.gid, reporterId: w.bob.id, targetId: w.alice.id, reason: 'سبام', evidence: null });
  r = await w.say('البلاغات المعلقة');
  assert.match(r.reply, /سبام/);
  r = await w.say('نكته');
  assert.ok(r.reply.length > 5);
  r = await w.say('ايش تقدر تعمل؟');
  assert.match(r.reply, /البوت نفسه/);
});

test('parse coverage: every promised group parses to a bot plan', () => {
  const w = world();
  const cases = {
    balance: 'رصيد <@' + w.alice.id + '>', shop_list: 'المتجر', gw_list: 'قائمة السحوبات النشطة',
    event_list: 'قائمة الفعاليات', quests_view: 'مهام <@' + w.alice.id + '>', clan_list: 'قائمة الكلانات',
    lfg_list: 'منشورات LFG', leaderboard: 'الصدارة', ticket_stats: 'إحصائيات التذاكر',
    verify_panel: 'انشر لوحة التحقق', autoresp_list: 'قائمة الردود التلقائية',
    counters_setup: 'إعداد العدادات', starboard_setup: 'إعداد الستار بورد في قناة general',
    template_list: 'اعرض قوالب السيرفر', summary_now: 'انشر الملخص الأسبوعي',
    voiceai_status: 'حالة الصوت المباشر', streams_list: 'قائمة صناع المحتوى',
    birthday_list: 'قائمة أعياد الميلاد', invites_top: 'صدارة الدعوات',
    achievements_view: 'إنجازات <@' + w.alice.id + '>', reports_list: 'البلاغات المعلقة',
    unmute: 'فك ميوت <@' + w.alice.id + '>', slowmode: 'حط سلو مود 5 ثواني',
  };
  for (const [action, text] of Object.entries(cases)) {
    const p = bot.parseBot(text, w.guild, {});
    assert.ok(p, text + ' did not parse');
    assert.strictEqual(p.action, action, text);
  }
  // existing moderation still belongs to the old parser, not stolen
  assert.strictEqual(bot.parseBot('اعطِ باند لـ <@' + w.alice.id + '>', w.guild, {}), null);
});
