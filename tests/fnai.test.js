'use strict';
/** AI Fortnite helper: triggers, limits, channels, live-data grounding, server knowledge, Gemini request shape + search fallback. Offline (fetch is stubbed). */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, ChannelType, PermissionFlagsBits } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const ai = require('../src/systems/fnai');
const server = require('../src/systems/fnaiServer');
const api = require('../src/systems/fortniteApi');
const cmd = require('../src/commands/gaming/fnai');
const { loadCommands } = require('../src/handlers/loader');

const BOT = '555';
const noPerms = { has: () => false, any: () => false };

function world() {
  const guild = M.makeGuild(); guild.name = 'TEAM FALCONS'; guild.ownerId = '1'; guild.memberCount = 42;
  const owner = M.makeMember(guild, M.makeUser('1', 'Boss')); owner.permissions = noPerms;
  const chat = M.makeChannel(guild, 'general'); chat.topic = 'دردشة عامة';
  const aiCh = M.makeChannel(guild, 'ask-bot');
  settings.set(guild.id, 'fnai.channelId', aiCh.id); // dedicated AI channel
  settings.set(guild.id, 'fnai.rag.embeddings', false); // RAG keyword-only here (embedding calls would hit the Gemini stub); embeddings are tested in ai.test.js
  const fn = M.makeChannel(guild, 'fortnite'); fn.topic = 'كل شي عن فورتنايت';
  const secret = M.makeChannel(guild, 'staff-only'); secret.permissionsFor = () => ({ has: () => false });
  const voice = M.makeChannel(guild, 'Squad', ChannelType.GuildVoice);
  const rules = M.makeChannel(guild, 'القوانين');
  const rm = M.makeMessage(rules, 'ممنوع السب والشتم. احترم الجميع.'); rm.createdTimestamp = 1;
  let rulesFetches = 0;
  rules.messages = { fetch: async () => { rulesFetches++; return new Collection([[rm.id, rm]]); } };
  const admin = M.makeRole(guild, 'Admin', 10); admin.permissions = { has: (f) => f === PermissionFlagsBits.Administrator };
  admin.members.set('1', owner);
  M.makeRole(guild, 'Falcon', 5);
  const client = M.makeClient(new Collection(loadCommands()));
  client.user = { id: BOT };
  const member = (id, flags = false) => { const m = M.makeMember(guild, M.makeUser(id, 'u' + id)); m.permissions = noPerms; return m; };
  /** a discord.js-like message (default: plain text inside the AI channel, no mention) */
  const msg = ({ content = 'وين أنزل؟', channel = aiCh, mention = false, author = member('10'), reply = false, extra = {} } = {}) => {
    const sent = []; const reacted = [];
    const m = {
      id: 'm' + Math.random(), guild, channel, author: author.user, member: author, content, webhookId: null, system: false, reference: null,
      mentions: { everyone: false, users: new Collection(mention ? [[BOT, { id: BOT }]] : []), roles: new Collection(), repliedUser: reply ? { id: BOT } : null },
      reply: async (p) => { sent.push(p); return {}; }, react: async (e) => { reacted.push(e); }, fetchReference: async () => null, sent, reacted, ...extra,
    };
    channel.sendTyping = async () => {};
    return m;
  };
  return { guild, aiCh, chat, fn, secret, voice, rules, client, member, msg, owner, rulesFetches: () => rulesFetches };
}

const realFetch = global.fetch;
function stubGemini(handler) {
  const calls = [];
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
      const body = JSON.parse(opts.body); calls.push({ url: String(url), headers: opts.headers, body });
      const r = await handler(calls.length, body, String(url));
      return { ok: r.status === undefined || r.status < 400, status: r.status || 200, json: async () => r.json };
    }
    return realFetch(url, opts);
  };
  return calls;
}
const okJson = (text, extra = {}) => ({ json: { candidates: [{ content: { parts: [{ text }] }, ...extra }] } });
function stubFortnite() {
  api.build = async () => '++Fortnite+Release-99.01-CL-1';
  api.news = async () => [{ title: 'NEW UPDATE', body: 'Big changes' }];
  api.shop = async () => ({ date: '2026-12-15T00:00:00Z', hash: 'h', entries: [{ offerId: 'o1', finalPrice: 1500, regularPrice: 1500, brItems: [{ name: 'Falcon Skin', rarity: { value: 'epic' }, type: { displayValue: 'Outfit' }, images: {}, id: 'x1' }], layout: { name: 'Featured' } }] });
  api.stats = async (name) => ({ account: { name }, stats: { all: { overall: { wins: 100, kills: 2000, matches: 800, kd: 2.857, winRate: 12.5 } } } });
}
function reset() { ai._reset(); server.invalidate(); delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_SEARCH; delete process.env.GEMINI_MODEL; }

test('isTrigger: mention or reply yes; bots, webhooks, @everyone, plain messages no', () => {
  reset(); const w = world();
  assert.ok(ai.isTrigger(w.msg({ mention: true }), w.client));
  assert.ok(ai.isTrigger(w.msg({ mention: false, reply: true }), w.client));
  assert.ok(!ai.isTrigger(w.msg({ mention: false }), w.client));
  const bot = w.member('20'); bot.user.bot = true;
  assert.ok(!ai.isTrigger(w.msg({ author: bot }), w.client));
  assert.ok(!ai.isTrigger(w.msg({ extra: { webhookId: '1' } }), w.client));
  assert.ok(!ai.isTrigger(w.msg({ content: '@everyone <@' + BOT + '> hi' }), w.client));
  assert.ok(!ai.isTrigger(w.msg({ extra: { mentions: { everyone: true, users: new Collection([[BOT, {}]]), roles: new Collection(), repliedUser: null } } }), w.client));
});

test('cleanQuestion strips the bot mention', () => {
  assert.strictEqual(ai.cleanQuestion('<@555> وين أنزل؟', BOT), 'وين أنزل؟');
  assert.strictEqual(ai.cleanQuestion('<@!555>', BOT), '');
  assert.ok(ai.cleanQuestion('x'.repeat(5000), BOT).length <= 700);
});

test('extractPlayerName finds a name in Arabic and English stats questions', () => {
  assert.strictEqual(ai.extractPlayerName('what are the stats of Ninja?'), 'Ninja');
  assert.strictEqual(ai.extractPlayerName('احصائيات Ninja_99 كم؟'), 'Ninja_99');
  assert.strictEqual(ai.extractPlayerName('ستاتس "Ali Falcon" وين؟'), 'Ali Falcon');
  assert.strictEqual(ai.extractPlayerName('Ninja stats please'), 'Ninja');
  assert.strictEqual(ai.extractPlayerName('وين أنزل بالماب؟'), null);
  assert.strictEqual(ai.extractPlayerName('give me stats'), null);
});

test('limitReply caps at 1200 chars and defuses @everyone', () => {
  const long = ('جملة قصيرة. ').repeat(400);
  assert.ok(ai.limitReply(long).length <= 1200);
  assert.ok(!/@everyone/.test(ai.limitReply('hi @everyone and @here')));
  assert.strictEqual(ai.limitReply('short'), 'short');
});

test('limits: cooldown, per-user daily cap, server cap, staff exempt, new day resets', () => {
  reset(); const w = world(); const g = w.guild.id; const t0 = Date.parse('2026-12-15T10:00:00Z');
  assert.ok(ai.checkLimits({ guildId: g, userId: 'a', now: t0 }).ok);
  ai.consume({ guildId: g, userId: 'a', now: t0 });
  assert.deepStrictEqual(ai.checkLimits({ guildId: g, userId: 'a', now: t0 + 5000 }).reason, 'cooldown');
  assert.ok(ai.checkLimits({ guildId: g, userId: 'a', now: t0 + 21_000 }).ok);
  assert.ok(ai.checkLimits({ guildId: g, userId: 'a', staff: true, now: t0 + 1000 }).ok);
  settings.set(g, 'fnai.userDaily', 3);
  ai.consume({ guildId: g, userId: 'a', now: t0 + 30_000 }); ai.consume({ guildId: g, userId: 'a', now: t0 + 60_000 });
  assert.strictEqual(ai.checkLimits({ guildId: g, userId: 'a', now: t0 + 90_000 }).reason, 'userCap');
  assert.ok(ai.checkLimits({ guildId: g, userId: 'a', staff: true, now: t0 + 90_000 }).ok);
  assert.ok(ai.checkLimits({ guildId: g, userId: 'a', now: t0 + 86_400_000 }).ok, 'next day');
  settings.set(g, 'fnai.guildDaily', 10); settings.set(g, 'fnai.userDaily', 50);
  for (let i = 0; i < 7; i++) ai.consume({ guildId: g, userId: 'u' + i, now: t0 + 100_000 });
  assert.strictEqual(ai.checkLimits({ guildId: g, userId: 'zz', now: t0 + 200_000 }).reason, 'guildCap');
  settings.set(g, 'fnai.guildDaily', 300);
});

test('dedicated channel: inAiChannel is the AI channel or a thread in it, nothing else', () => {
  reset(); const w = world(); const cfg = settings.get(w.guild.id).fnai;
  assert.ok(ai.inAiChannel(cfg, w.aiCh));
  assert.ok(!ai.inAiChannel(cfg, w.chat));
  assert.ok(ai.inAiChannel(cfg, { id: 't1', type: ChannelType.PublicThread, parentId: w.aiCh.id }));
  assert.ok(!ai.inAiChannel(cfg, w.voice));
  assert.ok(!ai.inAiChannel({ channelId: null }, w.aiCh));
});

test('AI channel: EVERY member message is answered, no mention needed; bots, webhooks, @everyone and empty messages are not', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k'; process.env.GEMINI_SEARCH = 'off';
  const w = world(); const calls = stubGemini(() => okJson('جواب'));
  const m = w.msg({ content: 'وين أنزل اليوم؟' });
  assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0].body.contents.at(-1).parts[0].text, 'وين أنزل اليوم؟');
  assert.strictEqual(m.sent[0].content, 'جواب');
  const bot = w.member('20'); bot.user.bot = true;
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ author: bot })), 'ignored');
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ extra: { webhookId: '5' } })), 'ignored');
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ content: '@everyone سؤال' })), 'ignored');
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ content: '', author: w.member('21') })), 'empty');
  assert.strictEqual(calls.length, 1);
  settings.set(w.guild.id, 'fnai.enabled', false);
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ author: w.member('22') })), 'disabled');
  settings.set(w.guild.id, 'fnai.enabled', true);
  global.fetch = realFetch;
});

test('other channels: mentions/replies get ONE pointer to the AI channel per 10 min per member, plain messages are ignored, no AI call', async () => {
  reset(); process.env.GEMINI_API_KEY = 'k';
  const w = world(); const g = w.guild.id; const calls = stubGemini(() => okJson('x'));
  const a = w.member('30');
  const m1 = w.msg({ channel: w.chat, mention: true, content: '<@' + BOT + '> وين أنزل؟', author: a });
  assert.strictEqual(await ai.handleMessage(w.client, m1), 'pointer');
  assert.match(m1.sent[0].content, new RegExp('اسألني.*<#' + w.aiCh.id + '>'));
  assert.deepStrictEqual(m1.sent[0].allowedMentions.parse, []);
  const m2 = w.msg({ channel: w.fn, mention: false, reply: true, author: a });
  assert.strictEqual(await ai.handleMessage(w.client, m2), 'pointer-cooldown'); assert.strictEqual(m2.sent.length, 0);
  const m3 = w.msg({ channel: w.chat, mention: true, author: w.member('31') });
  assert.strictEqual(await ai.handleMessage(w.client, m3), 'pointer', 'another member gets their own pointer');
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ channel: w.chat, mention: false, content: 'كلام عادي' })), 'ignored');
  assert.strictEqual(calls.length, 0);
  settings.set(g, 'fnai.channelId', null);
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ channel: w.chat, mention: true, author: w.member('32') })), 'no-channel');
  assert.strictEqual(await ai.handleMessage(w.client, w.msg({ author: w.member('33') })), 'no-channel');
  global.fetch = realFetch;
});

test('no GEMINI_API_KEY: no AI call, ONE short Arabic setup note (rate limited)', async () => {
  reset(); const w = world(); const calls = stubGemini(() => okJson('x'));
  const m1 = w.msg();
  assert.strictEqual(await ai.handleMessage(w.client, m1), 'needs-setup');
  assert.match(m1.sent[0].content, /GEMINI_API_KEY/);
  assert.deepStrictEqual(m1.sent[0].allowedMentions.parse, []);
  const m2 = w.msg(); assert.strictEqual(await ai.handleMessage(w.client, m2), 'off'); assert.strictEqual(m2.sent.length, 0);
  assert.strictEqual(calls.length, 0);
  global.fetch = realFetch;
});

test('answer: Gemini gets live shop prices + news + build + server knowledge + search tool; key in header; reply capped', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'test-key-123';
  const w = world(); settings.set(w.guild.id, 'fnpack.channelId', w.fn.id);
  const calls = stubGemini(() => okJson('أنزل في Tilted. '.repeat(200), { groundingMetadata: {} }));
  const m = w.msg({ content: '<@' + BOT + '> كم سعر السكن؟' });
  assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.strictEqual(calls.length, 1);
  const c = calls[0];
  assert.match(c.url, /models\/gemini-4-hydrogen:generateContent$/);
  assert.ok(!c.url.includes('test-key'), 'key must not be in the URL');
  assert.strictEqual(c.headers['x-goog-api-key'], 'test-key-123');
  assert.deepStrictEqual(c.body.tools[0].functionDeclarations.map((d) => d.name), ['web_search', 'fetch_url', 'search_cosmetic', 'current_shop', 'player_stats'], 'tool routing: a Fortnite/general question gets only relevant tools (never staff mod_logs)');
  assert.ok(!JSON.stringify(c.body.tools).includes('google_search'), 'search grounding is not combined with function calling');
  const sys = c.body.systemInstruction.parts[0].text;
  assert.match(sys, /Falcon Skin \(1500 V-Bucks/); assert.match(sys, /Release-99\.01/); assert.match(sys, /NEW UPDATE/);
  assert.match(sys, /SAME dialect/); assert.match(sys, /You are NEXORA/); assert.match(sys, /NEVER invent server facts/); assert.match(sys, /SOURCES \(most trusted first\)/); assert.match(sys, /READ-ONLY/);
  assert.match(sys, /SERVER:\nSERVER: TEAM FALCONS/); assert.match(sys, /#fortnite/); assert.match(sys, /ممنوع السب/);
  assert.strictEqual(c.body.contents.at(-1).parts[0].text, 'كم سعر السكن؟');
  assert.ok(m.sent[0].content.length <= ai.LENGTHS.normal.chars);
  assert.strictEqual(m.sent[0].components[0].components.length, 3, '👍 👎 🚩 feedback buttons');
  assert.deepStrictEqual(m.sent[0].allowedMentions, { parse: [], repliedUser: true });
  global.fetch = realFetch;
});

test('player stats are fetched when a name is given and injected', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k';
  const w = world(); let asked = null; api.stats = async (n) => { asked = n; return { account: { name: n }, stats: { all: { overall: { wins: 7, kills: 99, matches: 50, kd: 2.3, winRate: 14 } } } }; };
  const calls = stubGemini(() => okJson('تمام'));
  await ai.handleMessage(w.client, w.msg({ content: '<@' + BOT + '> stats of Ninja' }));
  assert.strictEqual(asked, 'Ninja');
  assert.match(calls[0].body.systemInstruction.parts[0].text, /PLAYER STATS for Ninja .*wins 7, kills 99/);
  global.fetch = realFetch;
});

test('stats errors are reported honestly (private / not found) instead of guessed', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k';
  const w = world(); api.stats = async () => { const e = new Error('x'); e.code = 'PRIVATE'; throw e; };
  const calls = stubGemini(() => okJson('ok'));
  await ai.handleMessage(w.client, w.msg({ content: '<@' + BOT + '> stats of Hidden' }));
  assert.match(calls[0].body.systemInstruction.parts[0].text, /stats are private/);
  global.fetch = realFetch;
});

test('primary model overloaded (503 twice) or out of quota (429) -> falls back to the next model in the chain', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k';
  const w = world();
  const calls = stubGemini((n, body, url) => (url.includes('gemini-4-hydrogen') ? { status: 503, json: { error: { status: 'UNAVAILABLE', message: 'high demand' } } } : okJson('جواب من النموذج الاحتياطي')));
  const m = w.msg(); assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.strictEqual(m.sent[0].content, 'جواب من النموذج الاحتياطي');
  assert.ok(calls[0].url.includes('gemini-4-hydrogen')); assert.ok(calls.at(-1).url.includes('gemini-3.8-flash'));
  global.fetch = realFetch;
});

test('unknown model name (404) falls back to the next free flash model', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k'; process.env.GEMINI_SEARCH = 'off';
  const w = world();
  const calls = stubGemini((n) => (n === 1 ? { status: 404, json: { error: { status: 'NOT_FOUND', message: 'model' } } } : okJson('تمام')));
  const m = w.msg(); assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.strictEqual(calls.length, 2); assert.match(calls[1].url, /gemini-3\.8-flash/);
  global.fetch = realFetch;
});

test('cooldown reacts instead of calling Gemini; failures answer with a short apology and still never throw', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k'; process.env.GEMINI_SEARCH = 'off';
  const w = world(); const a = w.member('30');
  const calls = stubGemini(() => okJson('ok'));
  await ai.handleMessage(w.client, w.msg({ author: a }));
  const m2 = w.msg({ author: a }); assert.strictEqual(await ai.handleMessage(w.client, m2), 'cooldown');
  assert.deepStrictEqual(m2.reacted, ['⏳']); assert.strictEqual(calls.length, 1);
  const b = w.member('31'); stubGemini(() => ({ status: 500, json: { error: { message: 'boom' } } }));
  const m3 = w.msg({ author: b, content: 'سؤال مختلف تمامًا عن الطقس' }); assert.strictEqual(await ai.handleMessage(w.client, m3), 'error');
  assert.match(m3.sent[0].content, /ما قدرت أجاوب/);
  global.fetch = realFetch;
});

test('server context: name, members, owner, admin role, public channels with topics, hidden channels excluded, rules, roles, features, commands; bounded + cached', async () => {
  reset(); const w = world(); const g = w.guild.id;
  settings.set(g, 'fnpack.channelId', w.fn.id); settings.set(g, 'playing.channelId', w.fn.id); settings.set(g, 'fnvote.channelId', w.fn.id);
  const text = await server.serverContext(w.guild, w.client);
  assert.match(text, /SERVER: TEAM FALCONS - 42 members/);
  assert.match(text, /Owner: Boss/); assert.match(text, /Admin role "Admin": Boss/);
  assert.match(text, new RegExp('#fortnite \\(<#' + w.fn.id + '>\\) — كل شي عن فورتنايت'));
  assert.match(text, /🔊Squad/); assert.ok(!text.includes('staff-only'), 'private channel hidden');
  assert.match(text, /RULES \(channel #القوانين.*\): ممنوع السب والشتم/);
  assert.match(text, /ROLES: Admin, Falcon/);
  assert.match(text, /Item shop posts.*<#/); assert.match(text, /live panel.*\/playing/); assert.match(text, /voting panels/i);
  assert.match(text, /\/fnvote \(/); assert.match(text, /staff\/admin: .*\/config/);
  assert.ok(text.length <= server.MAX_TOTAL);
  await server.serverContext(w.guild, w.client); assert.strictEqual(w.rulesFetches(), 1, 'cached, rules fetched once');
});

test('server context: staff-set rules win, rules channel unreadable is stated honestly', async () => {
  reset(); const w = world(); const g = w.guild.id;
  settings.set(g, 'fnai.rulesText', '1) لا سب 2) لا سبام');
  assert.match(await server.build(w.guild, w.client), /RULES \(staff-set\): 1\) لا سب 2\) لا سبام/);
  settings.set(g, 'fnai.rulesText', null); server.invalidate();
  w.rules.messages.fetch = async () => new Collection(); 
  assert.match(await server.build(w.guild, w.client), /no rules text available/);
  settings.set(g, 'fnai.rulesText', null);
});

test('server context stays bounded on a huge server', async () => {
  reset(); const w = world();
  for (let i = 0; i < 300; i++) { const c = M.makeChannel(w.guild, 'chan-' + i); c.topic = 'x'.repeat(300); M.makeRole(w.guild, 'role-' + i, i); }
  const text = await server.build(w.guild, w.client);
  assert.ok(text.length <= server.MAX_TOTAL);
});

test('/fnai staff command: registered, staff only, channels, limits, rules, status never prints the key', async () => {
  reset(); process.env.GEMINI_API_KEY = 'super-secret-key';
  const w = world(); const g = w.guild.id;
  const json = cmd.data.toJSON();
  assert.deepStrictEqual(json.options.map((o) => o.name), ['status', 'enable', 'channel', 'limits', 'rules']);
  const run = async (sub, values, staff = true) => {
    const mem = w.member(staff ? '77' : '78'); mem.permissions = { has: () => staff, any: () => staff };
    const i = M.makeInteraction({ client: w.client, guild: w.guild, member: mem, channel: w.chat, commandName: 'fnai', options: M.makeOptions({ sub, values }) });
    await cmd.execute(i); return i;
  };
  await assert.rejects(() => run('status', {}, false), (e) => e.isUserError);
  const runG = async (sub, values, staff = true) => {
    const mem = w.member(staff ? '77' : '78'); mem.permissions = { has: () => staff, any: () => staff };
    const i = M.makeInteraction({ client: w.client, guild: w.guild, member: mem, channel: w.chat, commandName: 'fnai', options: M.makeOptions({ sub, group: 'channel', values }) });
    await cmd.execute(i); return i;
  };
  assert.deepStrictEqual(json.options.find((o) => o.name === 'channel').options.map((o) => o.name), ['set', 'clear', 'show']);
  await assert.rejects(() => runG('set', { channel: w.fn }, false), (e) => e.isUserError);
  await runG('set', { channel: w.fn }); assert.strictEqual(settings.get(g).fnai.channelId, w.fn.id);
  assert.match(JSON.stringify((await runG('show', {})).replies), new RegExp(w.fn.id));
  await runG('clear', {}); assert.strictEqual(settings.get(g).fnai.channelId, null);
  await runG('set', { channel: w.aiCh });
  await run('limits', { cooldown: 30, user_daily: 9 }); assert.strictEqual(settings.get(g).fnai.cooldownSeconds, 30); assert.strictEqual(settings.get(g).fnai.userDaily, 9);
  await run('rules', { text: 'قانون 1' }); assert.strictEqual(settings.get(g).fnai.rulesText, 'قانون 1');
  await run('rules', {}); assert.strictEqual(settings.get(g).fnai.rulesText, null);
  const s = await run('status', {}); const out = JSON.stringify(s.replies);
  assert.match(out, /موجود/); assert.ok(!out.includes('super-secret-key'));
  settings.set(g, 'fnai.cooldownSeconds', 20); settings.set(g, 'fnai.userDaily', 15);
});

// ---------- function calling, memory, fallbacks ----------
const fnCall = (name, args, id = 'c1') => ({ json: { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args, id }, thoughtSignature: 'sig' }] } }] } });

test('function calling: model calls search_cosmetic, gets the result back (with thoughtSignature preserved) and answers; cosmetic image becomes embed thumbnail', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k';
  const w = world();
  const cosmetics = require('../src/systems/fncosmetics');
  const searched = [];
  cosmetics.searchCosmetic = async (name) => { searched.push(name); return { query: name, resolvedQuery: name, matches: [{ name: 'Travis Scott', type: 'Outfit', image: 'https://img/travis.png', shop: { historyAvailable: true, lastSeen: '2020-04-27', lastSeenDiscord: '<t:1587945600:D>', occurrences: 6, daysSinceLastSeen: 2423, price: 1500 } }] }; };
  cosmetics.summarize = () => 'Cosmetic search: Travis Scott LAST SEEN 2020-04-27';
  const calls = stubGemini((n, body) => (n === 1 ? fnCall('search_cosmetic', { name: 'Travis Scott' }) : okJson('آخر مرة <t:1587945600:D> قبل 2423 يوم')));
  const m = w.msg({ content: 'متى آخر مرة كان سكن ترافس سكوت في المتجر' });
  assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.deepStrictEqual(searched, ['Travis Scott']);
  assert.strictEqual(calls.length, 2);
  const second = calls[1].body.contents;
  assert.ok(second.some((c) => c.role === 'model' && c.parts[0].thoughtSignature === 'sig'), 'model turn echoed back unchanged');
  const fr = second.at(-1).parts[0].functionResponse;
  assert.strictEqual(fr.name, 'search_cosmetic'); assert.match(fr.response.result, /LAST SEEN 2020-04-27/);
  assert.strictEqual(m.sent[0].embeds[0].data.thumbnail.url, 'https://img/travis.png');
  global.fetch = realFetch;
});

test('tool rounds are capped (MAX_TOOL_ROUNDS); unknown tool names return an error string instead of crashing', async () => {
  reset(); process.env.GEMINI_API_KEY = 'k';
  const calls = stubGemini((n, body) => (body.tools ? fnCall('nope_tool', {}) : okJson('جواب نهائي')));
  const r = await ai.ask({ question: 'سؤال', ctx: { cosmetics: [] } });
  assert.strictEqual(r.text, 'جواب نهائي');
  assert.strictEqual(calls.filter((c) => c.body.tools).length, ai.MAX_TOOL_ROUNDS + 1, 'initial + MAX_TOOL_ROUNDS rounds');
  global.fetch = realFetch;
});

test('memory: follow-up questions carry the previous exchanges of the same member (max 6), expire after 30 min, separate per member', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k';
  const w = world(); const a = w.member('50');
  const calls = stubGemini((n, body) => okJson('جواب ' + n));
  await ai.handleMessage(w.client, w.msg({ author: a, content: 'متى آخر مرة نزل ترافس سكوت؟' }));
  settings.set(w.guild.id, 'fnai.cooldownSeconds', 0);
  await ai.handleMessage(w.client, w.msg({ author: a, content: 'وكم سعره؟' }));
  const second = calls[1].body.contents;
  assert.strictEqual(second.length, 3);
  assert.strictEqual(second[0].parts[0].text, 'متى آخر مرة نزل ترافس سكوت؟'); assert.strictEqual(second[1].role, 'model'); assert.strictEqual(second[1].parts[0].text, 'جواب 1');
  assert.strictEqual(second[2].parts[0].text, 'وكم سعره؟');
  await ai.handleMessage(w.client, w.msg({ author: w.member('51'), content: 'هلا' }));
  assert.strictEqual(calls[2].body.contents.length, 1, 'other member has no history');
  const key = w.guild.id + ':50';
  for (let i = 0; i < 8; i++) ai.remember(key, 'q' + i, 'a' + i);
  assert.strictEqual(ai.getHistory(key).length, 6);
  assert.strictEqual(ai.getHistory(key, Date.now() + 31 * 60_000).length, 0, 'expires');
  settings.set(w.guild.id, 'fnai.cooldownSeconds', 20);
  global.fetch = realFetch;
});

test('fallback: when every model fails, a cosmetic question is answered directly from the cosmetic data', async () => {
  reset(); stubFortnite(); process.env.GEMINI_API_KEY = 'k';
  const w = world();
  const cosmetics = require('../src/systems/fncosmetics');
  cosmetics.searchCosmetic = async (name) => ({ query: name, resolvedQuery: name, matches: [{ name: 'Travis Scott', type: 'Outfit', set: 'Travis Scott', image: 'https://img/t.png', shop: { historyAvailable: true, lastSeen: '2020-04-27', lastSeenDiscord: '<t:1587945600:D> (<t:1587945600:R>)', occurrences: 6, daysSinceLastSeen: 2423, price: 1500, everInShop: true } }] });
  stubGemini(() => ({ status: 500, json: { error: { message: 'down' } } }));
  const m = w.msg({ content: 'متى آخر مرة كان سكن ترافس سكوت في المتجر' });
  assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.match(m.sent[0].content, /Travis Scott/); assert.match(m.sent[0].content, /<t:1587945600:D>/); assert.match(m.sent[0].content, /2423/); assert.match(m.sent[0].content, /1500/);
  global.fetch = realFetch;
});

test('extractCosmeticQuery pulls names from Arabic and English questions', () => {
  assert.strictEqual(ai.extractCosmeticQuery('متى آخر مرة كان سكن ترافس سكوت في المتجر'), 'travis scott');
  assert.strictEqual(ai.extractCosmeticQuery('when was Renegade Raider last in the shop'), 'Renegade Raider');
  assert.strictEqual(ai.extractCosmeticQuery('وين أنزل؟'), null);
});

test('model chain: primary is gemini-4-hydrogen, then 3.8 flash, 3.6 flash, lite', () => {
  delete process.env.GEMINI_MODEL;
  assert.deepStrictEqual(ai.modelChain(), ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']);
});

test('stale AI channelId: mention gets a throttled explanation, not silence or a dead pointer', async () => {
  reset(); process.env.GEMINI_API_KEY = 'test-key';
  const w = world(); const g = w.guild.id;
  settings.set(g, 'fnai.channelId', 'deleted-channel-id'); // configured channel no longer exists / not viewable
  const a = w.member('40');
  const m1 = w.msg({ channel: w.chat, mention: true, content: '<@' + BOT + '> وين أنزل؟', author: a });
  assert.strictEqual(await ai.handleMessage(w.client, m1), 'stale-channel');
  assert.match(m1.sent[0].content, /غير موجودة/);
  assert.match(m1.sent[0].content, /\/fnai channel set/);
  const m2 = w.msg({ channel: w.chat, mention: true, content: '<@' + BOT + '> وين أنزل؟', author: a });
  assert.strictEqual(await ai.handleMessage(w.client, m2), 'pointer-cooldown', 'explanation throttled per member');
  assert.strictEqual(m2.sent.length, 0);
  const m3 = w.msg({ channel: w.chat, mention: false, content: 'كلام عادي', author: w.member('41') });
  assert.strictEqual(await ai.handleMessage(w.client, m3), 'stale-channel');
  assert.strictEqual(m3.sent.length, 0, 'plain messages still get no reply');
  global.fetch = realFetch;
});
