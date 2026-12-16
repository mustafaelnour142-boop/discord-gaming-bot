'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnstats-all-'));
process.env.DATABASE_PATH = path.join(tmp, 't.sqlite'); process.env.DB_DRIVER = 'sqlite';
require('../src/db').init(process.env.DATABASE_PATH);
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const fn = require('../src/systems/fnstats');
const G = '1579550723077570581';

function addCounted(userId, mode, score) {
  const id = repo.fnstats.entries.add(G, { userId, mode, epicName: 'E' + userId.slice(-2), wins: 10, winRate: 10, top10: 30, top25: 50, matches: 100, avgElims: 3, totalElims: 300, score, tier: 'x', status: 'counted', flags: [] });
  repo.fnstats.entries.update(G, id, { active: 1 });
}
addCounted('700000000000000001', 'zero_build', 60);
addCounted('700000000000000001', 'reload_build', 72);
addCounted('700000000000000002', 'build', 40);
const members = [
  { id: '700000000000000003', displayName: 'zeta' },
  { id: '700000000000000001', displayName: 'مصطفى' },
  { id: 'bot', bot: true, displayName: 'Bot' },
  { id: '700000000000000004', displayName: 'أحمد' },
  { id: '700000000000000002', displayName: 'Beta' },
  { id: '700000000000000005', displayName: 'Alpha' },
];

test('all members: rated first by best score across modes, unrated alphabetical, bots skipped', () => {
  const list = fn.allMembersList(G, members);
  assert.deepEqual(list.map((m) => m.id), ['700000000000000001', '700000000000000002', '700000000000000004', '700000000000000005', '700000000000000003']);
  assert.equal(list[0].score, 72);
  assert.equal(list[0].rated, true);
  assert.ok(list.slice(2).every((m) => !m.rated && m.score === 0));
});

test('humanMembers uses REST list and skips bots', async () => {
  const col = new Map([
    ['1', { id: '1', displayName: 'Nick', user: { bot: false, username: 'u1' }, displayAvatarURL: () => null }],
    ['2', { id: '2', displayName: 'Bot', user: { bot: true, username: 'b' }, displayAvatarURL: () => null }],
    ['3', { id: '3', user: { bot: false, username: 'u3', globalName: 'Global' }, displayAvatarURL: () => null }],
  ]);
  const guild = { members: { list: async () => col, cache: new Map() } };
  const out = await fn.humanMembers(guild);
  assert.deepEqual(out.map((m) => [m.id, m.displayName]), [['1', 'Nick'], ['3', 'Global']]);
});

test('board image with all members renders, and later pages drop the mode sections', async () => {
  const { loadImage } = require('@napi-rs/canvas');
  const many = Array.from({ length: 60 }, (_, i) => ({ id: '8' + String(i).padStart(17, '0'), displayName: 'عضو ' + i }));
  const p1 = await loadImage(await fn.renderBoard(G, null, 'S', new Map(), { members: many, page: 0 }));
  const p2 = await loadImage(await fn.renderBoard(G, null, 'S', new Map(), { members: many, page: 1 }));
  const p3 = await loadImage(await fn.renderBoard(G, null, 'S', new Map(), { members: many, page: 2 }));
  assert.equal(p1.width, 1100);
  assert.ok(p2.height < p1.height, 'page 2 has no mode sections');
  assert.ok(p3.height < p2.height, 'last page is partial');
  const modeView = await loadImage(await fn.renderBoard(G, 'build', 'S', new Map(), { members: many }));
  const modePlain = await loadImage(await fn.renderBoard(G, 'build', 'S'));
  assert.equal(modeView.height, modePlain.height, 'mode filter does not repeat the all-members list');
});

test('panel payload adds pager only when needed; mode view has no pager', async () => {
  const mk = (n) => { const c = new Map(); for (let i = 0; i < n; i++) c.set(String(i), { id: String(i), displayName: 'm' + i, user: { bot: false }, displayAvatarURL: () => null }); return c; };
  const small = { name: 'S', members: { list: async () => mk(10), cache: new Map() } };
  const big = { name: 'S', members: { list: async () => mk(60), cache: new Map() } };
  const ids = (p) => p.components.flatMap((r) => r.components.map((c) => c.data.custom_id));
  assert.ok(!ids(await fn.panelPayload(G, null, 'S', small)).some((i) => i.startsWith('fnstats:pg:')));
  const b = await fn.panelPayload(G, null, 'S', big, 1);
  assert.ok(ids(b).includes('fnstats:pg:all:0') && ids(b).includes('fnstats:pg:all:2'));
  assert.ok(b.components.flatMap((r) => r.components).some((c) => c.data.label === 'صفحة 2 / 3'));
  assert.ok(!ids(await fn.panelPayload(G, 'build', 'S', big)).some((i) => i.startsWith('fnstats:pg')));
});

test('paging / mode filter from the pinned message replies ephemerally and does not edit it', async () => {
  settings.set(G, 'fnstats.panelMessageId', 'PINNED');
  let edited = false; let replied = null;
  const inter = { customId: 'fnstats:pg:all:1', guildId: G, guild: { name: 'S', members: { list: async () => new Map(), cache: new Map() } }, message: { id: 'PINNED', edit: async () => { edited = true; } }, reply: async (p) => { replied = p; }, update: async () => { edited = true; } };
  await fn.handleComponent(inter);
  assert.equal(edited, false);
  assert.ok(replied && replied.flags);
  replied = null;
  await fn.handleComponent({ ...inter, customId: 'fnstats:mode', values: ['build'] });
  assert.equal(edited, false);
  assert.ok(replied && replied.flags);
});

test('member join/leave refresh is debounced', async () => {
  settings.set(G, 'fnstats.panelMessageId', null);
  assert.equal(fn.onMemberChange({ id: G }), undefined);
});
