'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const templates = require('../src/systems/templates');
const raidGuard = require('../src/systems/raidGuard');
const minigames = require('../src/systems/minigames');
const weeklySummary = require('../src/systems/weeklySummary');
const profile = require('../src/commands/general/profile');
const { members } = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');

test('templates: five server types, gaming covers the three games', () => {
  const ids = templates.list().map((x) => x.id);
  assert.deepStrictEqual(ids, ['gaming', 'community', 'study', 'anime', 'support']);
  const names = JSON.stringify(templates.get('gaming'));
  for (const g of ['fortnite', 'free-fire', 'gta']) assert.ok(names.includes(g), g);
});

test('templates.plan skips existing channels/roles by name', () => {
  const guild = {
    channels: { cache: new Map([['1', { name: '💬・main-chat' }], ['2', { name: '📢 معلومات' }]]) },
    roles: { cache: new Map([['9', { name: '👑│Owner' }]]) },
  };
  const plan = templates.plan(guild, 'gaming');
  assert.ok(plan.skip.includes('💬・main-chat'));
  assert.ok(plan.skip.includes('@👑│Owner'));
  assert.ok(plan.create.includes('🪂・fortnite'));
  assert.strictEqual(templates.plan(guild, 'nope'), null);
});

test('templates.apply creates only missing items and fills empty settings', async () => {
  const createdChannels = [];
  const guild = {
    id: 'g-tpl',
    roles: {
      everyone: { id: 'everyone' },
      cache: new Map(),
      create: async ({ name }) => { const r = { id: `r-${name}`, name }; guild.roles.cache.set(r.id, r); return r; },
    },
    channels: {
      cache: new Map(),
      create: async (opts) => { const c = { id: `c-${createdChannels.length}`, ...opts }; createdChannels.push(c); guild.channels.cache.set(c.id, c); return c; },
    },
  };
  const first = await templates.apply(guild, 'study', 'bot1');
  assert.ok(first.created.length > 10);
  assert.strictEqual(first.reused.length, 0);
  assert.ok(settings.get('g-tpl').channels.welcome, 'welcome channel setting filled');
  const second = await templates.apply(guild, 'study', 'bot1');
  assert.strictEqual(second.created.length, 0, 'second apply creates nothing');
  assert.ok(second.reused.length > 10);
});

test('raidGuard.isRaid thresholds', () => {
  const cfg = { joinThreshold: 8, newAccountThreshold: 5, windowSeconds: 60 };
  const now = Date.now();
  const wave = (n, fresh) => Array.from({ length: n }, (_, i) => ({ ts: now - i * 1000, newAccount: i < fresh }));
  assert.strictEqual(raidGuard.isRaid(wave(3, 1), cfg, now).raid, false);
  assert.strictEqual(raidGuard.isRaid(wave(8, 0), cfg, now).raid, true);
  assert.strictEqual(raidGuard.isRaid(wave(6, 5), cfg, now).raid, true);
  const old = Array.from({ length: 20 }, () => ({ ts: now - 10 * 60_000, newAccount: true }));
  assert.strictEqual(raidGuard.isRaid(old, cfg, now).raid, false);
});

test('minigames: wheel costs and pays, guess and quiz reward coins', () => {
  members.addCoins('g-mg', 'u1', 100);
  const spin = minigames.playWheel('g-mg', 'u1');
  assert.strictEqual(spin.ok, true);
  assert.strictEqual(spin.balance, 100 - minigames.WHEEL_COST + spin.segment.coins);
  assert.strictEqual(minigames.playWheel('g-mg', 'u1').reason, 'cooldown');
  assert.strictEqual(minigames.playWheel('g-mg', 'broke').reason, 'coins');

  const s = minigames.startGuess('g-mg', 'u2');
  const before = members.get('g-mg', 'u2').coins;
  const wrong = s.answer === 1 ? 2 : 1;
  assert.ok(['higher', 'lower'].includes(minigames.guess('g-mg', 'u2', wrong).state));
  const win = minigames.guess('g-mg', 'u2', s.answer);
  assert.strictEqual(win.state, 'win');
  assert.strictEqual(members.get('g-mg', 'u2').coins, before + win.reward);

  const q = minigames.startQuiz('g-mg', 'u3');
  assert.strictEqual(minigames.answerQuiz('g-mg', 'u3', q.item.answer).state, 'win');
  assert.strictEqual(members.get('g-mg', 'u3').coins, 50);
});

test('weeklySummary.collect aggregates activity and new members', () => {
  members.touchActivity('g-sum', 'u1', { messages: 5, voiceMinutes: 30 });
  members.touchActivity('g-sum', 'u2', { messages: 2, voiceMinutes: 0 });
  const guild = {
    id: 'g-sum', name: 'Test', memberCount: 3,
    members: { cache: new Map([
      ['u1', { user: { bot: false }, joinedTimestamp: Date.now() - 864e5 }],
      ['u2', { user: { bot: false }, joinedTimestamp: Date.now() - 30 * 864e5 }],
      ['b1', { user: { bot: true }, joinedTimestamp: Date.now() }],
    ]) },
  };
  const stats = weeklySummary.collect(guild);
  assert.strictEqual(stats.messages, 7);
  assert.strictEqual(stats.voiceMinutes, 30);
  assert.strictEqual(stats.newMembers, 1);
  assert.strictEqual(stats.top[0].userId, 'u1');
  assert.ok(weeklySummary.embed(guild, stats).data.title.includes('Test'));
});

test('profile achievements derive from the member row', () => {
  const ach = profile.achievements({ level: 30, wins: 12, messages: 1500, voice_minutes: 700, daily_streak: 8, coins: 100 });
  assert.ok(ach.length >= 3 && ach.length <= 4);
  assert.deepStrictEqual(profile.achievements({ level: 0, wins: 0, messages: 0, voice_minutes: 0, daily_streak: 0, coins: 0 }), ['🌱 بداية الرحلة']);
});

test('profile card renders a PNG', async () => {
  const cards = require('../src/systems/cards');
  const png = await cards.profileCard({
    displayName: 'Mustafa Elnour', username: 'elnour2837', serverName: 'UCHIHA CLAN',
    level: 12, rank: 1, xpCurrent: 340, xpNeeded: 820, totalXp: 5230,
    coins: 2450, messages: 1830, voiceMinutes: 940, wins: 27, losses: 11, streak: 9,
    vipTier: 'gold', achievements: ['⭐ مستوى 10+', '🏆 10 انتصارات', '💬 1000 رسالة'],
  });
  assert.ok(Buffer.isBuffer(png) && png.length > 10_000);
  assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
});
