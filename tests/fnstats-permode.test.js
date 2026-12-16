'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnstats-permode-'));
process.env.DATABASE_PATH = path.join(tmp, 't.sqlite'); process.env.DB_DRIVER = 'sqlite';
require('../src/db').init(process.env.DATABASE_PATH);
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const fn = require('../src/systems/fnstats');
const G = '1579550723077570581';
function addCounted(userId, mode, score) {
  const id = repo.fnstats.entries.add(G, { userId, mode, epicName: 'E', wins: 10, winRate: 10, top10: 30, top25: 50, matches: 100, avgElims: 3, totalElims: 300, score, tier: 'x', status: 'counted', flags: [] });
  repo.fnstats.entries.update(G, id, { active: 1 });
}
addCounted('700000000000000001', 'zero_build', 60);
addCounted('700000000000000002', 'build', 40);
const members = [
  { id: '700000000000000001', displayName: 'Zed' },
  { id: '700000000000000002', displayName: 'Beta' },
  { id: '700000000000000003', displayName: 'Alpha' },
  { id: 'b', bot: true, displayName: 'Bot' },
];

test('per-mode list: rated in THAT mode first, everyone else (incl. rated elsewhere) after, alphabetical', () => {
  const b = fn.allMembersList(G, members, new Map(), 'build');
  assert.deepEqual(b.map((m) => [m.id, m.rated]), [['700000000000000002', true], ['700000000000000003', false], ['700000000000000001', false]]);
  const z = fn.allMembersList(G, members, new Map(), 'zero_build');
  assert.deepEqual(z.filter((m) => m.rated).map((m) => m.id), ['700000000000000001']);
  const r = fn.allMembersList(G, members, new Map(), 'reload_build');
  assert.ok(r.every((m) => !m.rated));
  assert.deepEqual(r.map((m) => m.name), ['Alpha', 'Beta', 'Zed']);
});

test('panel targets: one message per main mode, legacy fallback', () => {
  assert.deepEqual(fn.MAIN_MODES, ['build', 'zero_build', 'reload_build', 'reload_zero_build']);
  assert.deepEqual(fn.panelTargets({ panelMessageId: 'old' }), [{ mode: null, id: 'old' }]);
  assert.deepEqual(fn.panelTargets({ panelMessageId: 'old', panelMessages: { reload_build: 'r', build: 'b' } }), [{ mode: 'build', id: 'b' }, { mode: 'reload_build', id: 'r' }]);
});

test('refresh edits each mode message in place with its own mode; paging on a mode message is ephemeral', async () => {
  const edits = {};
  const msgs = {};
  for (const [m, id] of [['build', 'M1'], ['zero_build', 'M2'], ['reload_build', 'M3'], ['reload_zero_build', 'M4']]) msgs[id] = { edit: async (p) => { edits[id] = p; } };
  settings.set(G, 'fnstats.panelChannelId', 'CH');
  settings.set(G, 'fnstats.panelMessages', { build: 'M1', zero_build: 'M2', reload_build: 'M3', reload_zero_build: 'M4' });
  const col = new Map(members.map((m) => [m.id, { ...m, user: { bot: !!m.bot }, displayAvatarURL: () => null }]));
  const guild = { id: G, name: 'S', members: { list: async () => col, cache: col, fetch: async (id) => col.get(id) || null }, channels: { cache: new Map([['CH', { messages: { fetch: async (id) => msgs[id] } }]]) } };

  assert.equal(await fn.refreshPanel(guild), true);
  assert.deepEqual(Object.keys(edits).sort(), ['M1', 'M2', 'M3', 'M4']);
  const sel = (id) => edits[id].components[0].components[0].options.find((o) => o.data.default)?.data.value;
  assert.deepEqual(['M1', 'M2', 'M3', 'M4'].map(sel), ['build', 'zero_build', 'reload_build', 'reload_zero_build']);
  let replied = null; let updated = false;
  await fn.handleComponent({ customId: 'fnstats:pg:reload_build:1', guildId: G, guild, message: { id: 'M3' }, reply: async (p) => { replied = p; }, update: async () => { updated = true; } });
  assert.equal(updated, false); assert.ok(replied && replied.flags);
  let modeReply = null;
  await fn.handleComponent({ customId: 'fnstats:mode', values: ['ranked_build'], guildId: G, guild, message: { id: 'M2' }, reply: async (p) => { modeReply = p; }, update: async () => { updated = true; } });
  assert.equal(updated, false); assert.ok(modeReply && modeReply.flags);
});
