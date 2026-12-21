'use strict';
/** Public-launch layer: legal pages, onboarding, error alerts, guild data cleanup. No network. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
delete process.env.ERROR_WEBHOOK_URL;
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType, Collection } = require('discord.js');
require('../src/db').init(':memory:');
const { run, all } = require('../src/db/repositories/_base');
const { createApp } = require('../src/dashboard/app');
const alerts = require('../src/utils/alerts');
const guildCreate = require('../src/events/guildCreate');
const guildDelete = require('../src/events/guildDelete');
const { Routes } = require('discord.js');
const registerCommands = require('../src/utils/registerCommands');

test('legal pages: /privacy and /terms are public, Arabic + English summary', async (t) => {
  const discord = {
    oauthConfigured: () => false,
    inviteUrl: () => 'https://discord.com/oauth2/authorize?client_id=x',
    botGuildIds: async () => new Set(),
  };
  const app = createApp({ discord, publicUrl: () => 'https://dash.example.com', logger: { info() {}, warn() {}, error() {} }, health: () => ({ ok: true, bot: { guilds: 7 } }) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [path, needle] of [['/privacy', 'سياسة الخصوصية'], ['/terms', 'شروط الاستخدام']]) {
    const res = await fetch(base + path);
    assert.strictEqual(res.status, 200, path);
    const html = await res.text();
    assert.ok(html.includes(needle), `${path} has Arabic title`);
    assert.ok(html.includes('English summary'), `${path} has English summary`);
    assert.ok(html.includes('/privacy') && html.includes('/terms'), `${path} cross-links legal pages`);
    assert.ok(html.includes('Mustafa Elnour') && html.includes('instagram.com/eln0ur_') && html.includes('tiktok.com/@eln0ur_1'), `${path} carries designer credit`);
  }
  const me = await (await fetch(`${base}/api/me`)).json();
  assert.strictEqual(me.botGuilds, 7, '/api/me exposes public guild count');
  const privacy = await (await fetch(`${base}/privacy`)).text();
  for (const topic of ['XP', 'التذاكر', 'Gemini', 'تُحذف بيانات ذلك السيرفر']) {
    assert.ok(privacy.includes(topic), `privacy mentions ${topic}`);
  }
});

test('alerts: no webhook env = no-op; dedupe + sanitize secrets', async () => {
  alerts._reset();
  assert.strictEqual(await alerts.sendAlert('test', new Error('boom'), { env: {} }), false);

  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push([url, JSON.parse(opts.body)]); return { ok: true, status: 204 }; };
  const env = { ERROR_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/secret-token' };
  const err = new Error('failed with token abcdefghijklmnopqrstuvwx.abcdef.abcdefghijklmnopqrstuvwxyz0123456789\nstack line');
  assert.strictEqual(await alerts.sendAlert('uncaughtException', err, { env, fetchImpl, now: 1_000_000 }), true);
  assert.strictEqual(calls.length, 1);
  assert.ok(!calls[0][1].content.includes('abcdefghijklmnopqrstuvwxyz0123456789'), 'token redacted');
  assert.ok(!calls[0][1].content.includes('stack line'), 'no stack trace');
  assert.deepStrictEqual(calls[0][1].allowed_mentions, { parse: [] });
  // same alert again inside dedupe window / min interval: suppressed
  assert.strictEqual(await alerts.sendAlert('uncaughtException', err, { env, fetchImpl, now: 1_001_000 }), false);
  assert.strictEqual(calls.length, 1);
  // webhook failure never throws
  alerts._reset();
  const badFetch = async () => { throw new Error('network down'); };
  assert.strictEqual(await alerts.sendAlert('x', new Error('y'), { env, fetchImpl: badFetch, now: 2_000_000 }), false);
});

function fakeGuild({ ownerDmOk = true } = {}) {
  const sent = { dm: [], channel: [] };
  const text = {
    id: 'c1', type: ChannelType.GuildText, position: 0,
    permissionsFor: () => ({ has: () => true }),
    send: async (m) => { sent.channel.push(m); },
  };
  return {
    id: '900000000000000001', name: 'New Guild', available: true,
    members: { fetch: async () => {}, me: { id: 'bot' } },
    systemChannel: text,
    channels: { cache: new Collection([['c1', text]]) },
    fetchOwner: async () => ({
      send: async (m) => { if (!ownerDmOk) throw new Error('DMs closed'); sent.dm.push(m); },
    }),
    sent,
  };
}

test('guildCreate onboarding: DMs owner, falls back to first writable channel', async () => {
  const g1 = fakeGuild();
  await guildCreate.execute({}, g1);
  assert.strictEqual(g1.sent.dm.length, 1);
  assert.strictEqual(g1.sent.channel.length, 0);
  const embed = g1.sent.dm[0].embeds[0].data;
  assert.ok(embed.title.includes('New Guild'));
  assert.ok(embed.description.includes('/setup quick'));
  assert.ok(embed.description.includes('/privacy'));
  assert.ok(embed.description.includes('Mustafa Elnour') && embed.description.includes('instagram.com/eln0ur_'), 'onboarding carries designer credit');

  const g2 = fakeGuild({ ownerDmOk: false });
  await guildCreate.execute({}, g2);
  assert.strictEqual(g2.sent.dm.length, 0);
  assert.strictEqual(g2.sent.channel.length, 1);
});

test('guildDelete: deletes only that guild data (incl. children/backups/audit), skips unavailable', async () => {
  const G = '910000000000000001'; const OTHER = '910000000000000002';
  for (const g of [G, OTHER]) {
    run('INSERT INTO guild_settings (guild_id, data) VALUES (?, ?)', g, '{}');
    run('INSERT INTO members (guild_id, user_id, xp) VALUES (?, ?, ?)', g, 'u1', 10);
    run('INSERT INTO backups (guild_id, file, created_by, created_at) VALUES (?, ?, ?, ?)', g, 'f.json', 'u1', 1);
    run('INSERT INTO dashboard_audit (guild_id, user_id, action, created_at) VALUES (?, ?, ?, ?)', g, 'u1', 'x', 1);
  }
  const poll = run('INSERT INTO polls (guild_id, channel_id, question, author_id, created_at) VALUES (?, ?, ?, ?, ?)', G, 'c', 'q?', 'u1', 1);
  run('INSERT INTO poll_votes (poll_id, user_id, option_idx) VALUES (?, ?, ?)', poll.lastInsertRowid, 'u1', 0);

  // unavailable (outage) must not delete
  await guildDelete.execute({}, { id: G, name: 'Gone?', available: false });
  assert.strictEqual(all('SELECT * FROM members WHERE guild_id = ?', G).length, 1);

  await guildDelete.execute({}, { id: G, name: 'Gone', available: true });
  for (const table of ['guild_settings', 'members', 'backups', 'dashboard_audit', 'polls']) {
    assert.strictEqual(all(`SELECT * FROM ${table} WHERE guild_id = ?`, G).length, 0, `${table} cleaned`);
  }
  assert.strictEqual(all('SELECT * FROM poll_votes WHERE poll_id = ?', poll.lastInsertRowid).length, 0, 'child rows cleaned');
  assert.strictEqual(all('SELECT * FROM members WHERE guild_id = ?', OTHER).length, 1, 'other guild untouched');
});

test('registerGlobalCommands: opt-in only, global PUT then guild clear, once per process, failure-safe', async () => {
  const client = {
    user: { id: 'app1' },
    commands: new Collection([
      ['ping', { data: { toJSON: () => ({ name: 'ping', description: 'pong' }) } }],
      ['help', { data: { toJSON: () => ({ name: 'help', description: 'help' }) } }],
    ]),
  };
  const base = { token: 'tok', clientId: 'app1', guildId: 'guild1' };

  // disabled: no REST calls, and the once-guard is not consumed
  registerCommands._reset();
  const calls = [];
  const rest = { put: async (route, opts) => { calls.push([route, opts]); return opts.body; } };
  assert.strictEqual(await registerCommands.registerGlobalCommands(client, { ...base, env: {}, rest }), false);
  assert.strictEqual(calls.length, 0);

  // enabled: global registration first, then clear guild-scoped commands
  assert.strictEqual(await registerCommands.registerGlobalCommands(client, { ...base, env: { REGISTER_GLOBAL_COMMANDS: 'true' }, rest }), true);
  assert.strictEqual(calls.length, 2);
  assert.strictEqual(calls[0][0], Routes.applicationCommands('app1'));
  assert.deepStrictEqual(calls[0][1].body.map((c) => c.name), ['ping', 'help']);
  assert.strictEqual(calls[1][0], Routes.applicationGuildCommands('app1', 'guild1'));
  assert.deepStrictEqual(calls[1][1].body, []);

  // once per process: second call is a no-op
  assert.strictEqual(await registerCommands.registerGlobalCommands(client, { ...base, env: { REGISTER_GLOBAL_COMMANDS: 'true' }, rest }), false);
  assert.strictEqual(calls.length, 2);

  // global failure: returns false, does not throw, guild commands left untouched
  registerCommands._reset();
  const failCalls = [];
  const failRest = { put: async (route) => { failCalls.push(route); throw new Error('discord down'); } };
  assert.strictEqual(await registerCommands.registerGlobalCommands(client, { ...base, env: { REGISTER_GLOBAL_COMMANDS: 'true' }, rest: failRest }), false);
  assert.deepStrictEqual(failCalls, [Routes.applicationCommands('app1')]);

  // guild-clear failure after global success: still true, does not throw
  registerCommands._reset();
  const halfRest = { put: async (route, opts) => { if (route.includes('/guilds/')) throw new Error('nope'); return opts.body; } };
  assert.strictEqual(await registerCommands.registerGlobalCommands(client, { ...base, env: { REGISTER_GLOBAL_COMMANDS: 'TRUE' }, rest: halfRest }), true);

  // clears guild-scoped commands in EVERY served guild (+ stale GUILD_ID attempt),
  // one guild failing neither stops the rest nor fails the whole registration
  registerCommands._reset();
  const multiClient = {
    ...client,
    guilds: { cache: new Collection([['g1', { id: 'g1' }], ['g2', { id: 'g2' }], ['g3', { id: 'g3' }]]) },
  };
  const multiCalls = [];
  const multiRest = {
    put: async (route, opts) => {
      multiCalls.push([route, opts]);
      if (route === Routes.applicationGuildCommands('app1', 'g2')) throw new Error('missing access');
      return opts.body;
    },
  };
  assert.strictEqual(
    await registerCommands.registerGlobalCommands(multiClient, { ...base, guildId: 'staleGuild', env: { REGISTER_GLOBAL_COMMANDS: 'true' }, rest: multiRest }),
    true,
  );
  assert.strictEqual(multiCalls[0][0], Routes.applicationCommands('app1'), 'global first');
  assert.deepStrictEqual(
    multiCalls.slice(1).map(([route]) => route),
    ['g1', 'g2', 'g3', 'staleGuild'].map((id) => Routes.applicationGuildCommands('app1', id)),
    'every cached guild cleared, stale GUILD_ID attempted last',
  );
  assert.ok(multiCalls.slice(1).every(([, opts]) => Array.isArray(opts.body) && opts.body.length === 0));

  // GUILD_ID already in cache: cleared once, not twice
  registerCommands._reset();
  const dedupeCalls = [];
  const dedupeRest = { put: async (route, opts) => { dedupeCalls.push(route); return opts.body; } };
  assert.strictEqual(
    await registerCommands.registerGlobalCommands(multiClient, { ...base, guildId: 'g1', env: { REGISTER_GLOBAL_COMMANDS: 'true' }, rest: dedupeRest }),
    true,
  );
  assert.strictEqual(dedupeCalls.filter((r) => r === Routes.applicationGuildCommands('app1', 'g1')).length, 1);
  assert.strictEqual(dedupeCalls.length, 4, 'global + 3 guilds');
});
