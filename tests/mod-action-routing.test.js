'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const defaults = require('../src/config/defaults');
const schema = require('../src/dashboard/schema');

test('mod action channels: defaults exist for kick/ban/warn/timeout', () => {
  assert.deepEqual(Object.keys(defaults.logging.actionChannels).sort(), ['ban', 'kick', 'timeout', 'warn']);
  for (const v of Object.values(defaults.logging.actionChannels)) assert.equal(v, null);
});

test('mod action channels: dashboard schema allows editing each one', () => {
  const s = schema.buildSchema();
  for (const k of ['kick', 'ban', 'warn', 'timeout']) assert.ok(s[`logging.actionChannels.${k}`], k);
});

test('mod action routing: logging discovers action-named channels and callers pass the action', () => {
  const logging = fs.readFileSync(path.join(__dirname, '..', 'src/systems/logging.js'), 'utf8');
  assert.match(logging, /actionChannels/);
  assert.match(logging, /time-out/);
  const moderation = fs.readFileSync(path.join(__dirname, '..', 'src/systems/moderation.js'), 'utf8');
  assert.match(moderation, /\{ action \}/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'src/dashboard/public/app.js'), 'utf8');
  for (const k of ['kick', 'ban', 'warn', 'timeout']) assert.match(app, new RegExp(`logging\\.actionChannels\\.${k}`));
});

// Behavioural: action channels are read-only for members (@everyone Send
// denied, staff only) and the bot role has no Administrator, so the bot is
// locked out of e.g. #warn unless it repairs its own overwrite. Regression
// for the live warn test that landed nowhere.
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
require('../src/db').init(':memory:');
const logging = require('../src/systems/logging');
const settingsRepo = require('../src/db/repositories/settings');

function mockGuild(id, { canRepair }) {
  const sent = [];
  let repaired = false;
  const warn = {
    id: 'warn1', name: 'warn', isTextBased: () => true,
    permissionsFor: () => ({ has: () => repaired }),
    permissionOverwrites: { create: async () => { if (!canRepair) throw new Error('Missing Permissions'); repaired = true; } },
    send: async () => { if (!repaired) throw new Error('Missing Permissions'); sent.push('warn'); },
  };
  const logs = {
    id: 'logs1', name: 'logs', isTextBased: () => true,
    permissionsFor: () => ({ has: () => true }),
    send: async () => { sent.push('logs'); },
  };
  const guild = {
    id, name: 'UCHIHA CLAN',
    channels: { cache: new Map([[warn.id, warn], [logs.id, logs]]), fetch: async (cid) => guild.channels.cache.get(cid) || null },
    members: { me: { id: 'bot1', permissions: { has: () => canRepair } } },
  };
  settingsRepo.set(id, 'channels.logs', logs.id);
  return { guild, sent };
}

test('warn log repairs bot overwrite in read-only #warn and lands there', async () => {
  const { guild, sent } = mockGuild('g-route1', { canRepair: true });
  const ok = await logging.send(guild, 'moderation', logging.make(guild, 'warning', 'warn'), [], { action: 'warn' });
  assert.equal(ok, true);
  assert.deepEqual(sent, ['warn']);
});

test('warn log falls back to logs channel when #warn cannot be repaired', async () => {
  const { guild, sent } = mockGuild('g-route2', { canRepair: false });
  const ok = await logging.send(guild, 'moderation', logging.make(guild, 'warning', 'warn'), [], { action: 'warn' });
  assert.equal(ok, true);
  assert.deepEqual(sent, ['logs']);
});
