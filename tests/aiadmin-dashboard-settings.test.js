'use strict';
/** Dashboard «مساعد الإدارة» settings: schema sanitization, admin-only saving,
 * and proof every switch is actually enforced by the bot systems. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
process.env.GEMINI_API_KEY = 'test-secret-value-must-not-leak';
delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY;
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType, Collection } = require('discord.js');
require('../src/db').init(':memory:');
const aiadmin = require('../src/systems/aiadmin');
const server = require('../src/systems/aiadminServer');
const settings = require('../src/db/repositories/settings');
const defaults = require('../src/config/defaults');
const { buildSchema, validatePatch, ValidationError } = require('../src/dashboard/schema');
const M = require('./_mocks');

function world(gid) {
  const guild = M.makeGuild(); guild.id = gid; guild.ownerId = '1'; guild.name = 'UCHIHA CLAN';
  guild.memberCount = 4;
  const bot = M.makeMember(guild, M.makeUser('555', 'NEXORA'), 50); guild.members.me = bot;
  const staff = M.makeMember(guild, M.makeUser('2', 'mod'), 40);
  const alice = M.makeMember(guild, M.makeUser('111111111111111111', 'alice'), 5);
  guild.roles.everyone = { id: gid, name: '@everyone', managed: false, position: 0,
    permissions: { any: () => false, has: () => false } };
  guild.roles.cache.set(gid, guild.roles.everyone);
  const sent = [];
  const fetchLimits = [];
  const general = {
    id: 'ch-general', name: 'general', type: ChannelType.GuildText, parentId: null, position: 1, topic: null,
    messages: { fetch: async ({ limit }) => { fetchLimits.push(limit); return new Collection([
      ['m1', { id: 'm1', content: 'سلام يا شباب، البطولة الليلة', createdTimestamp: Date.now() - 60_000,
        author: alice.user, member: alice, attachments: new Collection(), embeds: [] }],
    ]); } },
    send: async (m) => { sent.push(m); return { id: 'sent-g', ...m }; },
    permissionsFor: () => ({ has: () => true }),
  };
  const adminCh = { id: 'ch-admin', name: 'مساعد-الإدارة', type: ChannelType.GuildText, sendTyping: async () => {},
    send: async (m) => { sent.push(m); return { id: 'sent-a', ...m }; } };
  guild.channels = {
    cache: new Map([[general.id, general], [adminCh.id, adminCh]]),
    create: async (opts) => {
      const c = { id: 'ch-new-' + guild.channels.cache.size, ...opts, send: async (m) => ({ id: 'x', ...m }) };
      guild.channels.cache.set(c.id, c); return c;
    },
  };
  settings.set(gid, 'aiAdmin.channelId', adminCh.id);
  const replies = [];
  const msg = (content, member = staff) => ({
    guild, channel: adminCh, author: member.user, member, content, system: false,
    client: { user: { id: '555' } },
    mentions: { users: new Map(), roles: new Map(), channels: new Map() },
    reply: async (m) => { replies.push(m); return m; },
  });
  return { guild, staff, alice, general, adminCh, sent, fetchLimits, replies, msg };
}
const clientOf = (w) => ({ guilds: { cache: new Map([[w.guild.id, w.guild]]) } });

test('defaults preserve previous behaviour (report 09:00 daily, health Fri 09:00, everything on)', () => {
  const a = defaults.aiAdmin;
  assert.deepStrictEqual(
    { h: a.report.hour, m: a.report.minute, days: a.report.days, showGoals: a.report.showGoals },
    { h: 9, m: 0, days: [0, 1, 2, 3, 4, 5, 6], showGoals: true });
  assert.deepStrictEqual({ d: a.health.day, h: a.health.hour, m: a.health.minute }, { d: 5, h: 9, m: 0 });
  assert.ok(a.alerts.enabled && a.alerts.raid && a.alerts.spam && a.alerts.suspicious && a.alerts.alt);
  assert.ok(a.tools.search.enabled && a.tools.summarize.enabled && a.tools.translate.enabled
    && a.tools.tournaments && a.tools.announcements && a.tools.scheduling);
  assert.strictEqual(a.tools.search.messageLimit, 50);
  assert.strictEqual(a.tools.summarize.messageLimit, 50);
  assert.ok(a.inactive.enabled && a.suspicion.enabled && a.smartWelcome);
  assert.strictEqual(a.suspicion.sensitivity, 'normal');
});

test('schema: every aiAdmin path exists in defaults; days/goals sanitized; junk rejected; no secret paths', () => {
  const schema = buildSchema([]);
  const getPath = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);
  const aiPaths = Object.keys(schema).filter((p) => p.startsWith('aiAdmin.'));
  assert.ok(aiPaths.length >= 25, 'dashboard exposes the full aiAdmin settings set: ' + aiPaths.length);
  for (const p of aiPaths) assert.notStrictEqual(getPath(defaults, p), undefined, p + ' in defaults');
  assert.ok(!aiPaths.some((p) => /key|token|secret|password/i.test(p)), 'no secret-bearing setting paths');
  const ctx = { channels: [], roles: [], commandNames: [], guildId: 'g' };
  const entries = Object.fromEntries(validatePatch({
    'aiAdmin.report.days': [5, 1, 5, '3'],
    'aiAdmin.goals': [{ text: '  نوصل 100 عضو  ', target: 100, current: 40, apiKey: 'leak-me-not', extra: 1 }],
    'aiAdmin.suspicion.sensitivity': 'high',
    'aiAdmin.tools.search.messageLimit': 25,
  }, schema, ctx));
  assert.deepStrictEqual(entries['aiAdmin.report.days'], [1, 3, 5], 'days deduped + sorted');
  assert.deepStrictEqual(entries['aiAdmin.goals'], [{ text: 'نوصل 100 عضو', target: 100, current: 40 }],
    'goal text trimmed, extra keys dropped');
  for (const bad of [
    { 'aiAdmin.report.days': [7] }, { 'aiAdmin.report.days': 'fri' },
    { 'aiAdmin.goals': [{ text: 'x', target: 100 }] },
    { 'aiAdmin.goals': [{ text: 'هدف صالح', target: 0 }] },
    { 'aiAdmin.goals': [{ text: 'هدف صالح', target: 10, current: -1 }] },
    { 'aiAdmin.goals': Array.from({ length: 21 }, () => ({ text: 'هدف', target: 1 })) },
    { 'aiAdmin.suspicion.sensitivity': 'extreme' },
    { 'aiAdmin.tools.search.messageLimit': 500 },
    { 'aiAdmin.report.minute': 60 },
    { 'aiAdmin.health.day': 7 },
    { 'aiAdmin.alerts.raid': 'yes' },
    { 'aiAdmin.geminiKey': 'abc' },
  ]) {
    assert.throws(() => validatePatch(bad, schema, ctx), ValidationError, JSON.stringify(bad));
  }
});

test('tick: report minute + weekdays, health day/time, scheduling pause', async () => {
  const w = world('g-dash-1');
  const friday = new Date(2026, 11, 25, 9, 30); // 2026-12-25 is a Friday
  assert.strictEqual(friday.getDay(), 5);
  settings.set('g-dash-1', 'aiAdmin.report.hour', 9);
  settings.set('g-dash-1', 'aiAdmin.report.minute', 45);
  settings.set('g-dash-1', 'aiAdmin.health.day', 1); // Monday, not today
  await server.tick(clientOf(w), friday);
  assert.ok(!w.sent.some((m) => String(m.content).includes('تقرير الإدارة اليومي')), 'not before 09:45');
  assert.ok(!w.sent.some((m) => String(m.content).includes('تحليل صحة')), 'health not on Friday anymore');
  const later = new Date(2026, 11, 25, 9, 45);
  await server.tick(clientOf(w), later);
  assert.ok(w.sent.some((m) => String(m.content).includes('تقرير الإدارة اليومي')), 'report at 09:45');

  const w2 = world('g-dash-2');
  settings.set('g-dash-2', 'aiAdmin.report.days', [1]); // Mondays only
  settings.set('g-dash-2', 'aiAdmin.health.enabled', false);
  await server.tick(clientOf(w2), new Date(2026, 11, 25, 10, 0));
  assert.ok(!w2.sent.length, 'no report on a non-selected weekday');
  await server.tick(clientOf(w2), new Date(2026, 11, 28, 10, 0)); // Monday
  assert.ok(w2.sent.some((m) => String(m.content).includes('تقرير الإدارة اليومي')), 'report on Monday');

  const w3 = world('g-dash-3');
  settings.set('g-dash-3', 'aiAdmin.health.day', 5);
  settings.set('g-dash-3', 'aiAdmin.health.hour', 20);
  settings.set('g-dash-3', 'aiAdmin.health.minute', 15);
  settings.set('g-dash-3', 'aiAdmin.report.enabled', false);
  await server.tick(clientOf(w3), new Date(2026, 11, 25, 20, 0));
  assert.ok(!w3.sent.length, 'health not before 20:15');
  await server.tick(clientOf(w3), new Date(2026, 11, 25, 20, 15));
  assert.ok(w3.sent.some((m) => String(m.content).includes('تحليل صحة')), 'health Fri 20:15');

  const w4 = world('g-dash-4');
  settings.set('g-dash-4', 'aiAdmin.report.enabled', false);
  settings.set('g-dash-4', 'aiAdmin.health.enabled', false);
  settings.set('g-dash-4', 'aiAdmin.reminders', [{ text: 'راجع التذاكر', at: Date.now() - 1000, by: '2' }]);
  settings.set('g-dash-4', 'aiAdmin.tools.scheduling', false);
  await server.tick(clientOf(w4), new Date());
  assert.ok(!w4.sent.length, 'scheduling off pauses due reminders');
  assert.strictEqual(settings.get('g-dash-4').aiAdmin.reminders.length, 1, 'reminder kept, not dropped');
  settings.set('g-dash-4', 'aiAdmin.tools.scheduling', true);
  await server.tick(clientOf(w4), new Date());
  assert.ok(w4.sent.some((m) => String(m.content).includes('تذكير للإدارة')), 'fires after re-enable');
});

test('alertStaff: per-type switches (raid/spam/suspicious/alt), mixed kinds, master switch', async () => {
  const w = world('g-dash-5');
  const uid = () => String(Math.floor(Math.random() * 1e9));
  assert.strictEqual(await server.alertStaff(w.guild, 'ريد', 'raid'), true);
  settings.set('g-dash-5', 'aiAdmin.alerts.raid', false);
  assert.strictEqual(await server.alertStaff(w.guild, 'ريد', 'raid'), false, 'raid type off');
  assert.strictEqual(await server.alertStaff(w.guild, 'سبام', 'spam:' + uid()), true, 'spam still on');
  settings.set('g-dash-5', 'aiAdmin.alerts.spam', false);
  assert.strictEqual(await server.alertStaff(w.guild, 'سبام', 'spam:' + uid()), false, 'spam type off');
  settings.set('g-dash-5', 'aiAdmin.alerts.alt', false);
  assert.strictEqual(await server.alertStaff(w.guild, 'بديل', 'alt:' + uid()), false, 'alt type off');
  assert.strictEqual(await server.alertStaff(w.guild, 'مشبوه', 'suspicious:' + uid()), true, 'suspicious still on');
  assert.strictEqual(await server.alertStaff(w.guild, 'مختلط', 'alt+suspicious:' + uid()), true,
    'mixed signals alert while any of their types is on');
  settings.set('g-dash-5', 'aiAdmin.alerts.suspicious', false);
  assert.strictEqual(await server.alertStaff(w.guild, 'مختلط', 'alt+suspicious:' + uid()), false,
    'mixed signals silent when both types off');
  settings.set('g-dash-5', 'aiAdmin.alerts.enabled', false);
  settings.set('g-dash-5', 'aiAdmin.alerts.raid', true);
  assert.strictEqual(await server.alertStaff(w.guild, 'ريد', 'raid'), false, 'master switch off wins');
});

test('voice tools off: tournaments/announcements/scheduling/search/summarize/translate/inactive refused', async () => {
  const w = world('g-dash-6');
  aiadmin._reset();
  settings.set('g-dash-6', 'aiAdmin.tools.tournaments', false);
  assert.strictEqual(await aiadmin.onMessage(w.msg('انشئ بطولة فورتنايت اسمها كأس الجمعة 16 لاعب')), 'info');
  assert.match(w.replies.at(-1).content, /البطولات بالكلام مقفلة/);
  assert.strictEqual(require('../src/db/repositories').tournaments.list('g-dash-6').length, 0, 'no tournament created');

  settings.set('g-dash-6', 'aiAdmin.tools.announcements', false);
  assert.strictEqual(await aiadmin.onMessage(w.msg('صيغ إعلان عن بطولة الليلة وانشره في قناة general')), 'info');
  assert.match(w.replies.at(-1).content, /الإعلانات بالكلام مقفلة/);

  settings.set('g-dash-6', 'aiAdmin.tools.scheduling', false);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ذكرني بعد ساعة بمراجعة التذاكر')), 'info');
  assert.match(w.replies.at(-1).content, /الجدولة بالكلام.*مقفلة/);
  assert.strictEqual(settings.get('g-dash-6').aiAdmin.reminders.length, 0, 'no reminder stored');

  settings.set('g-dash-6', 'aiAdmin.tools.search.enabled', false);
  assert.match(await server.searchMessages(w.guild, 'البطولة', { invoker: w.staff }), /البحث في رسائل القنوات مقفلة/);

  settings.set('g-dash-6', 'aiAdmin.tools.summarize.enabled', false);
  assert.strictEqual(await aiadmin.onMessage(w.msg('لخص قناة general اليوم')), 'info');
  assert.match(w.replies.at(-1).content, /تلخيص القنوات مقفلة/);

  settings.set('g-dash-6', 'aiAdmin.tools.translate.enabled', false);
  assert.strictEqual(await aiadmin.onMessage(w.msg('ترجم الى الانجليزية: «أهلًا»')), 'info');
  assert.match(w.replies.at(-1).content, /الترجمة مقفلة/);

  settings.set('g-dash-6', 'aiAdmin.inactive.enabled', false);
  assert.match(server.infoInactive(w.guild), /كشف الأعضاء الخاملين مقفل/);
});

test('message limits enforced: search + summarize fetch only the configured count', async () => {
  const w = world('g-dash-7');
  aiadmin._reset();
  settings.set('g-dash-7', 'aiAdmin.tools.search.messageLimit', 7);
  const out = await server.searchMessages(w.guild, 'البطولة', { invoker: w.staff });
  assert.match(out, /البطولة/);
  assert.deepStrictEqual(w.fetchLimits, [7], 'search fetched exactly the configured limit');
  settings.set('g-dash-7', 'aiAdmin.tools.summarize.messageLimit', 9);
  assert.strictEqual(await aiadmin.onMessage(w.msg('لخص قناة general اليوم')), 'info');
  assert.strictEqual(w.fetchLimits.at(-1), 9, 'summarize fetched exactly the configured limit');
  assert.strictEqual(server.clampLimit(500), 100);
  assert.strictEqual(server.clampLimit(1), 5);
});

test('suspicion: sensitivity low/normal/high, off switch, kind classification', () => {
  const w = world('g-dash-8');
  w.alice.user.avatar = 'same-hash';
  const mk = (id, username, ageMs, avatar = null) => M.makeMember(w.guild,
    { ...M.makeUser(id, username), avatar, createdTimestamp: Date.now() - ageMs }, 1);
  const avatarOnly = mk('444444444444444441', 'newcomer', 30 * 864e5, 'same-hash');
  const newOnly = mk('444444444444444442', 'freshface', 3600_000);
  const both = mk('444444444444444443', 'alice2', 3600_000, 'same-hash');
  const threeDays = mk('444444444444444444', 'youngone', 3 * 864e5);

  // normal = previous behaviour
  assert.strictEqual(server.suspicionAlert(w.guild, avatarOnly)?.kind, 'alt');
  assert.strictEqual(server.suspicionAlert(w.guild, newOnly), null, 'new account alone: no alert (normal)');
  assert.strictEqual(server.suspicionAlert(w.guild, both)?.kind, 'alt+suspicious');
  assert.strictEqual(server.suspicionAlert(w.guild, threeDays), null);

  settings.set('g-dash-8', 'aiAdmin.suspicion.sensitivity', 'high');
  assert.strictEqual(server.suspicionAlert(w.guild, newOnly)?.kind, 'suspicious', 'high: single signal alerts');
  assert.ok(server.suspicionAlert(w.guild, threeDays), 'high: account under 7 days counts');

  w.guild.members.cache.delete(both.id); // else avatarOnly matches two members
  settings.set('g-dash-8', 'aiAdmin.suspicion.sensitivity', 'low');
  assert.strictEqual(server.suspicionAlert(w.guild, avatarOnly), null, 'low: avatar alone not enough');
  assert.ok(server.suspicionAlert(w.guild, both), 'low: two signals incl. alt still alerts');

  settings.set('g-dash-8', 'aiAdmin.suspicion.enabled', false);
  assert.strictEqual(server.suspicionAlert(w.guild, both), null, 'detection off');
});

test('goals in morning report follow showGoals; goals board text unchanged', async () => {
  const w = world('g-dash-9');
  settings.set('g-dash-9', 'aiAdmin.goals', [{ text: 'نوصل 100 عضو', target: 100, current: 40 }]);
  assert.match(await server.buildDailyReport(w.guild), /نوصل 100 عضو/);
  settings.set('g-dash-9', 'aiAdmin.report.showGoals', false);
  assert.doesNotMatch(await server.buildDailyReport(w.guild), /نوصل 100 عضو/);
  assert.match(server.goalsText(w.guild), /40% \(40\/100\)/, 'on-demand goals still available');
});

test('smart welcome switch controls the known-game line', async () => {
  const w = world('g-dash-10');
  const welcome = require('../src/systems/welcome');
  const role = M.makeRole(w.guild, 'Fortnite', 3);
  const member = M.makeMember(w.guild, M.makeUser('777777777777777777', 'gamer'), 1);
  member.roles.cache.set(role.id, role);
  const welcomeCh = { id: 'ch-welcome', name: 'welcome', type: ChannelType.GuildText,
    isTextBased: () => true, send: async (m) => { w.sent.push(m); return { id: 'w1' }; } };
  const gameCh = { id: 'ch-fortnite', name: 'fortnite', type: ChannelType.GuildText, isTextBased: () => true };
  w.guild.channels.cache.set(welcomeCh.id, welcomeCh);
  w.guild.channels.cache.set(gameCh.id, gameCh);
  settings.set('g-dash-10', 'channels.welcome', welcomeCh.id);
  settings.set('g-dash-10', 'welcome.card', false);
  settings.set('g-dash-10', 'gameRoles.fortnite', role.id);
  await welcome.onJoin(member);
  assert.match(w.sent.at(-1).embeds[0].data.description, /جماعة/, 'smart line shown when on');
  settings.set('g-dash-10', 'aiAdmin.smartWelcome', false);
  await welcome.onJoin(member);
  assert.doesNotMatch(w.sent.at(-1).embeds[0].data.description, /جماعة/, 'plain welcome when off');
});

test('dashboard API: aiAdmin.* saving is admin-only; admin save sanitizes; no secret leaks', async () => {
  const { createApp } = require('../src/dashboard/app');
  const G = '100000000000000001';
  const fake = (permissions) => ({
    oauthConfigured: () => true,
    authorizeUrl: (r, s) => `https://discord.com/oauth2/authorize?redirect_uri=${encodeURIComponent(r)}&state=${s}`,
    inviteUrl: (g) => `https://discord.com/oauth2/authorize?client_id=x&guild_id=${g}`,
    exchangeCode: async () => ({ access_token: 'at', refresh_token: 'rt', expires_in: 604800 }),
    refreshToken: async () => ({ access_token: 'at2', refresh_token: 'rt2', expires_in: 604800 }),
    revokeToken: async () => null,
    userInfo: async () => ({ id: '400000000000000001', username: 'musafa', global_name: 'Musafa', avatar: null }),
    userGuilds: async () => [{ id: G, name: 'Gaming', icon: null, owner: false, permissions }],
    botGuildIds: async () => new Set([G]),
    guild: async (id) => ({ id, name: 'Gaming', icon: null, approximate_member_count: 42, approximate_presence_count: 7 }),
    channels: async () => [{ id: '200000000000000001', name: 'general', type: 0, position: 1, parent_id: null }],
    roles: async (g) => [{ id: g, name: '@everyone', position: 0 }],
    member: async (g, uid) => ({ user: { id: uid, username: 'u' } }),
  });
  const start = async (permissions) => {
    const app = createApp({ discord: fake(permissions), publicUrl: () => 'https://dash.example.com',
      commands: new Map(), logger: { info() {}, warn() {}, error() {} } });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    let cookie = '';
    const req = async (method, p, { body, csrf } = {}) => {
      const h = {}; if (cookie) h.Cookie = cookie;
      if (body !== undefined) h['Content-Type'] = 'application/json';
      if (csrf) h['X-CSRF-Token'] = csrf;
      const res = await fetch(base + p, { method, headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
      const sc = res.headers.get('set-cookie');
      if (sc) { const m = sc.match(/gbd_sid=([^;]*)/); if (m) cookie = m[1] ? `gbd_sid=${m[1]}` : ''; }
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* html */ }
      return { status: res.status, json, text, headers: res.headers };
    };
    return { srv, req, base };
  };
  const boot = async (permissions) => {
    const { srv, req } = await start(permissions);
    const login = await req('GET', '/auth/login');
    const state = new URL(login.headers.get('location')).searchParams.get('state');
    const cb = await req('GET', `/auth/callback?code=good&state=${state}`);
    assert.strictEqual(cb.status, 302);
    const csrf = (await req('GET', '/api/me')).json.csrf;
    return { srv, req, csrf };
  };

  const manage = await boot('32'); // Manage Server only
  try {
    const url = `/api/guilds/${G}/settings`;
    assert.strictEqual((await manage.req('PATCH', url,
      { body: { changes: { theme: 'light' } }, csrf: manage.csrf })).status, 200, 'ordinary settings still OK');
    const denied = await manage.req('PATCH', url,
      { body: { changes: { 'aiAdmin.report.hour': 8 } }, csrf: manage.csrf });
    assert.strictEqual(denied.status, 403, 'aiAdmin.* is admin-only');
    assert.strictEqual(denied.json.error, 'ADMIN_ONLY');
    assert.strictEqual(settings.get(G).aiAdmin.report.hour, 9, 'denied patch changed nothing');
  } finally { manage.srv.close(); }

  const admin = await boot('8'); // Administrator
  try {
    const url = `/api/guilds/${G}/settings`;
    const ok = await admin.req('PATCH', url, { csrf: admin.csrf, body: { changes: {
      'aiAdmin.report.days': [5, 1, 5],
      'aiAdmin.goals': [{ text: ' نوصل 100 عضو ', target: 100, current: 40, token: 'drop-me' }],
      'aiAdmin.suspicion.sensitivity': 'low',
    } } });
    assert.strictEqual(ok.status, 200, ok.text);
    assert.deepStrictEqual(settings.get(G).aiAdmin.report.days, [1, 5]);
    assert.deepStrictEqual(settings.get(G).aiAdmin.goals, [{ text: 'نوصل 100 عضو', target: 100, current: 40 }]);
    assert.ok(!ok.text.includes('test-secret-value-must-not-leak'), 'no env secret in settings response');
    assert.ok(!ok.text.includes('drop-me'), 'smuggled extra goal key not stored/echoed');
    const got = await admin.req('GET', url);
    assert.ok(!got.text.includes('test-secret-value-must-not-leak'), 'no env secret in GET settings');
  } finally { admin.srv.close(); }
});
