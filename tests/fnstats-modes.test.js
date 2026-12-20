'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnstats-modes-'));
process.env.DATABASE_PATH = path.join(tmp, 't.sqlite'); process.env.DB_DRIVER = 'sqlite';
require('../src/db').init(process.env.DATABASE_PATH);
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const fn = require('../src/systems/fnstats');
const G = '1579550723077570581';
settings.set(G, 'fnai.channelId', '1582464317289402622');
// Real sample screenshot lives outside the repo; in CI fall back to a generated JPEG
// (the tests stub the AI extraction, the image only needs to decode + hash).
const SAMPLE = fs.existsSync('/workspace/fn-stats/sample-elnour.jpg')
  ? fs.readFileSync('/workspace/fn-stats/sample-elnour.jpg')
  : (() => { const { createCanvas } = require('@napi-rs/canvas'); const c = createCanvas(320, 180); const x = c.getContext('2d'); const gr = x.createLinearGradient(0, 0, 320, 180); gr.addColorStop(0, '#123'); gr.addColorStop(1, '#cde'); x.fillStyle = gr; x.fillRect(0, 0, 320, 180); x.fillStyle = '#fff'; x.font = 'bold 32px sans-serif'; x.fillText('FN STATS', 40, 90); return c.toBuffer('image/jpeg'); })();
const base = { isCareer: true, game: 'fortnite', epicName: 'Elnour_X', mode: 'zero_build', wins: 44, winRate: 24.4, top10: 124, top25: 145, matches: 181, avgElims: 5, totalElims: 903, level: 369, confidence: 1, comment: '', model: 'stub' };
let seq = 0;
function fakeGuild() {
  const posts = [];
  const review = { isTextBased: () => true, send: async (p) => { posts.push(p); return { id: 's' + posts.length }; }, messages: { fetch: async () => null } };
  settings.set(G, 'efootball.reviewChannel', 'review');
  return { guild: { id: G, name: 'UCHIHA CLAN', channels: { cache: new Map([['review', review]]), fetch: async () => null } }, posts };
}
function msg(guild, userId) {
  const replies = [];
  return { replies, id: 'm' + (++seq), guild, content: '', channel: { id: '1582464317289402622', parentId: null }, author: { id: userId, username: 'u' + userId, bot: false },
    member: { displayName: 'u' + userId, id: userId, guild: { id: G, ownerId: 'owner' }, permissions: { has: () => false, any: () => false }, roles: { cache: new Map() } },
    reply: async (p) => { replies.push(p); return { id: 'r' + replies.length }; } };
}
const deps = (buf, ex) => ({ download: async () => buf, extract: async () => ({ ...base, ...ex }) });
const uniq = (n) => Buffer.concat([SAMPLE, Buffer.from('modes-' + n)]);
function inter(guild, userId, customId, { staff = false, values } = {}) {
  const calls = [];
  return { calls, customId, values, guildId: G, guild, user: { id: userId },
    member: { id: userId, guild: { id: G, ownerId: 'owner' }, permissions: { has: () => staff, any: () => false }, roles: { cache: new Map() } },
    client: { users: { fetch: async () => null } }, replied: false, deferred: false, message: { embeds: [] },
    reply: async (p) => { calls.push(p); }, update: async (p) => { calls.push(p); }, followUp: async (p) => { calls.push(p); } };
}

test('mode labels from the CAREER screen map to Battle Royale vs Reload, Build vs Zero Build, ranked vs unranked', () => {
  const cases = [
    ['Zero Build', false, 'zero_build'], ['BATTLE ROYALE', false, 'build'], ['Build', false, 'build'],
    ['RELOAD', false, 'reload_build'], ['Reload Zero Build', false, 'reload_zero_build'], ['ريلود زيرو', false, 'reload_zero_build'],
    ['Zero Build', true, 'ranked_zero_build'], ['Battle Royale', true, 'ranked_build'], ['Reload', true, 'ranked_reload_build'], ['Reload Zero Build', true, 'ranked_reload_zero_build'],
    ['FORTNITE OG', false, 'og'], ['FORTNITE OG ZERO BUILD', false, 'og_zero_build'], ['BALLISTIC', false, 'ballistic'],
    ['Ranked', false, 'unknown'], ['', false, 'unknown'], [null, false, 'unknown'], ['???', false, 'unknown'],
  ];
  for (const [label, ranked, want] of cases) assert.equal(fn.normMode(label, ranked), want, String(label) + ' ranked=' + ranked);
  assert.equal(fn.modeLabel('zero_build'), 'Battle Royale Zero Build');
  assert.equal(fn.modeLabel('reload_build'), 'Reload Build');
});

test('extraction: visible label only; unknown ranked toggle or low mode confidence → unknown mode', () => {
  const p = (o) => fn.parseExtraction(JSON.stringify({ is_career_stats: true, wins: 44, matches: 181, ...o }));
  assert.equal(p({ mode_label: 'Zero Build', ranked_toggle: 'off', mode_confidence: 1 }).mode, 'zero_build');
  assert.equal(p({ mode_label: 'Reload Zero Build', ranked_toggle: 'off', mode_confidence: 0.9 }).mode, 'reload_zero_build');
  assert.equal(p({ mode_label: 'Reload', ranked_toggle: 'on', mode_confidence: 0.9 }).mode, 'ranked_reload_build');
  assert.equal(p({ mode_label: 'Reload', ranked_toggle: null, mode_confidence: 0.9 }).mode, 'unknown');
  assert.equal(p({ mode_label: 'Zero Build', ranked_toggle: 'off', mode_confidence: 0.4 }).mode, 'unknown');
  assert.equal(p({ mode_label: null, ranked_toggle: 'off' }).mode, 'unknown');
  // legacy key still works
  assert.equal(p({ mode: 'Reload', ranked: false }).mode, 'reload_build');
});

test('Reload uses its own transparent benchmarks; Battle Royale unchanged (sample 76.6)', () => {
  assert.equal(fn.computeScore(base, 'zero_build').score, 76.6);
  const rl = fn.computeScore(base, 'reload_zero_build');
  assert.ok(rl.score < 76.6, 'same numbers score lower in Reload');
  assert.deepEqual(rl.benchmarks, fn.BENCH_RELOAD);
  assert.deepEqual(fn.computeScore(base, 'ranked_reload_build').benchmarks, fn.BENCH_RELOAD);
  assert.deepEqual(fn.computeScore(base, 'build').benchmarks, fn.BENCH_BR);
});

test('Reload and Battle Royale entries are ranked on separate leaderboards', async () => {
  const { guild } = fakeGuild();
  let r = await fn.processImage(msg(guild, '500000000000000001'), { url: 'https://cdn.discordapp.com/s.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(SAMPLE) });
  assert.equal(r.status, 'counted'); assert.equal(r.extraction.mode, 'zero_build');
  r = await fn.processImage(msg(guild, '500000000000000002'), { url: 'https://cdn.discordapp.com/r.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(1), { mode: 'reload_zero_build', wins: 70, winRate: 35, top10: 150, top25: 180, matches: 200, avgElims: 6, totalElims: 1200 }) });
  assert.equal(r.status, 'counted'); assert.equal(r.position, 1); assert.equal(r.total, 1);
  assert.equal(repo.fnstats.entries.board(G, 'zero_build').length, 1);
  assert.equal(repo.fnstats.entries.board(G, 'reload_zero_build').length, 1);
  const payload = await fn.panelPayload(G, null, 'UCHIHA CLAN');
  const sel = payload.components.flatMap((row) => row.components).find((c) => (c.data.custom_id || c.data.customId) === 'fnstats:mode');
  const labels = sel.options.map((o) => o.data.label);
  for (const l of ['Battle Royale Build', 'Battle Royale Zero Build', 'Reload Build', 'Reload Zero Build']) assert.ok(labels.some((x) => x.startsWith(l)), l + ' in ' + labels.join('|'));
});

test('unknown mode: pending, member gets mode buttons; only the owner can pick; pick counts it in that mode', async () => {
  const { guild, posts } = fakeGuild();
  const owner = '500000000000000010';
  const m = msg(guild, owner);
  const r = await fn.processImage(m, { url: 'https://cdn.discordapp.com/u.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(2), { mode: 'unknown', wins: 12, winRate: 12, top10: 40, top25: 60, matches: 100, avgElims: 3, totalElims: 300 }) });
  assert.equal(r.status, 'pending'); assert.ok(r.flags.includes('unknown_mode'));
  const ids = m.replies[0].components.flatMap((row) => row.components.map((c) => c.data.custom_id));
  assert.ok(ids.includes('fnstats:pick:' + r.id + ':reload_zero_build') && ids.includes('fnstats:pick:' + r.id + ':staff'));
  assert.equal(posts.length, 1); // staff also get it, with a mode menu
  assert.ok(posts[0].components.some((row) => row.components[0].data.custom_id === 'fnstats:staffmode:' + r.id));
  let i = inter(guild, '500000000000000099', 'fnstats:pick:' + r.id + ':zero_build');
  await fn.handleComponent(i);
  assert.equal(repo.fnstats.entries.get(G, r.id).mode, 'unknown');
  // staff cannot approve while the mode is unknown
  i = inter(guild, '500000000000000050', 'fnstats:approve:' + r.id, { staff: true });
  await fn.handleComponent(i);
  assert.equal(repo.fnstats.entries.get(G, r.id).status, 'pending');
  assert.match(i.calls.at(-1).content, /حدد الوضع/);
  i = inter(guild, owner, 'fnstats:pick:' + r.id + ':reload_build');
  await fn.handleComponent(i);
  const e = repo.fnstats.entries.get(G, r.id);
  assert.equal(e.mode, 'reload_build'); assert.equal(e.status, 'counted'); assert.equal(e.active, 1);
  assert.equal(e.score, fn.computeScore({ wins: 12, winRate: 12, top10: 40, matches: 100, avgElims: 3, totalElims: 300 }, 'reload_build').score);
  assert.ok(repo.fnstats.entries.board(G, 'reload_build').some((x) => x.id === r.id));
});

test('staff sets an unknown mode from the review menu, then approves', async () => {
  const { guild } = fakeGuild();
  const r = await fn.processImage(msg(guild, '500000000000000020'), { url: 'https://cdn.discordapp.com/v.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(3), { mode: 'unknown', confidence: 0.5, wins: 8, winRate: 8, top10: 30, top25: 50, matches: 100, avgElims: 2, totalElims: 200 }) });
  assert.equal(r.status, 'pending');
  let i = inter(guild, '500000000000000050', 'fnstats:staffmode:' + r.id, { staff: true, values: ['ranked_reload_zero_build'] });
  await fn.handleComponent(i);
  assert.equal(repo.fnstats.entries.get(G, r.id).mode, 'ranked_reload_zero_build');
  i = inter(guild, '500000000000000050', 'fnstats:approve:' + r.id, { staff: true });
  await fn.handleComponent(i);
  const e = repo.fnstats.entries.get(G, r.id);
  assert.equal(e.status, 'counted'); assert.equal(e.active, 1);
  const tools = repo.ai.audit.recent(G, 100).map((a) => a.tool);
  for (const t of ['fnstats_mode_asked', 'fnstats_mode_set_by_staff']) assert.ok(tools.includes(t), t);
});
