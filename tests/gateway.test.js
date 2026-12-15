'use strict';
// A shard that silently drops must NOT look healthy: client.isReady()/ws.status stay "Ready" in discord.js after a disconnect.
const test = require('node:test');
const assert = require('node:assert');
const { Status } = require('discord.js');
const { gatewayState } = require('../src/index');

const fake = (statuses, wsReady = true) => ({
  isReady: () => wsReady,
  ws: { shards: new Map(statuses.map((s, i) => [i, { id: i, status: s, ping: 20 }])) },
});

test('gatewayState: ready only when every shard is Ready', () => {
  assert.strictEqual(gatewayState(fake([Status.Ready])).ready, true);
  assert.strictEqual(gatewayState(fake([Status.Ready, Status.Ready])).ready, true);
});

test('gatewayState: a disconnected/reconnecting shard is not ready even though client.isReady() is true', () => {
  for (const st of [Status.Disconnected, Status.Reconnecting, Status.Connecting, Status.Resuming, Status.Identifying]) {
    const g = gatewayState(fake([st]));
    assert.strictEqual(g.ready, false, 'status ' + st);
    assert.strictEqual(g.shards[0].status, st);
  }
  assert.strictEqual(gatewayState(fake([Status.Ready, Status.Disconnected])).ready, false);
});

test('gatewayState: no client / no shards is not ready', () => {
  assert.strictEqual(gatewayState(null).ready, false);
  assert.strictEqual(gatewayState(fake([])).ready, false);
});
