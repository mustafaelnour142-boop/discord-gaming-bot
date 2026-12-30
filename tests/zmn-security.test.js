'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const security = require('../src/systems/security');
const settings = require('../src/db/repositories/settings');
const { makeGuild, makeChannel, makeMember, makeUser, makeRole } = require('./_mocks');

/* ---------- pure: recordAction sliding window ---------- */

test('recordAction counts inside the window and expires old entries', () => {
  const s = new Map();
  assert.strictEqual(security.recordAction(s, 'k', 1000, 60_000), 1);
  assert.strictEqual(security.recordAction(s, 'k', 2000, 60_000), 2);
  assert.strictEqual(security.recordAction(s, 'k', 3000, 60_000), 3);
  // 61s after the first: the first two fell out of the 60s window
  assert.strictEqual(security.recordAction(s, 'k', 63_000, 60_000), 2);
  // keys are independent
  assert.strictEqual(security.recordAction(s, 'other', 63_000, 60_000), 1);
});

/* ---------- pure: evaluateJoin ---------- */

test('evaluateJoin flags new accounts and missing avatars only when configured', () => {
  const now = Date.now();
  const young = { createdTimestamp: now - 2 * 864e5, avatar: 'abc' };
  const old = { createdTimestamp: now - 90 * 864e5, avatar: 'abc' };
  const noPic = { createdTimestamp: now - 90 * 864e5, avatar: null };
  assert.deepStrictEqual(security.evaluateJoin(young, { minAccountDays: 7 }, now), ['newAccount']);
  assert.deepStrictEqual(security.evaluateJoin(old, { minAccountDays: 7 }, now), []);
  assert.deepStrictEqual(security.evaluateJoin(noPic, { minAccountDays: 7, requireAvatar: true }, now), ['noAvatar']);
  assert.deepStrictEqual(security.evaluateJoin(noPic, { minAccountDays: 7, requireAvatar: false }, now), []);
  assert.deepStrictEqual(
    security.evaluateJoin({ createdTimestamp: now, avatar: null }, { minAccountDays: 7, requireAvatar: true }, now),
    ['newAccount', 'noAvatar']);
  assert.deepStrictEqual(security.evaluateJoin(young, { minAccountDays: 0 }, now), []);
});

/* ---------- watchlist CRUD (in-memory DB, migration 021) ---------- */

test('watchlist add/list/isWatched/remove round-trip', () => {
  const g = 'g-watch';
  assert.strictEqual(security.isWatched(g, 'u1'), false);
  const row = security.addWatch(g, 'u1', 'admin1', 'مشبوه');
  assert.strictEqual(row.user_id, 'u1');
  assert.strictEqual(row.reason, 'مشبوه');
  assert.strictEqual(security.isWatched(g, 'u1'), true);
  security.addWatch(g, 'u2', 'admin1', null);
  assert.strictEqual(security.listWatch(g).length, 2);
  // re-adding replaces instead of duplicating
  security.addWatch(g, 'u1', 'admin2', 'سبب جديد');
  assert.strictEqual(security.listWatch(g).length, 2);
  assert.strictEqual(security.listWatch(g).find((r) => r.user_id === 'u1').reason, 'سبب جديد');
  assert.strictEqual(security.removeWatch(g, 'u1'), true);
  assert.strictEqual(security.removeWatch(g, 'u1'), false);
  assert.strictEqual(security.isWatched(g, 'u1'), false);
  // guilds are isolated
  assert.strictEqual(security.isWatched('g-other', 'u2'), false);
});

/* ---------- anti-nuke behaviour with mocks ---------- */

function setupGuild() {
  const guild = makeGuild();
  const logs = makeChannel(guild, 'logs');
  const sent = [];
  logs.send = async (p) => { sent.push(p); return { id: 'm1' }; };
  settings.set(guild.id, 'channels.logs', logs.id);
  const actor = makeMember(guild, makeUser('actor1'));
  const timeouts = [];
  actor.timeout = async (ms) => { timeouts.push(ms); };
  return { guild, logs, sent, actor, timeouts };
}

test('anti-nuke: threshold of bans triggers timeout punishment + alert with undo button', async () => {
  const { guild, sent, timeouts } = setupGuild();
  settings.set(guild.id, 'security', { enabled: true, windowSeconds: 60, banThreshold: 3, punishment: 'timeout', timeoutMinutes: 30 });
  const entry = { actionType: 'ban', executorId: 'actor1', targetId: 'victim' };
  assert.strictEqual((await security.onAuditAction(guild, entry)).triggered, false);
  assert.strictEqual((await security.onAuditAction(guild, entry)).triggered, false);
  const third = await security.onAuditAction(guild, entry);
  assert.strictEqual(third.triggered, true);
  assert.strictEqual(third.count, 3);
  assert.strictEqual(third.punishment, 'timeout');
  assert.deepStrictEqual(timeouts, [30 * 60_000]);
  assert.strictEqual(sent.length, 1);
  const btn = sent[0].components[0].components[0];
  assert.strictEqual(btn.data.custom_id, 'sec:undo:actor1');
  // counter reset after punishment: next ban starts a fresh window
  assert.strictEqual((await security.onAuditAction(guild, entry)).count, 1);
});

test('anti-nuke: owner and trusted roles are exempt, instant protections fire at once', async () => {
  const { guild, timeouts } = setupGuild();
  const trusted = makeRole(guild, 'Trusted');
  const mod = makeMember(guild, makeUser('mod1'));
  mod.roles.cache.set(trusted.id, trusted);
  settings.set(guild.id, 'security', { enabled: true, banThreshold: 1, punishment: 'timeout', trustedRoles: [trusted.id] });
  assert.strictEqual((await security.onAuditAction(guild, { actionType: 'ban', executorId: guild.ownerId })).exempt, true);
  assert.strictEqual((await security.onAuditAction(guild, { actionType: 'ban', executorId: 'mod1' })).exempt, true);
  const instant = await security.onAuditAction(guild, { actionType: 'botAdd', executorId: 'actor1', targetId: 'evilbot' });
  assert.strictEqual(instant.triggered, true);
  assert.strictEqual(timeouts.length, 1);
  // disabling the instant protection lets it pass
  settings.set(guild.id, 'security.protectBotAdd', false);
  assert.strictEqual((await security.onAuditAction(guild, { actionType: 'botAdd', executorId: 'actor1' })).triggered, false);
  // unknown action types are ignored
  assert.strictEqual((await security.onAuditAction(guild, { actionType: 'messageDelete', executorId: 'actor1' })).triggered, false);
});

test('anti-nuke: stripRoles removes only dangerous roles', async () => {
  const { guild, actor } = setupGuild();
  const { PermissionFlagsBits, PermissionsBitField } = require('discord.js');
  const admin = makeRole(guild, 'Admin');
  admin.permissions = new PermissionsBitField(PermissionFlagsBits.Administrator);
  const plain = makeRole(guild, 'Member');
  plain.permissions = new PermissionsBitField(PermissionFlagsBits.SendMessages);
  actor.roles.cache.set(admin.id, admin);
  actor.roles.cache.set(plain.id, plain);
  settings.set(guild.id, 'security', { enabled: true, punishment: 'stripRoles' });
  const res = await security.onAuditAction(guild, { actionType: 'adminGrant', executorId: 'actor1', targetId: 'x' });
  assert.strictEqual(res.triggered, true);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(actor.roles.cache.has(admin.id), false);
  assert.strictEqual(actor.roles.cache.has(plain.id), true);
});

/* ---------- join guard behaviour ---------- */

test('join guard: quarantine action adds the role and reports reasons', async () => {
  const { guild, sent } = setupGuild();
  const quarantine = makeRole(guild, 'Quarantine');
  settings.set(guild.id, 'joinGuard', { enabled: true, minAccountDays: 7, requireAvatar: true, action: 'quarantine', quarantineRoleId: quarantine.id });
  const user = makeUser('newbie');
  user.createdTimestamp = Date.now() - 864e5;
  user.avatar = null;
  const member = makeMember(guild, user);
  const res = await security.onJoinGuard(member);
  assert.strictEqual(res.ok, false);
  assert.deepStrictEqual(res.reasons, ['newAccount', 'noAvatar']);
  assert.strictEqual(res.action, 'quarantine');
  assert.strictEqual(member.roles.cache.has(quarantine.id), true);
  assert.strictEqual(sent.length, 1);
});

test('join guard: clean member passes, disabled guard is inert, bots skipped', async () => {
  const { guild } = setupGuild();
  settings.set(guild.id, 'joinGuard', { enabled: true, minAccountDays: 7, action: 'kick' });
  const old = makeUser('veteran');
  old.createdTimestamp = Date.now() - 365 * 864e5;
  old.avatar = 'pic';
  assert.deepStrictEqual(await security.onJoinGuard(makeMember(guild, old)), { ok: true, reasons: [] });
  const bot = makeUser('somebot');
  bot.bot = true;
  bot.createdTimestamp = Date.now();
  assert.strictEqual((await security.onJoinGuard(makeMember(guild, bot))).ok, true);
  settings.set(guild.id, 'joinGuard.enabled', false);
  const young = makeUser('young');
  young.createdTimestamp = Date.now();
  assert.strictEqual((await security.onJoinGuard(makeMember(guild, young))).ok, true);
});

/* ---------- notifyWatch ---------- */

test('notifyWatch alerts only for watchlisted users', async () => {
  const { guild, sent } = setupGuild();
  assert.strictEqual(await security.notifyWatch(guild, 'ghost', 'دخل السيرفر'), false);
  security.addWatch(guild.id, 'ghost', 'admin1', 'مراقبة');
  assert.strictEqual(await security.notifyWatch(guild, 'ghost', 'دخل السيرفر'), true);
  assert.strictEqual(sent.length, 1);
});
