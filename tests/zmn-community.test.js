'use strict';
/** ZMN community pack: pure helpers (healthScore, dailyDhikr, planRestore, buildEmbedData, parsers). */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const community = require('../src/systems/communityPlus');
const { ChannelType } = require('discord.js');

test('healthScore: empty guild is 0, thriving guild is high, always 0-100', () => {
  assert.strictEqual(community.healthScore({}).score, 0);
  assert.strictEqual(community.healthScore({ members: 0, online: 5, active7d: 5 }).score, 0);
  const great = community.healthScore({ members: 100, online: 60, active7d: 90, messages7d: 9000, voiceMinutes7d: 20000, openTickets: 0, openReports: 0 });
  assert.ok(great.score >= 90, `expected >=90, got ${great.score}`);
  assert.strictEqual(great.grade, 'ممتاز');
  const dead = community.healthScore({ members: 100, online: 0, active7d: 1, messages7d: 2, voiceMinutes7d: 0, openTickets: 20, openReports: 20 });
  assert.ok(dead.score < 30, `expected <30, got ${dead.score}`);
  // breakdown parts sum to the score (within rounding) and respect their caps
  const sum = Object.values(great.breakdown).reduce((a, p) => a + p.points, 0);
  assert.ok(Math.abs(sum - great.score) <= 1);
  for (const p of Object.values(great.breakdown)) assert.ok(p.points >= 0 && p.points <= p.max);
});

test('healthScore: more activity helps, backlog hurts, junk input is safe', () => {
  const base = { members: 50, online: 10, active7d: 10, messages7d: 100, voiceMinutes7d: 300, openTickets: 0, openReports: 0 };
  const busier = community.healthScore({ ...base, active7d: 40, messages7d: 2000, voiceMinutes7d: 6000 });
  assert.ok(busier.score > community.healthScore(base).score);
  const backlogged = community.healthScore({ ...base, openTickets: 10, openReports: 10 });
  assert.ok(backlogged.score < community.healthScore(base).score);
  assert.ok(backlogged.breakdown.support.points < community.healthScore(base).breakdown.support.points);
  const junk = community.healthScore({ members: -5, online: 'x', active7d: null, messages7d: NaN });
  assert.ok(junk.score >= 0 && junk.score <= 100);
});

test('dailyDhikr: deterministic per day, cycles through the list', () => {
  const a = community.dailyDhikr(new Date('2026-12-30T10:00:00Z'));
  const b = community.dailyDhikr('2026-12-30');
  assert.strictEqual(a.index, b.index);
  assert.strictEqual(a.text, b.text);
  assert.strictEqual(a.day, '2026-12-30');
  const next = community.dailyDhikr(new Date('2026-12-31T00:00:00Z'));
  assert.strictEqual(next.index, (a.index + 1) % community.ADHKAR.length);
  const seen = new Set();
  for (let i = 0; i < community.ADHKAR.length; i++) {
    seen.add(community.dailyDhikr(new Date(Date.UTC(2026, 0, 1 + i))).index);
  }
  assert.strictEqual(seen.size, community.ADHKAR.length, 'full cycle covers every dhikr');
  for (const d of community.ADHKAR) assert.ok(d.text && d.source && ['dhikr', 'ayah'].includes(d.type));
});

test('planRestore: add-only diff by role name and channel name+type', () => {
  const snapshot = {
    roles: [{ name: 'Admin' }, { name: 'Mod' }, { name: 'admin' }, { name: 'Member' }],
    channels: [
      { name: 'chat', type: ChannelType.GuildText, parent: '💬' },
      { name: '💬', type: ChannelType.GuildCategory, parent: null },
      { name: 'Lobby', type: ChannelType.GuildVoice, parent: null },
      { name: 'chat', type: ChannelType.GuildVoice, parent: null },
    ],
  };
  const existing = {
    roles: [{ name: 'ADMIN' }, { name: 'Member' }],
    channels: [
      { name: 'Chat', type: ChannelType.GuildText },
      { name: 'Lobby', type: ChannelType.GuildVoice },
    ],
  };
  const plan = community.planRestore(snapshot, existing);
  assert.deepStrictEqual(plan.rolesToCreate.map((r) => r.name), ['Mod'], 'existing + in-snapshot duplicates skipped');
  assert.deepStrictEqual(
    plan.channelsToCreate.map((c) => `${c.name}:${c.type}`),
    [`💬:${ChannelType.GuildCategory}`, `chat:${ChannelType.GuildVoice}`],
    'same name with a different type is still created',
  );
  assert.strictEqual(plan.rolesSkipped, 3);
  assert.strictEqual(plan.channelsSkipped, 2);
  const empty = community.planRestore(snapshot, { roles: [], channels: [] });
  assert.strictEqual(empty.rolesToCreate.length, 3);
  assert.strictEqual(community.planRestore(null, null).rolesToCreate.length, 0);
});

test('buildEmbedData: sanitizes, converts color, drops bad urls/fields', () => {
  const data = community.buildEmbedData({
    title: '  مرحبا  ', description: 'وصف', color: '#8b5cf6', footer: 'تذييل',
    image: 'https://example.com/a.png', thumbnail: 'not-a-url',
    fields: [{ name: 'أ', value: '١', inline: true }, { name: '', value: 'x' }, { name: 'ب', value: '' }, null],
  });
  assert.strictEqual(data.title, 'مرحبا');
  assert.strictEqual(data.color, 0x8b5cf6);
  assert.deepStrictEqual(data.footer, { text: 'تذييل' });
  assert.deepStrictEqual(data.image, { url: 'https://example.com/a.png' });
  assert.strictEqual(data.thumbnail, undefined);
  assert.deepStrictEqual(data.fields, [{ name: 'أ', value: '١', inline: true }]);
  assert.strictEqual(community.buildEmbedData({ title: 'x', color: 0x123456 }).color, 0x123456);
  assert.strictEqual(community.buildEmbedData({ title: 'x', color: 'red' }).color, undefined);
  assert.strictEqual(community.buildEmbedData({ title: 'x', color: -1 }).color, undefined);
});

test('buildEmbedData: Discord limits and empty input', () => {
  const data = community.buildEmbedData({
    title: 't'.repeat(300), description: 'd'.repeat(5000),
    fields: Array.from({ length: 30 }, (_, i) => ({ name: `n${i}`.repeat(200), value: 'v'.repeat(2000) })),
  });
  assert.strictEqual(data.title.length, 256);
  assert.ok(data.description.length <= 4096);
  assert.ok(data.fields.length <= 25);
  const total = data.title.length + data.description.length
    + data.fields.reduce((a, f) => a + f.name.length + f.value.length, 0);
  assert.ok(total <= 6000, `total ${total} exceeds 6000`);
  assert.throws(() => community.buildEmbedData({}), /zmn\.embedEmpty/);
  assert.throws(() => community.buildEmbedData({ color: '#fff', thumbnail: 'x' }), /zmn\.embedEmpty/);
  assert.ok(community.buildEmbedData({ image: 'https://example.com/a.png' }).image);
});

test('parseReactionPairs + emojiKey: mentions, custom emoji, dedupe, cap', () => {
  const pairs = community.parseReactionPairs('🎮 <@&111> | 🔥 <@&222>, <:pepe:333> <@&444> 🎮 <@&555>');
  assert.deepStrictEqual(pairs.map((p) => [p.emojiKey, p.roleId]), [['🎮', '111'], ['🔥', '222'], ['333', '444']]);
  assert.strictEqual(community.emojiKey('<a:wave:999>'), '999');
  assert.strictEqual(community.emojiKey(' ⭐ '), '⭐');
  assert.deepStrictEqual(community.parseReactionPairs('no pairs here'), []);
  const many = community.parseReactionPairs(Array.from({ length: 30 }, (_, i) => `e${i} <@&${1000 + i}>`).join(' '));
  assert.strictEqual(many.length, 20);
});
