'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection } = require('discord.js');
const automod = require('../src/systems/automod');
const { moderation } = require('../src/db/repositories');

let seq = 0;
function msg(guildId, userId, content) {
  const m = {
    id: String(++seq), content,
    guild: { id: guildId, ownerId: 'owner1', channels: { cache: new Map() } },
    author: { id: userId, bot: false },
    client: { user: { id: 'bot1' } },
    mentions: { users: { size: 0 }, roles: { size: 0 } },
    deleted: false,
    delete: async () => { m.deleted = true; },
    channel: { id: 'chan1', send: async () => ({ delete: async () => {} }) },
    member: null,
  };
  m.member = {
    id: userId, guild: m.guild, moderatable: true, timeouts: [],
    roles: { cache: new Collection() },
    permissions: { has: () => false, any: () => false },
    timeout: async (ms) => { m.member.timeouts.push(ms); },
  };
  return m;
}

test('identical repeats sent slowly are spam: deleted + warned', async () => {
  const g = 'g-spam1';
  const sent = [];
  for (let i = 0; i < 6; i++) {
    const m = msg(g, 'u1', 'سبام تجربة');
    sent.push(m);
    await automod.check(m);
  }
  assert.ok(sent[2].deleted, 'third identical message removed');
  assert.ok(sent[0].deleted && sent[1].deleted, 'earlier copies removed too');
  assert.ok(moderation.countWarns(g, 'u1') >= 1, 'warning recorded');
});

test('different messages are not repeat spam', async () => {
  const g = 'g-spam2';
  for (const c of ['مرحبا', 'كيف الحال', 'تمام شكرا', 'نلعب اليوم؟']) {
    const m = msg(g, 'u2', c);
    assert.strictEqual(await automod.check(m), false);
    assert.strictEqual(m.deleted, false);
  }
});
