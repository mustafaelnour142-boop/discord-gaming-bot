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
