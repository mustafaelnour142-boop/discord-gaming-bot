'use strict';
process.env.NEXORA_KEYLESS_AI = 'on'; // this file exercises the keyless free routes (fetch stubbed)
/** «غرفة-الفريق»: private staff-only AI team room, per-member identity, handoffs, anti-spam. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
require('../src/db').init(':memory:');
const teamRoom = require('../src/systems/ai/teamRoom');
const team = require('../src/systems/ai/team');
const settings = require('../src/db/repositories/settings');
const M = require('./_mocks');

function world(gid) {
  const guild = M.makeGuild(); guild.id = gid; guild.ownerId = '1';
  const bot = M.makeMember(guild, M.makeUser('555', 'NEXORA'), 50); guild.members.me = bot;
  const sent = []; const hookSent = [];
  guild.channels = {
    cache: new Map(),
    create: async (opts) => {
      const c = { id: 'ch-' + guild.channels.cache.size, ...opts,
        send: async (m) => { sent.push(m); return { pin: async () => {} }; },
        fetchWebhooks: async () => new Map(),
        createWebhook: async (o) => ({ name: o.name, send: async (m) => { hookSent.push(m); } }) };
      guild.channels.cache.set(c.id, c); return c;
    },
  };
  guild.roles.everyone = { id: gid, name: '@everyone', managed: false, permissions: { any: () => false, has: () => false } };
  guild.roles.cache.set(gid, guild.roles.everyone);
  guild.roles.cache.set('role-mod', { id: 'role-mod', name: 'Mod', managed: false,
    permissions: { any: (flags) => flags.includes(PermissionFlagsBits.ManageMessages), has: () => false } });
  guild.roles.cache.set('role-plain', { id: 'role-plain', name: 'Member', managed: false,
    permissions: { any: () => false, has: () => false } });
  return { guild, sent, hookSent };
}

test('ensureChannel creates private staff-only room once, saves setting, intro names the team', async () => {
  teamRoom._reset();
  const w = world('g-team-1');
  const first = await teamRoom.ensureChannel(w.guild, '555');
  assert.strictEqual(first.created, true);
  assert.strictEqual(first.channel.name, 'غرفة-الفريق');
  assert.strictEqual(settings.get('g-team-1').aiAdmin.teamRoom.channelId, first.channel.id);
  const ow = first.channel.permissionOverwrites;
  assert.ok(ow.find((o) => o.id === 'g-team-1').deny.includes(PermissionFlagsBits.ViewChannel), '@everyone blind');
  const mod = ow.find((o) => o.id === 'role-mod');
  assert.ok(mod.allow.includes(PermissionFlagsBits.ViewChannel), 'staff can watch');
  assert.ok(mod.allow.includes(PermissionFlagsBits.SendMessages), 'staff can ask the team by default');
  assert.ok(!ow.some((o) => o.id === 'role-plain'), 'plain members get nothing');
  assert.match(w.sent[0].content, /غرفة فريق الذكاء/);
  assert.match(w.sent[0].content, /Groq/);
  const second = await teamRoom.ensureChannel(w.guild, '555');
  assert.strictEqual(second.created, false, 'no duplicate');
  assert.strictEqual(w.sent.length, 1, 'intro not reposted');
});

test('ensureChannel adopts a hand-made room by name and respects toggle off', async () => {
  teamRoom._reset();
  const w = world('g-team-2');
  const hand = { id: 'hand-1', name: '🤖・غرفة-الفريق', type: ChannelType.GuildText, send: async () => ({ pin: async () => {} }) };
  w.guild.channels.cache.set(hand.id, hand);
  const out = await teamRoom.ensureChannel(w.guild, '555');
  assert.strictEqual(out.created, false);
  assert.strictEqual(out.channel.id, 'hand-1');
  assert.strictEqual(settings.get('g-team-2').aiAdmin.teamRoom.channelId, 'hand-1');

  const w2 = world('g-team-3');
  settings.set('g-team-3', 'aiAdmin.teamRoom.enabled', false);
  assert.strictEqual(await teamRoom.ensureChannel(w2.guild, '555'), null);
  assert.strictEqual(w2.guild.channels.cache.size, 0);
});

test('every teammate has a distinct identity: name + role + emoji + colour + avatar', () => {
  const names = team.IDS.map((id) => teamRoom.displayName(id));
  assert.strictEqual(new Set(names).size, team.IDS.length, 'all display names distinct');
  for (const id of team.IDS) {
    assert.match(teamRoom.displayName(id), new RegExp(team.MEMBERS[id].name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.ok(teamRoom.IDENTITY[id].emoji && teamRoom.IDENTITY[id].color, id + ' has emoji+colour');
    assert.match(teamRoom.avatarOf(id), /dicebear\.com.*seed=/);
  }
  assert.match(teamRoom.displayName('groq'), /Groq.*تصنيف/);
  assert.strictEqual(new Set(team.IDS.map((id) => teamRoom.avatarOf(id))).size, team.IDS.length);
});

test('handoff conversation: who asked whom, who solved, sanitized reasons, verbosity', () => {
  const ask = teamRoom.messageFor({ kind: 'ask', from: 'groq', to: 'gemini', task: 'classify', reason: '429 quota key=sk-secret' });
  assert.strictEqual(ask.speaker, 'groq');
  assert.match(ask.text, /Gemini الرئيسي/);
  assert.doesNotMatch(ask.text, /sk-secret|429/, 'raw provider error never shown');
  const solved = teamRoom.messageFor({ kind: 'solved', by: 'gemini', task: 'classify', from: 'groq' });
  assert.strictEqual(solved.speaker, 'gemini');
  assert.match(solved.text, /Groq/);
  assert.strictEqual(teamRoom.messageFor({ kind: 'done', by: 'groq', task: 'classify' }), null, 'handoffs verbosity hides routine done');
  assert.ok(teamRoom.messageFor({ kind: 'done', by: 'groq', task: 'classify' }, 'all'));
});

test('runAsTeam posts the conversation under each speaker identity, deduped and capped', async () => {
  teamRoom._reset(); team._reset();
  const w = world('g-team-4');
  await teamRoom.ensureChannel(w.guild, '555');
  const out = await team.runAsTeam({ guildId: 'g-team-4', task: 'classify', attempts: {
    groq: async () => { throw new Error('429 rate limit'); },
    gemini: async () => 'clean',
  } });
  assert.strictEqual(out.by, 'gemini');
  await teamRoom.flush('g-team-4');
  assert.strictEqual(w.hookSent.length, 2, 'ask + solved, one message each');
  assert.match(w.hookSent[0].username, /Groq/, 'asker speaks as himself, not NEXORA');
  assert.match(w.hookSent[1].username, /Gemini/, 'solver speaks as himself');
  assert.notStrictEqual(w.hookSent[0].avatarURL, w.hookSent[1].avatarURL);
  assert.notStrictEqual(w.hookSent[0].embeds[0].color, w.hookSent[1].embeds[0].color);
  assert.deepStrictEqual(w.hookSent[0].allowedMentions, { parse: [] });
  // identical repeat within dedupe window posts nothing new
  teamRoom.report('g-team-4', { kind: 'ask', from: 'groq', to: 'gemini', task: 'classify', reason: '429' });
  await teamRoom.flush('g-team-4');
  assert.strictEqual(w.hookSent.length, 2, 'deduped');
});

test('dashboard settings exist and validate', () => {
  const { buildSchema, validatePatch } = require('../src/dashboard/schema');
  const schema = buildSchema([]);
  for (const p of ['aiAdmin.teamRoom.enabled', 'aiAdmin.teamRoom.channelId', 'aiAdmin.teamRoom.verbosity',
    'aiAdmin.teamRoom.maxPerHour', 'aiAdmin.teamRoom.staffCanChat']) {
    assert.ok(schema[p], p + ' in schema');
  }
  const entries = validatePatch({ 'aiAdmin.teamRoom.verbosity': 'all', 'aiAdmin.teamRoom.maxPerHour': 30 }, schema, {});
  assert.strictEqual(entries.length, 2);
  assert.throws(() => validatePatch({ 'aiAdmin.teamRoom.verbosity': 'loud' }, schema, {}));
  const d = require('../src/config/defaults');
  assert.strictEqual(d.aiAdmin.teamRoom.enabled, true);
  assert.strictEqual(d.aiAdmin.teamRoom.verbosity, 'handoffs');
});

test('create under private staff category fails -> retries without parent; total failure alerts staff, never silent', async () => {
  teamRoom._reset();
  const w = world('g-team-5');
  w.guild.channels.cache.set('cat-staff', { id: 'cat-staff', name: '🔒・الإدارة', type: ChannelType.GuildCategory });
  const origCreate = w.guild.channels.create;
  let attempts = 0;
  w.guild.channels.create = async (opts) => {
    attempts++;
    if (opts.parent) throw new Error('Missing Permissions');
    return origCreate(opts);
  };
  const out = await teamRoom.ensureChannel(w.guild, '555');
  assert.strictEqual(out.created, true, 'room created despite private staff category');
  assert.strictEqual(attempts, 2, 'retried without parent');
  assert.ok(!out.channel.parent, 'no parent on retry');

  const w2 = world('g-team-6');
  const alerts = [];
  w2.guild.channels.cache.set('admin-1', { id: 'admin-1', name: 'مساعد-الإدارة', type: ChannelType.GuildText,
    send: async (m) => { alerts.push(m); } });
  w2.guild.channels.create = async () => { throw new Error('Missing Permissions'); };
  assert.strictEqual(await teamRoom.ensureChannel(w2.guild, '555'), null);
  assert.strictEqual(alerts.length, 1, 'staff alerted in مساعد-الإدارة');
  assert.match(alerts[0].content, /Manage Channels/);
  await teamRoom.ensureChannel(w2.guild, '555');
  assert.strictEqual(alerts.length, 1, 'alert at most once a day');
});

test('staff ask in the room: every teammate answers under its own name; outsiders ignored', async () => {
  teamRoom._reset();
  const w = world('g-team-7');
  const { channel } = await teamRoom.ensureChannel(w.guild, '555');
  channel.type = ChannelType.GuildText;
  const staffMsg = { guild: w.guild, channel, content: 'إيش رأيكم في بطولة الجمعة؟',
    author: { id: '9', bot: false },
    member: { permissions: { any: (f) => f.includes(PermissionFlagsBits.ManageRoles), has: () => false },
      roles: { cache: new Map() } } };
  const handled = await teamRoom.onMessage(staffMsg, async (id) => 'رد ' + id);
  assert.strictEqual(handled, true);
  assert.strictEqual(w.hookSent.length, team.IDS.length, 'all teammates answered');
  const names = w.hookSent.map((m) => m.username);
  assert.strictEqual(new Set(names).size, team.IDS.length, 'each under its own name/role');
  assert.ok(names.some((n) => /Groq/.test(n)) && names.some((n) => /Mistral/.test(n)));
  // plain member: no answers
  const outsider = { ...staffMsg, author: { id: '10', bot: false },
    member: { permissions: { any: () => false, has: () => false }, roles: { cache: new Map() } } };
  await teamRoom.onMessage(outsider, async (id) => 'رد ' + id);
  assert.strictEqual(w.hookSent.length, team.IDS.length, 'outsider got no replies');
  // ManageRoles-only co-owner counts as staff for visibility too
  const ow = teamRoom.channelOverwrites(w.guild, '555', settings.get('g-team-7'));
  const mod = ow.find((o) => o.id === 'role-mod');
  assert.ok(mod.allow.includes(PermissionFlagsBits.SendMessages), 'staff can chat by default');
});

test('called by name = only that member; no call = whole team; semantic direction = owner only', async () => {
  teamRoom._reset();
  const w = world('g-team-8');
  const { channel } = await teamRoom.ensureChannel(w.guild, '555');
  channel.type = ChannelType.GuildText;
  const msg = (content, extra = {}) => ({ guild: w.guild, channel, content,
    author: { id: '9', bot: false },
    member: { permissions: { any: () => true, has: () => true }, roles: { cache: new Map() } },
    ...extra });
  const asked = [];
  const ask = async (id, q, gid, s, mode) => { asked.push([id, mode]); return 'رد ' + id; };

  // name call: only Groq is asked and answers
  await teamRoom.onMessage(msg('يا Groq إيش رأيك في السبام؟'), ask);
  assert.deepEqual(asked.map((a) => a[0]), ['groq'], 'only the called member answers');
  assert.strictEqual(asked[0][1], 'addressed');
  assert.strictEqual(w.hookSent.length, 1);
  assert.match(w.hookSent[0].username, /Groq/);

  // no call: whole team
  asked.length = 0; w.hookSent.length = 0;
  await teamRoom.onMessage(msg('إيش رأيكم في بطولة الجمعة؟'), ask);
  assert.strictEqual(asked.length, team.IDS.length, 'no call = everyone answers');

  // name merely mentioned, not called: whole team
  asked.length = 0;
  await teamRoom.onMessage(msg('إيش رأيكم في Groq؟'), ask);
  assert.strictEqual(asked.length, team.IDS.length, 'mention in passing is not a call');

  // semantic direction by role: voice question -> admin assistant alone
  asked.length = 0; w.hookSent.length = 0;
  await teamRoom.onMessage(msg('من منكم اللي كان بيكلمني في الروم الصوتي؟'), ask);
  assert.deepEqual(asked.map((a) => a[0]), ['gemini2'], 'voice question goes to its owner only');

  // directed identity, no domain: self-select, silent members post nothing
  asked.length = 0; w.hookSent.length = 0;
  await teamRoom.onMessage(msg('من منكم اللي عمل كذا امبارح؟'),
    async (id, q, gid, s, mode) => { asked.push([id, mode]); return id === 'kilo' ? 'أنا اللي عملتها' : '[[SILENT]]'; });
  assert.strictEqual(asked.length, team.IDS.length, 'whole team is asked internally');
  assert.ok(asked.every((a) => a[1] === 'selfselect'));
  assert.strictEqual(w.hookSent.length, 1, 'only who it concerns posts; the rest stay silent');
  assert.match(w.hookSent[0].username, /Kilo/);

  // replying to a member's room message calls that member alone
  asked.length = 0; w.hookSent.length = 0;
  channel.messages = { fetch: async () => ({ author: { username: teamRoom.displayName('mistral') } }) };
  await teamRoom.onMessage(msg('كمل كلامك', { reference: { messageId: 'm1' } }), ask);
  assert.deepEqual(asked.map((a) => a[0]), ['mistral'], 'reply calls the replied-to member only');
});

test('Dec 2026 model chains: no retired ids; failure reason is explicit per cause', () => {
  const groq = require('../src/systems/ai/groq');
  const compat = require('../src/systems/ai/openaiCompat');
  const retired = ['llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant',
    'Meta-Llama-3.3-70B-Instruct', 'Meta-Llama-3.1-8B-Instruct', 'DeepSeek-V3-0324',
    'meta-llama/llama-3.3-70b-instruct:free', 'llama-3.3-70b', 'llama3.1-8b', 'qwen-3-32b'];
  const all = [...groq.CHAIN, ...Object.values(compat.PROVIDERS).flatMap((p) => p.chain)];
  for (const id of retired) assert.ok(!all.includes(id), id + ' retired, must not be in any chain');
  // Free-only chains (Dec 2026): SambaNova free tier = 2 models; paid ids must never appear.
  assert.deepEqual(compat.PROVIDERS.sambanova.chain, ['gpt-oss-120b', 'gemma-4-31B-it']);
  assert.ok(compat.PROVIDERS.openrouter.chain.every((m) => m.endsWith(':free') || m === 'openrouter/free'));
  // reflection/beam-contributor is Kilo-free (isFree in /models) despite no :free suffix
  const freeId = (m) => m.endsWith(':free') || m.endsWith('-free') || m.endsWith('/free') || m === 'reflection/beam-contributor';
  assert.ok(compat.PROVIDERS.kilo.chain.every(freeId));
  // backup routes (429/402/400 fix) are keyless + free-only, distinct model per member
  const backupModels = [];
  for (const id of ['ovhcloud', 'mistral', 'sambanova', 'openrouter']) {
    const fb = compat.PROVIDERS[id].fallback;
    assert.ok(fb && fb.keyless && fb.url.includes('kilo.ai'), id + ' keyless backup route');
    assert.ok(fb.chain.every(freeId), id + ' backup chain free-only');
    backupModels.push(...fb.chain);
  }
  assert.equal(new Set(backupModels).size, backupModels.length, 'no shared backup model (no quota collisions)');
  // Olala translate 400s as chat (needs source_language) — never in a chat chain
  assert.ok(!all.includes('Olala-v1.0-translate'));
  // keyless free routes need no key at all
  const oldKilo = process.env.KILO_API_KEY; delete process.env.KILO_API_KEY;
  for (const id of ['mistral', 'ovhcloud', 'kilo']) assert.strictEqual(compat.hasKey(id), true, id + ' keyless');
  if (oldKilo !== undefined) process.env.KILO_API_KEY = oldKilo;
  // explicit reasons, never a bare «ما قدرتش»
  assert.match(teamRoom.friendlyReason('insufficient credits', 402), /402/);
  assert.match(teamRoom.friendlyReason('invalid api key', 401), /مفتاحي/);
  assert.match(teamRoom.friendlyReason('model does not exist', 404), /404/);
  assert.match(teamRoom.friendlyReason('rate limit', 429), /429/);
  assert.match(teamRoom.friendlyReason('No endpoints found matching your data policy (Free model publication)', 404), /settings\/privacy/);
});

test('Arabic name call wins: «يا بيان … قول ل حازم ينفذه» only بيان answers', async () => {
  assert.deepEqual(teamRoom.addressedMembers('يا بيان انت اكتب الصيغة وقول ل حازم ينفذه أنا مشغول حاليا'), ['openrouter']);
  assert.deepEqual(teamRoom.addressedMembers('يا برق إيش أخبار السبام؟'), ['groq']);
  assert.deepEqual(teamRoom.addressedMembers('يا نور ويا حازم تعالوا'), ['gemini', 'gemini2']);
});

test('execution order: poll is drafted by بيان (no template) and executed by حازم with link', async () => {
  teamRoom._reset();
  const w = world('g-team-exec');
  const { channel } = await teamRoom.ensureChannel(w.guild, '555');
  channel.type = ChannelType.GuildText;
  const posted = [];
  const announce = { id: 'ann-1', name: '📣・announcements', type: ChannelType.GuildText,
    send: async (m) => { posted.push(m); return { id: 'poll-msg-1' }; } };
  w.guild.channels.cache.set(announce.id, announce);
  const history = [{ id: 'h1', content: 'مين يقدر يقول للأعضاء اليوم الساعه 10 مساء ح نلعب فورتنايت عن طريق استطلاع الرأي', createdTimestamp: 1 }];
  channel.messages = { fetch: async () => new Map(history.map((m) => [m.id, m])) };
  const msg = { id: 'cur-1', guild: w.guild, channel,
    content: 'يا بيان انت اكتب الصيغة وقول ل حازم ينفذه أنا مشغول حاليا',
    author: { id: '9', bot: false },
    member: { permissions: { any: () => true, has: () => true }, roles: { cache: new Map() } } };
  // بيان's model returns an empty template -> must be rejected, real wording used
  const ask = async () => 'حازم، نفّذ الصيغة التالية:\n[الموضوع]\n[الخيار]';
  assert.strictEqual(await teamRoom.onMessage(msg, ask), true);
  assert.strictEqual(posted.length, 1, 'poll actually posted to member channel');
  const speakers = w.hookSent.map((m) => m.username);
  assert.strictEqual(speakers.length, 2, 'only بيان + حازم speak, rest silent');
  assert.match(speakers[0], /بيان|OpenRouter/);
  assert.match(speakers[1], /حازم|مساعد الإدارة/);
  assert.match(w.hookSent[0].embeds[0].description, /فورتنايت/);
  assert.doesNotMatch(w.hookSent[0].embeds[0].description, /\[الموضوع\]/);
  assert.match(w.hookSent[1].embeds[0].description, /نفذت/);
  assert.match(w.hookSent[1].embeds[0].description, /discord\.com\/channels\/g-team-exec\/ann-1\/poll-msg-1/);
});

test('first request alone executes too; opinion question does not', () => {
  assert.strictEqual(teamRoom.parseExecution('مين يقدر يقول للأعضاء اليوم الساعه 10 مساء ح نلعب فورتنايت عن طريق استطلاع الرأي', []).kind, 'poll');
  assert.strictEqual(teamRoom.parseExecution('إيش رأيكم في استطلاع الرأي؟', []), null);
  assert.match(teamRoom.fallbackPoll('اليوم الساعه 10 مساء ح نلعب فورتنايت').question, /فورتنايت.*10/);
});
