'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnstats-test-'));
process.env.DATABASE_PATH = path.join(tmp, 't.sqlite'); process.env.DB_DRIVER = 'sqlite';
require('../src/db').init(process.env.DATABASE_PATH);
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const fn = require('../src/systems/fnstats');
const G = '1579550723077570581';
const AI = '1582464317289402622';
settings.set(G, 'fnai.channelId', AI);
// Real sample screenshot lives outside the repo; in CI fall back to a generated JPEG
// (the tests stub the AI extraction, the image only needs to decode + hash).
const SAMPLE = fs.existsSync('/workspace/fn-stats/sample-elnour.jpg')
  ? fs.readFileSync('/workspace/fn-stats/sample-elnour.jpg')
  : (() => { const { createCanvas } = require('@napi-rs/canvas'); const c = createCanvas(320, 180); const x = c.getContext('2d'); const gr = x.createLinearGradient(0, 0, 320, 180); gr.addColorStop(0, '#123'); gr.addColorStop(1, '#cde'); x.fillStyle = gr; x.fillRect(0, 0, 320, 180); x.fillStyle = '#fff'; x.font = 'bold 32px sans-serif'; x.fillText('FN STATS', 40, 90); return c.toBuffer('image/jpeg'); })();

const base = { isCareer: true, game: 'fortnite', epicName: 'Elnour_X', mode: 'zero_build', wins: 44, winRate: 24.4, top10: 124, top25: 145, matches: 181, avgElims: 5, totalElims: 903, level: 369, confidence: 1, comment: 'حلو', model: 'stub' };
let seq = 0;
function fakeGuild() {
  const posts = [];
  const review = { isTextBased: () => true, send: async (p) => { posts.push(p); return { id: 's' + posts.length, edit: async () => {} }; } };
  settings.set(G, 'efootball.reviewChannel', 'review');
  return { guild: { id: G, name: 'UCHIHA CLAN', channels: { cache: new Map([['review', review]]), fetch: async () => null } }, posts };
}
function msg(guild, userId, { content = '', channel = AI, staff = false } = {}) {
  const replies = [];
  return { replies, id: 'm' + (++seq), guild, content, channel: { id: channel, parentId: null }, author: { id: userId, username: 'u' + userId, bot: false },
    member: { displayName: 'u' + userId, id: userId, guild: { id: G, ownerId: 'owner' }, permissions: { has: () => staff, any: () => false }, roles: { cache: new Map() } }, attachments: new Map(),
    reply: async (p) => { replies.push(p); return { id: 'r' + replies.length }; } };
}
const deps = (buf, ex) => ({ download: async () => buf, extract: async () => ({ ...base, ...ex }) });
const uniq = (n) => Buffer.concat([SAMPLE, Buffer.from('variant-' + n)]);

test('parseExtraction sanitises model JSON (strings, %, Arabic digits, fences)', () => {
  const ex = fn.parseExtraction('```json\n{"is_career_stats": true, "game": "Fortnite", "epic_name": "Elnour_X @everyone", "mode": "Zero Build", "ranked": false, "wins": "44", "win_rate": "24.4%", "top10": 124, "top25": 145, "matches": "181", "avg_elims": 5.0, "total_elims": 903, "level": 369, "confidence": 95, "comment_ar": "رائع"}\n```');
  assert.equal(ex.isCareer, true); assert.equal(ex.mode, 'zero_build'); assert.equal(ex.wins, 44); assert.equal(ex.winRate, 24.4); assert.equal(ex.confidence, 0.95);
  assert.ok(!ex.epicName.includes('@'));
  assert.equal(fn.parseExtraction('not json'), null);
  assert.equal(fn.normMode('Ranked Zero Build', false), 'ranked_zero_build');
  assert.equal(fn.normMode('Build', false), 'build');
});

test('validation: sample is consistent; tampered numbers are flagged', () => {
  assert.equal(fn.validate(base).hard, false);
  assert.equal(fn.validate({ ...base, winRate: 60 }).hard, true);
  assert.equal(fn.validate({ ...base, top10: 20 }).hard, true);
  assert.equal(fn.validate({ ...base, totalElims: 300 }).hard, true);
  assert.equal(fn.validate({ ...base, wins: 200 }).hard, true);
});

test('score is deterministic and transparent (sample = 76.6, pro)', () => {
  const s = fn.computeScore(base);
  assert.equal(s.score, 76.6); assert.equal(s.tier.key, 'pro');
  assert.ok(Math.abs(s.parts.winRate - 28.36) < 0.01);
  const sw = fn.strengthsWeaknesses(s.parts);
  assert.ok(sw.strengths.includes('نسبة الفوز'));
  const weak = fn.computeScore({ ...base, wins: 2, winRate: 1.1, top10: 10, avgElims: 0.5, totalElims: 90 });
  assert.ok(fn.strengthsWeaknesses(weak.parts).weaknesses.length >= 2);
});

test('intent detection for captions', () => {
  assert.equal(fn.wantsRating('قيم إحصائياتي'), true);
  assert.equal(fn.wantsRating('rate my stats'), true);
  assert.equal(fn.wantsRating('وش هذا السكن؟'), false);
});

test('clean submission is counted and ranked; reply has a card', async () => {
  const { guild } = fakeGuild();
  const m = msg(guild, '200000000000000001');
  const r = await fn.processImage(m, { url: 'https://cdn.discordapp.com/x.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(SAMPLE) });
  assert.equal(r.status, 'counted'); assert.equal(r.score.score, 76.6); assert.equal(r.position, 1);
  assert.equal(m.replies[0].files.length, 1);
  assert.match(m.replies[0].embeds[0].data.description, /76\.6\/100/);
});

test('inconsistent numbers, low confidence, name mismatch and duplicates go to staff review', async () => {
  const { guild, posts } = fakeGuild();
  let r = await fn.processImage(msg(guild, '200000000000000002'), { url: 'https://cdn.discordapp.com/a.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(2), { winRate: 70 }) });
  assert.equal(r.status, 'pending'); assert.ok(r.flags.includes('inconsistent'));
  r = await fn.processImage(msg(guild, '200000000000000003'), { url: 'https://cdn.discordapp.com/b.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(3), { confidence: 0.4, wins: 30, winRate: 16.6 }) });
  assert.equal(r.status, 'pending'); assert.ok(r.flags.includes('low_confidence'));
  repo.members.setLink(G, '200000000000000004', 'fortnite', 'OtherName', null);
  r = await fn.processImage(msg(guild, '200000000000000004'), { url: 'https://cdn.discordapp.com/c.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(4), { wins: 20, winRate: 11 }) });
  assert.equal(r.status, 'pending'); assert.ok(r.flags.includes('name_mismatch'));
  r = await fn.processImage(msg(guild, '200000000000000005'), { url: 'https://cdn.discordapp.com/x.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(SAMPLE) });
  assert.equal(r.status, 'pending'); assert.ok(r.flags.includes('duplicate_other'));
  assert.equal(posts.length, 4);
  assert.equal(posts[0].components[0].components.length, 2);
  // pending entries are not on the board
  assert.ok(!repo.fnstats.entries.board(G).some((e) => e.status !== 'counted'));
  assert.equal(repo.fnstats.entries.board(G).length, 1);
});

test('staff approve puts it on the board, reject does not; non-staff cannot decide; removal works', async () => {
  const { guild } = fakeGuild();
  const pend = repo.fnstats.entries.pending(G, 10).find((e) => e.user_id === '200000000000000002');
  const calls = [];
  const inter = (staff, id, action) => ({ customId: 'fnstats:' + action + ':' + id, guildId: G, guild, user: { id: staff ? '300000000000000001' : '300000000000000002' },
    member: { id: staff ? '300000000000000001' : '300000000000000002', guild: { id: G, ownerId: 'owner' }, permissions: { has: () => staff, any: () => false }, roles: { cache: new Map() } }, client: { users: { fetch: async () => null } },
    replied: false, deferred: false, message: { embeds: [] },
    reply: async (p) => { calls.push(p); }, update: async (p) => { calls.push(p); }, followUp: async (p) => { calls.push(p); } });
  await fn.handleComponent(inter(false, pend.id, 'approve'));
  assert.equal(repo.fnstats.entries.get(G, pend.id).status, 'pending');
  assert.match(calls.at(-1).content, /للإدارة فقط/);
  await fn.handleComponent(inter(true, pend.id, 'approve'));
  const after = repo.fnstats.entries.get(G, pend.id);
  assert.equal(after.status, 'counted'); assert.equal(after.active, 1);
  const rej = repo.fnstats.entries.pending(G, 10)[0];
  await fn.handleComponent(inter(true, rej.id, 'reject'));
  assert.equal(repo.fnstats.entries.get(G, rej.id).status, 'rejected');
  assert.equal(fn.removeEntry(G, pend.id, 'dash'), true);
  assert.equal(repo.fnstats.entries.get(G, pend.id).status, 'removed');
  const tools = repo.ai.audit.recent(G, 50).map((a) => a.tool);
  for (const t of ['fnstats_staff_denied', 'fnstats_approved', 'fnstats_rejected', 'fnstats_removed']) assert.ok(tools.includes(t), t);
});

test('best vs latest policy, min matches, daily limit, own duplicate', async () => {
  const { guild } = fakeGuild();
  const u = '200000000000000001';
  let r = await fn.processImage(msg(guild, u), { url: 'https://cdn.discordapp.com/d.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(10), { wins: 5, winRate: 2.8, top10: 30, top25: 60, avgElims: 1, totalElims: 181 }) });
  assert.equal(r.status, 'counted');
  assert.equal(repo.fnstats.entries.activeOf(G, u, 'zero_build').score, 76.6); // best kept
  settings.set(G, 'fnstats.keep', 'latest');
  r = await fn.processImage(msg(guild, u), { url: 'https://cdn.discordapp.com/e.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(11), { wins: 6, winRate: 3.3, top10: 31, top25: 61, avgElims: 1.1, totalElims: 199 }) });
  assert.ok(repo.fnstats.entries.activeOf(G, u, 'zero_build').score < 76.6); // latest kept
  settings.set(G, 'fnstats.keep', 'best');
  r = await fn.processImage(msg(guild, u), { url: 'https://cdn.discordapp.com/x.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(SAMPLE) });
  assert.equal(r.status, 'duplicate-own');
  const v = '200000000000000009';
  r = await fn.processImage(msg(guild, v), { url: 'https://cdn.discordapp.com/f.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(12), { matches: 10, wins: 3, winRate: 30, top10: 5, top25: 7, totalElims: 50 }) });
  assert.equal(r.status, 'unranked');
  settings.set(G, 'fnstats.userDaily', 1);
  const m = msg(guild, v);
  r = await fn.processImage(m, { url: 'https://cdn.discordapp.com/g.jpg', mime: 'image/jpeg' }, { where: 'ai', deps: deps(uniq(13)) });
  assert.equal(r.status, 'limit-silent'); // image-only in the AI channel: falls through to the normal image answer
  const m2 = msg(guild, v, { content: 'قيم إحصائياتي' });
  r = await fn.processImage(m2, { url: 'https://cdn.discordapp.com/g.jpg', mime: 'image/jpeg' }, { where: 'ai', caption: 'قيم إحصائياتي', deps: deps(uniq(13)) });
  assert.equal(r.status, 'limit'); assert.match(m2.replies[0].content, /اليومي لتقييم/);
  settings.set(G, 'fnstats.userDaily', 5);
});

test('routing: non-stats images and unrelated captions fall through to the normal AI answer', async () => {
  const { guild } = fakeGuild();
  let m = msg(guild, '200000000000000020');
  let s = await fn.onAiMessage(m, { images: [{ url: 'u', mime: 'image/jpeg' }] });
  assert.equal(s, null); // stub below not used: real extract would be called → fails without key → falls through
  m = msg(guild, '200000000000000020', { content: 'وش هذا السكن؟' });
  m.attachments = new Map();
  assert.equal(await fn.onAiMessage(m, { images: [{ url: 'u', mime: 'image/jpeg' }] }), null);
  assert.equal(m.replies.length, 0);
  assert.equal(fn.isStatsChannel(G, { id: AI }), 'ai');
  settings.set(G, 'fnstats.channels', ['400000000000000001']);
  assert.equal(fn.isStatsChannel(G, { id: '400000000000000001' }), 'stats');
  settings.set(G, 'fnstats.enabled', false);
  assert.equal(fn.isStatsChannel(G, { id: AI }), false);
  settings.set(G, 'fnstats.enabled', true);
});

test('panel payload has mode/my-rank/refresh controls', async () => {
  const p = await fn.panelPayload(G, null, 'UCHIHA CLAN');
  const ids = p.components.flatMap((r) => r.components.map((c) => c.data.custom_id || c.data.customId));
  assert.ok(ids.includes('fnstats:me:all') && ids.includes('fnstats:refresh:all'));
  assert.equal(p.files.length, 1); // leaderboard image
  assert.match(p.content, /CAREER/);
});

test('dashboard config sanitiser accepts fnstats settings and rejects bad values', () => {
  const { sanitizeModConfig } = require('../src/dashboard/aiRoutes');
  const out = sanitizeModConfig({ fnstats: { enabled: false, minMatches: 30, channels: ['400000000000000001'], keep: 'latest', userDaily: 3 } }, settings.get(G));
  assert.deepEqual(out.fnstats, { enabled: false, minMatches: 30, channels: ['400000000000000001'], keep: 'latest', userDaily: 3 });
  assert.throws(() => sanitizeModConfig({ fnstats: { keep: 'x' } }, settings.get(G)));
  assert.throws(() => sanitizeModConfig({ fnstats: { channels: ['bad'] } }, settings.get(G)));
});
