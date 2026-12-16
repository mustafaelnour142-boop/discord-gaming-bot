'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnstats-panel-'));
process.env.DATABASE_PATH = path.join(tmp, 't.sqlite'); process.env.DB_DRIVER = 'sqlite';
require('../src/db').init(process.env.DATABASE_PATH);
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const fn = require('../src/systems/fnstats');
const G = '1579550723077570581';

function addCounted(userId, mode, score, extra = {}) {
  const id = repo.fnstats.entries.add(G, { userId, mode, epicName: 'Epic_' + userId.slice(-2), wins: 10, winRate: 10, top10: 30, top25: 50, matches: 100, avgElims: 3, totalElims: 300, score, tier: 'x', status: 'counted', flags: [], ...extra });
  repo.fnstats.entries.update(G, id, { active: 1 });
  return id;
}

test('panel sections: 4 main modes always, plus other modes that have players', () => {
  assert.deepEqual(fn.panelSections(G), ['build', 'zero_build', 'reload_build', 'reload_zero_build']);
  addCounted('600000000000000001', 'zero_build', 76.6);
  addCounted('600000000000000002', 'ranked_reload_build', 50);
  assert.deepEqual(fn.panelSections(G), ['build', 'zero_build', 'reload_build', 'reload_zero_build', 'ranked_reload_build']);
  assert.deepEqual(fn.panelSections(G, 'reload_build'), ['reload_build']);
});

test('leaderboard image renders as PNG with real rows (and empty modes)', async () => {
  const png = await fn.renderBoard(G, null, 'UCHIHA CLAN', new Map([['600000000000000001', { displayName: 'Tester' }]]));
  assert.equal(png.slice(1, 4).toString(), 'PNG');
  const { loadImage } = require('@napi-rs/canvas');
  const img = await loadImage(png);
  assert.equal(img.width, 1100); assert.ok(img.height > 400);
  const one = await fn.renderBoard(G, 'build', 'UCHIHA CLAN');
  assert.ok((await loadImage(one)).height < img.height);
});

test('panel payload = image attachment + instruction pointing to the AI channel + buttons', async () => {
  settings.set(G, 'fnai.channelId', '1582464317289402622');
  const p = await fn.panelPayload(G, null, 'UCHIHA CLAN', null);
  assert.equal(p.files.length, 1); assert.equal(p.embeds.length, 0);
  assert.match(p.content, /<#1582464317289402622>/); assert.match(p.content, /CAREER/);
  const ids = p.components.flatMap((r) => r.components.map((c) => c.data.custom_id || c.data.customId));
  assert.ok(ids.includes('fnstats:mode') && ids.includes('fnstats:me:all') && ids.includes('fnstats:refresh:all'));
  assert.deepEqual(p.attachments, []); // editing replaces the old image
});

test('refreshPanel edits the saved pinned message in place and never posts a new one', async () => {
  const edits = []; let sends = 0;
  const msg = { edit: async (p) => { edits.push(p); } };
  const ch = { messages: { fetch: async (id) => (id === 'panelmsg' ? msg : null) }, send: async () => { sends++; } };
  const guild = { id: G, name: 'UCHIHA CLAN', channels: { cache: new Map([['panelch', ch]]), fetch: async () => null }, members: { cache: new Map(), fetch: async () => null } };
  assert.equal(await fn.refreshPanel(guild), false); // nothing configured yet
  settings.set(G, 'fnstats.panelChannelId', 'panelch'); settings.set(G, 'fnstats.panelMessageId', 'panelmsg');
  assert.equal(await fn.refreshPanel(guild), true);
  assert.equal(edits.length, 1); assert.equal(sends, 0);
  assert.equal(edits[0].files.length, 1);
});

test('dashboard accepts the leaderboard channel setting', () => {
  const { sanitizeModConfig } = require('../src/dashboard/aiRoutes');
  assert.deepEqual(sanitizeModConfig({ fnstats: { panelChannelId: '1582464317289402622' } }, settings.get(G)).fnstats, { panelChannelId: '1582464317289402622' });
  assert.throws(() => sanitizeModConfig({ fnstats: { panelChannelId: 'nope' } }, settings.get(G)));
});
