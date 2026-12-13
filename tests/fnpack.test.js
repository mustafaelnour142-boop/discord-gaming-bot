'use strict';
/** Fortnite pack: item shop + wishlist, weekly leaderboard, kill races, Creative maps, season countdown. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, PermissionFlagsBits } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const shopSys = require('../src/systems/fnshop');
const wl = require('../src/systems/wishlist');
const weekly = require('../src/systems/fnweekly');
const kr = require('../src/systems/killrace');
const maps = require('../src/systems/creativeMaps');
const season = require('../src/systems/fnseason');
const { loadCommands } = require('../src/handlers/loader');
const { UserError } = require('../src/utils/errors');

const perms = (...flags) => ({ has: (f) => [].concat(f).every((x) => flags.includes(x)), any: (f) => [].concat(f).some((x) => flags.includes(x)) });
const STAFF = [PermissionFlagsBits.ManageGuild];

function world() {
  const guild = M.makeGuild();
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const ch = M.makeChannel(guild, 'fortnite'); const chat = M.makeChannel(guild, 'general');
  ch.permissionsFor = () => ({ has: () => true });
  const sent = []; const msgs = new Map();
  ch.send = async (p) => { const m = M.makeMessage(ch); m.payload = p; sent.push(p); msgs.set(m.id, m); m.edit = async (np) => { m.payload = np; return m; }; return m; };
  ch.messages = { fetch: async (id) => msgs.get(id) || null };
  const client = M.makeClient(new Collection());
  client.guilds.cache.set(guild.id, guild);
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  return { guild, ch, chat, sent, msgs, client, member };
}
const textOf = (p) => [p.content || '', ...(p.embeds || []).map((e) => { const d = e.data || e; return `${d.title || ''} ${d.description || ''} ${(d.fields || []).map((f) => f.name + ' ' + f.value).join(' ')}`; })].join(' ');
const repliesText = (i) => i.replies.map(textOf).join(' ');
function inter(w, member, commandName, sub, values = {}, channel = w.chat) {
  return M.makeInteraction({ client: w.client, guild: w.guild, member, channel, commandName, options: M.makeOptions({ sub, values }) });
}

// ---------- shop fixtures ----------
const entry = (name, price, id, extra = {}) => ({ offerId: 'o_' + id, finalPrice: price, regularPrice: price, inDate: '2026-12-14T00:00:00.000Z', outDate: '2026-12-15T00:00:00.000Z', layout: { name: extra.section || 'Featured' },
  brItems: [{ id, name, type: { displayValue: 'Outfit' }, rarity: { value: 'epic' }, images: { icon: 'https://x.test/' + id + '.png' } }], ...extra.raw });
const apiShop = (date = '2026-12-14T00:00:00Z') => ({ date, hash: 'h' + date, entries: [entry('Raven', 2000, 'CID_raven'), entry('Peely', 1500, 'CID_peely', { section: 'Daily' }), { offerId: 'junk', finalPrice: 100, brItems: [] }] });
const fakeRender = async () => Buffer.from('png');
const loaderOf = (data) => async () => data;

test('commands: the pack is loaded with the expected shapes', () => {
  const c = loadCommands();
  assert.deepStrictEqual(c.get('killrace').data.toJSON().options.map((o) => o.name), ['create', 'submit', 'confirm', 'cancel', 'list']);
  assert.deepStrictEqual(c.get('map').data.toJSON().options.map((o) => o.name), ['add', 'search', 'list', 'remove']);
  assert.deepStrictEqual(c.get('season').data.toJSON().options.map((o) => o.name), ['show', 'set', 'clear']);
  assert.deepStrictEqual(c.get('wishlist').data.toJSON().options.map((o) => o.name), ['add', 'remove', 'list']);
  assert.deepStrictEqual(c.get('fnshop').data.toJSON().options.map((o) => o.name), ['setup', 'now', 'weekly-setup', 'weekly-run', 'weekly-last']);
});

test('fnshop.parseShop: keeps cosmetic entries, flags new ones, sorts by newness then price', () => {
  const p = shopSys.parseShop(apiShop());
  assert.strictEqual(p.date, '2026-12-14');
  assert.deepStrictEqual(p.entries.map((e) => e.name), ['Raven', 'Peely']);
  assert.ok(p.entries.every((e) => e.isNew));
  assert.deepStrictEqual(p.entries[0].itemIds, ['CID_raven']);
  assert.strictEqual(shopSys.parseShop(null), null);
  assert.strictEqual(shopSys.parseShop({}), null);
});

test('fnshop.sectionChunks: splits long lists and never exceeds the limit', () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ name: 'Item number ' + i, price: 800, section: 'Big' }));
  const chunks = shopSys.sectionChunks(many, 500);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 500));
});

test('fnshop.shopPayload: a huge shop stays under the 6000-character Discord embed budget', () => {
  const entries = Array.from({ length: 400 }, (_, i) => ({ name: 'Cosmetic item ' + i, price: 200 + i, section: 'Section ' + (i % 9), isNew: i % 3 === 0, itemIds: [] }));
  const p = shopSys.shopPayload('1', { date: '2026-12-14', entries });
  const total = p.embeds.reduce((n, e) => { const d = e.data; return n + (d.title || '').length + (d.description || '').length + (d.footer?.text || '').length; }, 0);
  assert.ok(total < 5900, 'embed total ' + total);
  assert.ok(p.embeds.length <= 4);
});

test('fnshop.postShop: posts once per shop date, force re-posts, failure releases the claim', async () => {
  const w = world(); settings.set(w.guild.id, 'fnpack.channelId', w.ch.id);
  const data = shopSys.parseShop(apiShop());
  assert.ok(await shopSys.postShop(w.guild, data, { renderer: fakeRender }));
  assert.strictEqual(await shopSys.postShop(w.guild, data, { renderer: fakeRender }), null);
  assert.strictEqual(w.sent.length, 1);
  assert.ok(textOf(w.sent[0]).includes('2026-12-14'));
  assert.ok(w.sent[0].files.length === 1);
  assert.ok(await shopSys.postShop(w.guild, data, { renderer: fakeRender, force: true }));
  assert.strictEqual(w.sent.length, 2);
  // failing send releases the claim so the next poll retries
  const next = shopSys.parseShop(apiShop('2026-12-15T00:00:00Z'));
  const orig = w.ch.send; w.ch.send = async () => { throw new Error('boom'); };
  assert.strictEqual(await shopSys.postShop(w.guild, next, { renderer: fakeRender }), null);
  w.ch.send = orig;
  assert.ok(await shopSys.postShop(w.guild, next, { renderer: fakeRender }));
});

test('fnshop.postShop: a renderer failure still posts the text lists; the ping role is mentioned', async () => {
  const w = world(); settings.set(w.guild.id, 'fnpack.channelId', w.ch.id); settings.set(w.guild.id, 'fnpack.shop.pingRoleId', '777');
  assert.ok(await shopSys.postShop(w.guild, shopSys.parseShop(apiShop()), { renderer: async () => { throw new Error('canvas'); } }));
  assert.strictEqual(w.sent[0].files.length, 0);
  assert.strictEqual(w.sent[0].content, '<@&777>');
  assert.deepStrictEqual(w.sent[0].allowedMentions, { roles: ['777'] });
});

test('fnshop.poll: posts after the reset, waits while the API is stale, DMs wishlist once', async () => {
  shopSys.resetState();
  const w = world(); settings.set(w.guild.id, 'fnpack.channelId', w.ch.id);
  const u = w.member('501', 'fan'); const dms = [];
  u.user.send = async (p) => { dms.push(p); }; w.client.users.cache = new Collection([['501', u.user]]);
  repo.fnpack.wishlist.add(w.guild.id, '501', 'CID_raven', 'Raven');
  const nowTs = Date.parse('2026-12-14T00:10:00Z');
  const stale = await shopSys.poll(w.client, { nowTs, loader: loaderOf(apiShop('2026-12-13T00:00:00Z')), renderer: fakeRender });
  assert.ok(stale.stale); assert.strictEqual(w.sent.length, 0); assert.strictEqual(dms.length, 0);
  const fresh = await shopSys.poll(w.client, { nowTs: nowTs + 600_000, loader: loaderOf(apiShop()), renderer: fakeRender });
  assert.strictEqual(fresh.posted, 1); assert.strictEqual(fresh.dms, 1);
  assert.ok(textOf(dms[0]).includes('Raven'));
  assert.deepStrictEqual(await shopSys.poll(w.client, { nowTs: nowTs + 1_200_000, loader: loaderOf(apiShop()), renderer: fakeRender }), { skipped: true });
  const again = await shopSys.poll(w.client, { nowTs: nowTs + 2 * 3600_000, loader: loaderOf(apiShop()), renderer: fakeRender });
  assert.strictEqual(again.posted, 0); assert.strictEqual(again.dms, 0); assert.strictEqual(dms.length, 1);
  shopSys.resetState();
});

test('fnshop.poll: nothing configured → skipped without calling the API', async () => {
  shopSys.resetState();
  const client = M.makeClient(new Collection()); const g = M.makeGuild(); client.guilds.cache.set(g.id, g);
  let called = 0;
  const r = await shopSys.poll(client, { loader: async () => { called++; return apiShop(); } });
  assert.deepStrictEqual(r, { skipped: true }); assert.strictEqual(called, 0);
});

test('wishlist: add by name / id, duplicates, ambiguity, limit, remove, list', async () => {
  const g = '9001'; const u = '1';
  const cos = (id, name) => ({ id, name, type: { displayValue: 'Outfit' } });
  const api = { searchCosmetics: async (q) => ({ raven: [cos('CID_raven', 'Raven')], peely: [cos('CID_p1', 'Peely'), cos('CID_p2', 'Peely')], pe: [cos('CID_p1', 'Peely'), cos('CID_x', 'Pepper')], none: [] })[q] || [], cosmeticById: async (id) => (id === 'CID_raven' ? cos(id, 'Raven') : null) };
  const item = await wl.add(g, u, 'raven', api);
  assert.strictEqual(item.id, 'CID_raven');
  await assert.rejects(() => wl.add(g, u, 'CID_raven', api), (e) => e instanceof UserError && e.key === 'wishlist.already');
  await assert.rejects(() => wl.add(g, u, 'peely', api), (e) => e.key === 'wishlist.ambiguous');
  await assert.rejects(() => wl.add(g, u, 'pe', api), (e) => e.key === 'wishlist.ambiguous');
  await assert.rejects(() => wl.add(g, u, 'none', api), (e) => e.key === 'wishlist.notFound');
  await assert.rejects(() => wl.add(g, u, '  ', api), (e) => e.key === 'wishlist.notFound');
  for (let i = 0; i < wl.MAX_ITEMS - 1; i++) repo.fnpack.wishlist.add(g, u, 'X_' + i, 'x' + i);
  await assert.rejects(() => wl.add(g, u, 'raven', api), (e) => e.key === 'wishlist.full');
  const rows = repo.fnpack.wishlist.list(g, u);
  assert.match(textOf({ embeds: [wl.listEmbed(g, rows, new Set(['CID_raven']))] }), /Raven/);
  assert.strictEqual(wl.remove(g, u, 'rav').item_id, 'CID_raven');
  assert.throws(() => wl.remove(g, u, 'nothing-here'), (e) => e.key === 'wishlist.notInList');
  assert.strictEqual(repo.fnpack.wishlist.purgeUser(g, u) > 0, true);
});

test('fnweekly: weekInfo / rank / diff are pure and sane', () => {
  const sun = Date.parse('2026-12-13T20:30:00Z'); // Sunday 21:30 Berlin
  const w = weekly.weekInfo(sun, 'Europe/Berlin');
  assert.strictEqual(w.weekday, 0); assert.strictEqual(w.hour, 21); assert.strictEqual(w.key, '2026-W50');
  assert.strictEqual(weekly.weekInfo(Date.parse('2026-12-14T08:00:00Z'), 'Europe/Berlin').key, '2026-W51'); // Monday starts the next ISO week
  assert.strictEqual(weekly.weekInfo(Date.parse('2026-12-31T12:00:00Z'), 'Europe/Berlin').key, '2026-W53');
  assert.deepStrictEqual(weekly.diff({ wins: 5, kills: 10, matches: 3 }, { wins: 7, kills: 4, matches: 1 }), { wins: 0, kills: 6, matches: 2 });
  const ranked = weekly.rank([{ userId: 'b', wins: 1, kills: 5 }, { userId: 'a', wins: 1, kills: 9 }, { userId: 'z', wins: 0, kills: 0 }, { userId: 'c', wins: 3, kills: 1 }]);
  assert.deepStrictEqual(ranked.map((r) => r.userId), ['c', 'a', 'b']);
});

const statsFor = (map) => async (account) => { const v = map[account]; if (v instanceof Error) throw v; return { stats: { all: { overall: v } } }; };
const privateErr = () => Object.assign(new Error('private'), { code: 'PRIVATE' });

test('fnweekly.run: first snapshot is a baseline, next run diffs, coins go to the top, one post per week', async () => {
  const w = world(); const g = w.guild.id; settings.set(g, 'fnpack.channelId', w.ch.id);
  for (const [u, acc] of [['11', 'alpha'], ['12', 'beta'], ['13', 'gamma'], ['14', 'hidden']]) { repo.members.ensure(g, u); repo.members.setLink(g, u, 'fortnite', acc); }
  const t0 = Date.parse('2026-12-06T19:00:00Z');
  const base = { alpha: { wins: 10, kills: 100, matches: 50 }, beta: { wins: 4, kills: 40, matches: 20 }, gamma: { wins: 0, kills: 5, matches: 5 }, hidden: privateErr() };
  const first = await weekly.run(w.guild, { key: '2026-W49', statsFn: statsFor(base), delayMs: 0, nowTs: t0 });
  assert.strictEqual(first.top.length, 0); assert.strictEqual(first.baselines, 3); // baselines only, nobody paid
  const now2 = { alpha: { wins: 11, kills: 130, matches: 58 }, beta: { wins: 6, kills: 41, matches: 25 }, gamma: { wins: 0, kills: 5, matches: 5 }, hidden: privateErr() };
  const t1 = Date.parse('2026-12-13T19:00:00Z');
  const before = repo.members.get(g, '12').coins;
  const second = await weekly.run(w.guild, { key: '2026-W50', statsFn: statsFor(now2), delayMs: 0, nowTs: t1 });
  assert.deepStrictEqual(second.top.map((r) => [r.userId, r.wins, r.kills]), [['12', 2, 1], ['11', 1, 30]]);
  assert.deepStrictEqual(second.paid, [{ userId: '12', coins: 500 }, { userId: '11', coins: 300 }]);
  assert.strictEqual(repo.members.get(g, '12').coins, before + 500);
  assert.ok(second.posted);
  assert.match(textOf(w.sent.at(-1)), /<@12>/);
  assert.strictEqual(await weekly.run(w.guild, { key: '2026-W50', statsFn: statsFor(now2), delayMs: 0, nowTs: t1 }), null); // dedupe
  assert.strictEqual(repo.fnpack.weekly.last(g).week_key, '2026-W50');
});

test('fnweekly.run: a total stats outage throws and releases the week key for a retry', async () => {
  const w = world(); const g = w.guild.id; settings.set(g, 'fnpack.channelId', w.ch.id);
  repo.members.setLink(g, '21', 'fortnite', 'down');
  await assert.rejects(() => weekly.run(w.guild, { key: '2026-W50', statsFn: async () => { throw new Error('503'); }, delayMs: 0 }));
  assert.strictEqual(repo.fnpack.weekly.has(g, '2026-W50'), false);
});

test('fnweekly.tick: Sundays after the configured hour only, once per week; baselines are taken for new linkers', async () => {
  const w = world(); const g = w.guild.id; settings.set(g, 'fnpack.channelId', w.ch.id);
  repo.members.setLink(g, '31', 'fortnite', 'solo');
  const stats = statsFor({ solo: { wins: 1, kills: 2, matches: 3 } });
  const sat = Date.parse('2026-12-12T20:00:00Z'); const sunEarly = Date.parse('2026-12-13T10:00:00Z'); const sunLate = Date.parse('2026-12-13T19:30:00Z');
  assert.deepStrictEqual(await weekly.tick(w.client, { nowTs: sat, statsFn: stats, delayMs: 0 }), []);
  assert.ok(repo.fnpack.snapshots.latest(g, '31')); // baseline taken on Saturday
  assert.deepStrictEqual(await weekly.tick(w.client, { nowTs: sunEarly, statsFn: stats, delayMs: 0 }), []); // 11:00 Berlin < 20
  const r = await weekly.tick(w.client, { nowTs: sunLate, statsFn: stats, delayMs: 0 });
  assert.strictEqual(r.length, 1);
  assert.deepStrictEqual(await weekly.tick(w.client, { nowTs: sunLate + 1800_000, statsFn: stats, delayMs: 0 }), []);
});

// ---------- kill race ----------
test('killrace: outcome + payouts are pure and fair', () => {
  const subs = (a, b) => [{ side: 'a', kills: a }, { side: 'b', kills: b }];
  assert.deepStrictEqual(kr.outcome(subs(10, 4)), { winner: 'a', a: 10, b: 4 });
  assert.strictEqual(kr.outcome(subs(3, 8)).winner, 'b');
  assert.strictEqual(kr.outcome(subs(5, 5)).winner, 'tie');
  assert.throws(() => kr.outcome([{ side: 'a', kills: 1 }]), (e) => e.key === 'killrace.needBoth');
  const members = [{ user_id: '1', side: 'a' }, { user_id: '2', side: 'a' }, { user_id: '3', side: 'b' }];
  assert.deepStrictEqual(kr.payouts(members, { winner: 'a' }, 100), [{ userId: '1', coins: 100 }, { userId: '2', coins: 100 }]);
  assert.deepStrictEqual(kr.payouts(members, { winner: 'tie' }, 101).map((p) => p.coins), [50, 50, 50]);
  assert.deepStrictEqual(kr.payouts(members, { winner: 'a' }, 0), []);
});

const shot = (extra = {}) => ({ url: 'https://cdn.test/a.png', contentType: 'image/png', size: 1000, ...extra });
const fetchOk = async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });

test('killrace: full flow create → join → submit → confirm pays the winners once', async () => {
  const w = world(); const g = w.guild.id; settings.set(g, 'fnpack.channelId', w.ch.id);
  const staff = w.member('900', 'staff', STAFF); const p1 = w.member('1001', 'p1'); const p2 = w.member('1002', 'p2'); const q1 = w.member('1003', 'q1');
  const created = await kr.create(inter(w, staff, 'killrace', 'create'), { teamA: 'Falcons', teamB: 'Eagles', reward: 200 });
  const id = created.race.id;
  assert.ok(textOf(w.sent.at(-1)).includes('Falcons'));
  const press = async (m, action, ...args) => { const i = inter(w, m, 'killrace', null); await kr.handleComponent(i, { action, args: [String(id), ...args] }); return i; };
  assert.match(repliesText(await press(p1, 'join', 'a')), /Falcons/);
  await press(p2, 'join', 'a'); await press(q1, 'join', 'b');
  assert.match(repliesText(await press(p1, 'join', 'a')), /👍/);
  // not a member → can't submit
  const outsider = w.member('1999', 'out');
  await assert.rejects(() => kr.submit(inter(w, outsider, 'killrace', 'submit'), { id, kills: 3, screenshot: shot() }, { fetchFn: fetchOk }), (e) => e.key === 'killrace.notMember');
  await assert.rejects(() => kr.submit(inter(w, p1, 'killrace', 'submit'), { id, kills: 3, screenshot: shot({ contentType: 'text/plain' }) }, { fetchFn: fetchOk }), (e) => e.key === 'killrace.notImage');
  await assert.rejects(() => kr.submit(inter(w, p1, 'killrace', 'submit'), { id, kills: 9999, screenshot: shot() }, { fetchFn: fetchOk }), (e) => e.key === 'killrace.badKills');
  // confirm before both teams submitted → rejected, race stays open
  await kr.submit(inter(w, p1, 'killrace', 'submit'), { id, kills: 12, screenshot: shot() }, { fetchFn: fetchOk });
  await assert.rejects(() => kr.confirm(w.guild, id, staff), (e) => e.key === 'killrace.needBoth');
  assert.strictEqual(repo.fnpack.races.get(g, id).status, 'open');
  await kr.submit(inter(w, q1, 'killrace', 'submit'), { id, kills: 7, screenshot: shot() }, { fetchFn: async () => ({ ok: false }) }); // download failure falls back to the Discord url
  // non-staff can't confirm
  await assert.rejects(() => kr.confirm(w.guild, id, p1), (e) => e.key === 'killrace.staffOnly');
  const b1 = repo.members.get(g, '1001').coins; const b3 = repo.members.get(g, '1003').coins;
  const res = await kr.confirm(w.guild, id, staff);
  assert.strictEqual(res.result.winner, 'a'); assert.strictEqual(res.paid.length, 2);
  assert.strictEqual(repo.members.get(g, '1001').coins, b1 + 200); assert.strictEqual(repo.members.get(g, '1003').coins, b3);
  assert.match(textOf(w.sent.at(-1)), /Falcons/);
  await assert.rejects(() => kr.confirm(w.guild, id, staff), (e) => e.key === 'killrace.closed'); // no double pay
  assert.strictEqual(repo.members.get(g, '1001').coins, b1 + 200);
  await assert.rejects(() => press(q1, 'join', 'a'), (e) => e.key === 'killrace.closed');
});

test('killrace: can’t switch sides after submitting, can leave before; cancel pays nothing; create validates', async () => {
  const w = world(); const g = w.guild.id; settings.set(g, 'fnpack.channelId', w.ch.id);
  const staff = w.member('900', 'staff', STAFF); const p = w.member('2001', 'p');
  await assert.rejects(() => kr.create(inter(w, staff, 'killrace', 'create'), { teamA: 'Same', teamB: 'same', reward: 0 }), (e) => e.key === 'killrace.badTeams');
  await assert.rejects(() => kr.create(inter(w, staff, 'killrace', 'create'), { teamA: 'A', teamB: 'B', reward: 999999 }), (e) => e.key === 'killrace.badReward');
  const { race } = await kr.create(inter(w, staff, 'killrace', 'create'), { teamA: 'A', teamB: 'B', reward: 50 });
  const press = (m, action, ...args) => kr.handleComponent(inter(w, m, 'killrace', null), { action, args: [String(race.id), ...args] });
  await press(p, 'join', 'a'); await press(p, 'leave');
  assert.strictEqual(repo.fnpack.races.sideOf(race.id, p.id), null);
  await press(p, 'join', 'a');
  await kr.submit(inter(w, p, 'killrace', 'submit'), { id: race.id, kills: 4, screenshot: shot() }, { fetchFn: fetchOk });
  await assert.rejects(() => press(p, 'join', 'b'), (e) => e.key === 'killrace.alreadySubmittedOther');
  await assert.rejects(() => press(p, 'leave'), (e) => e.key === 'killrace.alreadySubmittedLeave');
  const before = repo.members.get(g, p.id).coins;
  await kr.cancel(w.guild, race.id, staff);
  assert.strictEqual(repo.fnpack.races.get(g, race.id).status, 'cancelled');
  assert.strictEqual(repo.members.get(g, p.id).coins, before);
  await assert.rejects(() => kr.cancel(w.guild, race.id, staff), (e) => e.key === 'killrace.closed');
});

test('killrace: staff-only buttons, command wrappers and the message buttons carry persistent ids', async () => {
  const w = world(); settings.set(w.guild.id, 'fnpack.channelId', w.ch.id); const staff = w.member('900', 'staff', STAFF); const p = w.member('2101', 'p');
  const { race, message } = await kr.create(inter(w, staff, 'killrace', 'create'), { teamA: 'X', teamB: 'Y', reward: 0 });
  const ids = message.payload.components[0].components.map((c) => c.data.custom_id);
  assert.deepStrictEqual(ids, ['kr:join:' + race.id + ':a', 'kr:join:' + race.id + ':b', 'kr:leave:' + race.id, 'kr:confirm:' + race.id, 'kr:cancel:' + race.id]);
  await assert.rejects(() => kr.handleComponent(inter(w, p, 'killrace', null), { action: 'cancel', args: [String(race.id)] }), (e) => e.key === 'killrace.staffOnly');
  const cmd = require('../src/commands/gaming/killrace');
  const asUser = inter(w, p, 'killrace', 'create', { team_a: 'A', team_b: 'B' });
  await assert.rejects(() => cmd.execute(asUser), (e) => e.key === 'killrace.staffOnly');
  const lst = inter(w, p, 'killrace', 'list'); await cmd.execute(lst);
  assert.match(repliesText(lst), /X/);
});

// ---------- maps ----------
test('maps: code normalisation, add / duplicate / limits / search / list / remove permissions', () => {
  assert.strictEqual(maps.normalizeCode('1234 5678 9012'), '1234-5678-9012');
  assert.strictEqual(maps.normalizeCode('123456789012'), '1234-5678-9012');
  for (const bad of ['', '1234', '1234-5678-901x', '1234-5678-90123', null]) assert.throws(() => maps.normalizeCode(bad), (e) => e.key === 'map.badCode');
  const g = 'mapguild';
  const m = maps.add(g, '1', { code: '1111 2222 3333', name: '  Aim   Trainer\n Pro ', type: 'aim', description: 'x' });
  assert.strictEqual(m.name, 'Aim Trainer Pro'); assert.strictEqual(m.code, '1111-2222-3333');
  assert.throws(() => maps.add(g, '2', { code: '111122223333', name: 'dup', type: 'aim' }), (e) => e.key === 'map.exists');
  assert.throws(() => maps.add(g, '2', { code: '444455556666', name: 'bad', type: 'nope' }), (e) => e.key === 'map.badType');
  assert.throws(() => maps.add(g, '2', { code: '444455556666', name: '   ', type: 'aim' }), (e) => e.key === 'map.badName');
  maps.add(g, '2', { code: '444455556666', name: 'Box Wars', type: 'boxfight' });
  const text = (e) => e.data.description;
  assert.match(text(maps.search(g, 'aim')), /Aim Trainer Pro/);
  assert.match(text(maps.search(g, '4444')), /Box Wars/);
  assert.doesNotMatch(text(maps.search(g, 'aim', { type: 'boxfight' })), /Aim Trainer/);
  assert.throws(() => maps.search(g, ''), (e) => e.key === 'map.needQuery');
  assert.match(text(maps.list(g)), /Box Wars/);
  assert.match(maps.list(g, { type: 'aim', page: 9 }).data.footer.text, /1\/1/);
  const rando = { id: '3', permissions: perms(), guild: { id: g } };
  assert.throws(() => maps.remove(g, rando, '1111-2222-3333'), (e) => e.key === 'map.cannotRemove');
  assert.strictEqual(maps.remove(g, { id: '1', permissions: perms(), guild: { id: g } }, '1111 2222 3333').name, 'Aim Trainer Pro');
  assert.strictEqual(maps.remove(g, { id: '9', permissions: perms(...STAFF), guild: { id: g } }, '444455556666').name, 'Box Wars');
  assert.throws(() => maps.remove(g, rando, '444455556666'), (e) => e.key === 'map.notFound');
  assert.match(text(maps.list(g)), /ما فيه خرائط/);
  for (let i = 0; i < maps.MAX_PER_USER; i++) repo.fnpack.maps.add(g, { code: String(100000000000 + i).replace(/(\d{4})(\d{4})(\d{4})/, '$1-$2-$3'), name: 'm' + i, type: 'fun', addedBy: '7' });
  assert.throws(() => maps.add(g, '7', { code: '999988887777', name: 'one more', type: 'fun' }), (e) => e.key === 'map.limit');
});

test('/map command: add + search through the interaction', async () => {
  const w = world(); const u = w.member('3001', 'mapper'); const cmd = require('../src/commands/gaming/map');
  const add = inter(w, u, 'map', 'add', { code: '5555-6666-7777', name: 'Edit Course', type: 'edit' }); await cmd.execute(add);
  assert.match(repliesText(add), /5555-6666-7777/);
  const s = inter(w, u, 'map', 'search', { query: 'course' }); await cmd.execute(s);
  assert.match(repliesText(s), /Edit Course/);
  const rm = inter(w, u, 'map', 'remove', { code: '555566667777' }); await cmd.execute(rm);
  assert.match(repliesText(rm), /Edit Course/);
});

// ---------- season ----------
test('season: parseEnd validates dates, remaining counts down', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  assert.strictEqual(season.parseEnd('2027-03-07', undefined, now), Date.parse('2027-03-07T04:00:00Z'));
  assert.strictEqual(season.parseEnd('2027-03-07', '18:30', now), Date.parse('2027-03-07T18:30:00Z'));
  for (const bad of ['07.03.2027', '2027-02-31', '2027-13-01', '', null]) assert.throws(() => season.parseEnd(bad, undefined, now), (e) => e.key === 'season.badDate');
  assert.throws(() => season.parseEnd('2027-03-07', '25:00', now), (e) => e.key === 'season.badDate');
  assert.throws(() => season.parseEnd('2026-12-01', undefined, now), (e) => e.key === 'season.past');
  assert.throws(() => season.parseEnd('2029-01-01', undefined, now), (e) => e.key === 'season.tooFar');
  assert.deepStrictEqual(season.remaining(now + 3 * 864e5 + 5 * 36e5, now), { ended: false, days: 3, hours: 5 });
  assert.strictEqual(season.remaining(now - 1, now).ended, true);
});

test('season: tick posts the 7-day reminder once, only when a channel is set, and a new date re-arms it', async () => {
  const w = world(); const g = w.guild.id;
  const now = Date.parse('2026-12-13T12:00:00Z');
  season.set(g, { date: '2026-12-25', name: 'Chapter 9 Season 1' }, now);
  assert.deepStrictEqual(await season.tick(w.client, { nowTs: now }), []);           // > 7 days away
  assert.deepStrictEqual(await season.tick(w.client, { nowTs: Date.parse('2026-12-19T00:00:00Z') }), []); // no channel yet
  settings.set(g, 'fnpack.channelId', w.ch.id);
  assert.deepStrictEqual(await season.tick(w.client, { nowTs: Date.parse('2026-12-19T00:00:00Z') }), [g]);
  assert.match(textOf(w.sent.at(-1)), /Chapter 9 Season 1/);
  assert.deepStrictEqual(await season.tick(w.client, { nowTs: Date.parse('2026-12-19T06:00:00Z') }), []);
  assert.strictEqual(w.sent.length, 1);
  season.set(g, { date: '2027-01-20' }, now); // re-armed
  assert.strictEqual(settings.get(g).fnpack.season.reminded, false);
  season.clear(g); assert.strictEqual(settings.get(g).fnpack.season.endsAt, null);
});

test('season: embed with and without a date; a failing build lookup is ignored', async () => {
  const g = 'seasonguild'; const now = Date.parse('2026-12-13T12:00:00Z');
  assert.match((await season.embed(g, { nowTs: now, buildFn: async () => { throw new Error('x'); } })).data.description, /season set/);
  season.set(g, { date: '2027-01-02' }, now);
  const e = await season.embed(g, { nowTs: now, buildFn: async () => '++Fortnite+Release-39.10-CL-1' });
  assert.match(e.data.description, /19/); assert.strictEqual(e.data.fields[0].value, '39.10');
  const e2 = await season.embed(g, { nowTs: now, buildFn: async () => { throw new Error('x'); } });
  assert.ok(!e2.data.fields?.length);
});

test('/season and /fnshop commands: staff-only gates and settings', async () => {
  const w = world(); const g = w.guild.id; const staff = w.member('900', 'staff', STAFF); const user = w.member('901', 'user');
  const sc = require('../src/commands/gaming/season'); const fc = require('../src/commands/gaming/fnshop');
  await assert.rejects(() => sc.execute(inter(w, user, 'season', 'set', { date: '2027-03-01' })), (e) => e.key === 'season.staffOnly');
  const ok = inter(w, staff, 'season', 'set', { date: '2027-03-01', name: 'S2' }); await sc.execute(ok);
  assert.strictEqual(settings.get(g).fnpack.season.name, 'S2');
  await assert.rejects(() => fc.execute(inter(w, user, 'fnshop', 'setup', { channel: w.ch })), (e) => e.key === 'fnshop.staffOnly');
  const setup = inter(w, staff, 'fnshop', 'setup', { channel: w.ch, ping_role: { id: '55' } }); await fc.execute(setup);
  assert.strictEqual(settings.get(g).fnpack.channelId, w.ch.id); assert.strictEqual(settings.get(g).fnpack.shop.pingRoleId, '55');
  const ws = inter(w, staff, 'fnshop', 'weekly-setup', { hour: 18, timezone: 'Europe/Berlin', rewards: '1000, 500,250' }); await fc.execute(ws);
  assert.deepStrictEqual(settings.get(g).fnpack.weekly.rewards, [1000, 500, 250]); assert.strictEqual(settings.get(g).fnpack.weekly.hour, 18);
  await assert.rejects(() => fc.execute(inter(w, staff, 'fnshop', 'weekly-setup', { rewards: '10,abc' })), (e) => e.key === 'fnshop.badRewards');
  await assert.rejects(() => fc.execute(inter(w, staff, 'fnshop', 'weekly-setup', { timezone: 'Mars/Base' })), (e) => e.key === 'birthday.badTimezone');
  await assert.rejects(() => fc.execute(inter(w, user, 'fnshop', 'weekly-run')), (e) => e.key === 'fnshop.staffOnly');
  await assert.rejects(() => fc.execute(inter(w, user, 'fnshop', 'weekly-last')), (e) => e.key === 'fnshop.noWeekly');
});

test('guildMemberRemove purges the wishlist and snapshots of the leaver', async () => {
  const g = 'leaveguild';
  repo.fnpack.wishlist.add(g, '5', 'CID_a', 'A'); repo.fnpack.snapshots.add(g, '5', { wins: 1, kills: 1, matches: 1 });
  const ev = require('../src/events/guildMemberRemove');
  await ev.execute({}, { id: '5', guild: { id: g, channels: { cache: new Collection() } }, user: { id: '5', tag: 'x', bot: false, send: async () => {} }, partial: false, roles: { cache: new Collection() } }).catch(() => {});
  assert.strictEqual(repo.fnpack.wishlist.list(g, '5').length, 0);
  assert.strictEqual(repo.fnpack.snapshots.latest(g, '5'), undefined);
});
