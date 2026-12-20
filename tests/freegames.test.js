'use strict';
/** Free-game alerts (/freegames): Epic + GamerPower parsing, title cleaning, store filter, dedupe, embeds, posting, setup, commands. Offline (fake fetch). */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, PermissionFlagsBits } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const fg = require('../src/systems/freegames');
const cmd = require('../src/commands/gaming/freegames');
const { loadCommands } = require('../src/handlers/loader');

const perms = (...flags) => ({ has: (f) => [].concat(f).every((x) => flags.includes(x)), any: (f) => [].concat(f).some((x) => flags.includes(x)) });
const NOW = Date.parse('2026-12-13T12:00:00Z');

const epicJson = () => ({ data: { Catalog: { searchStore: { elements: [
  { id: 'e1', title: 'Skull and Bones™ Deluxe Edition', productSlug: 'skull-and-bones/home', keyImages: [{ type: 'Thumbnail', url: 'https://img/t.jpg' }, { type: 'OfferImageWide', url: 'https://img/w.jpg' }],
    price: { totalPrice: { originalPrice: 3999, fmtPrice: { originalPrice: '€39.99' } } },
    promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: '2026-12-11T16:00:00.000Z', endDate: '2026-12-18T16:00:00.000Z', discountSetting: { discountPercentage: 0 } }] }], upcomingPromotionalOffers: [] } },
  { id: 'e2', title: 'Upcoming Game', keyImages: [], price: { totalPrice: { originalPrice: 1999, fmtPrice: { originalPrice: '€19.99' } } },
    promotions: { promotionalOffers: [], upcomingPromotionalOffers: [{ promotionalOffers: [{ startDate: '2026-12-18T16:00:00.000Z', endDate: '2026-12-25T16:00:00.000Z', discountSetting: { discountPercentage: 0 } }] }] } },
  { id: 'e3', title: 'Discounted 50%', keyImages: [], price: { totalPrice: { originalPrice: 1999, fmtPrice: { originalPrice: '€19.99' } } },
    promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: '2026-12-01T16:00:00.000Z', endDate: '2026-12-30T16:00:00.000Z', discountSetting: { discountPercentage: 50 } }] }] } },
  { id: 'e4', title: 'Always Free', keyImages: [], price: { totalPrice: { originalPrice: 0, fmtPrice: { originalPrice: '0' } } },
    promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: '2026-12-01T16:00:00.000Z', endDate: '2026-12-30T16:00:00.000Z', discountSetting: { discountPercentage: 0 } }] }] } },
  { id: 'e5', title: 'Expired Promo', keyImages: [], price: { totalPrice: { originalPrice: 500, fmtPrice: { originalPrice: '€5' } } },
    promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: '2026-11-01T16:00:00.000Z', endDate: '2026-11-08T16:00:00.000Z', discountSetting: { discountPercentage: 0 } }] }] } },
] } } } });
const gpJson = () => [
  { id: 1, title: 'Skull and Bones Deluxe Edition (Epic Games) Giveaway', worth: '$39.99', image: 'https://gp/i1.jpg', open_giveaway_url: 'https://www.gamerpower.com/open/sb', published_date: '2026-12-11 10:00:00', type: 'Game', platforms: 'PC, Epic Games Store', end_date: '2026-12-18 23:59:00', status: 'Active' },
  { id: 2, title: 'Dwarven Realms (Steam) Key Giveaway', worth: '$9.99', image: 'https://gp/i2.jpg', open_giveaway_url: 'https://www.gamerpower.com/open/dr', published_date: '2026-12-12 10:00:00', type: 'Game', platforms: 'PC, Steam', end_date: 'N/A', status: 'Active' },
  { id: 3, title: 'Horn (Mobile) Giveaway', worth: 'N/A', image: 'x', open_giveaway_url: 'https://www.gamerpower.com/open/horn', published_date: '2026-12-12 09:00:00', type: 'Game', platforms: 'Android, iOS', end_date: '2026-12-20 23:59:00', status: 'Active' },
  { id: 4, title: 'Old One (Steam) Giveaway', worth: '$5', image: 'x', open_giveaway_url: 'https://www.gamerpower.com/open/old', published_date: '2026-11-01 09:00:00', type: 'Game', platforms: 'PC, Steam', end_date: '2026-12-01 23:59:00', status: 'Active' },
  { id: 5, title: 'Some DLC Giveaway', worth: '$5', image: 'x', open_giveaway_url: 'https://www.gamerpower.com/open/dlc', published_date: '2026-12-12 09:00:00', type: 'DLC', platforms: 'PC, Steam', end_date: 'N/A', status: 'Active' },
  { id: 6, title: 'Ended Game Giveaway', worth: '$5', image: 'x', open_giveaway_url: 'https://www.gamerpower.com/open/ended', published_date: '2026-12-12 09:00:00', type: 'Game', platforms: 'PC, Steam', end_date: 'N/A', status: 'Expired' },
  { id: 7, title: 'Indie (itch.io) Giveaway', worth: '$3', image: 'x', open_giveaway_url: 'https://www.gamerpower.com/open/indie', published_date: '2026-12-12 09:00:00', type: 'Game', platforms: 'PC, Itch.io, DRM-Free', end_date: 'N/A', status: 'Active' },
];
const fakeFetch = ({ epic = epicJson(), gp = gpJson(), epicFails = false, epicMainFails = false } = {}) => async (url) => {
  if (url.startsWith('https://store-site-backend-static.epicgames.com/')) { if (epicFails || epicMainFails) throw new Error('fetch failed'); return { ok: true, status: 200, json: async () => epic }; }
  if (url.startsWith('https://store-site-backend-static-ipv4.ak.epicgames.com/')) { if (epicFails) throw new Error('fetch failed'); return { ok: true, status: 200, json: async () => epic }; }
  if (url.startsWith('https://www.gamerpower.com/api/giveaways')) return { ok: true, status: 200, json: async () => gp };
  throw new Error('unexpected url ' + url);
};

function world() {
  const guild = M.makeGuild();
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const chan = M.makeChannel(guild, 'free-games'); const chat = M.makeChannel(guild, 'general');
  const posted = [];
  for (const ch of [chan, chat]) ch.permissionsFor = () => ({ has: () => true });
  chan.send = async (p) => { posted.push(p); return M.makeMessage(chan); };
  const client = M.makeClient(new Collection()); client.guilds.cache.set(guild.id, guild);
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  return { guild, chan, chat, posted, client, member };
}
function run(w, member, sub, values = {}) {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel: w.chat, commandName: 'freegames', options: M.makeOptions({ sub, values }) });
  return { i, exec: () => cmd.execute(i) };
}
const text = (i) => i.replies.map((r) => (r.embeds || []).map((e) => `${e.data.title || ''} ${e.data.description || ''} ${(e.data.fields || []).map((f) => `${f.name} ${f.value}`).join(' ')}`).join(' ')).join(' ');
const admin = (w) => w.member('900', 'admin', [PermissionFlagsBits.ManageGuild]);

test('/freegames is loaded with the expected subcommands', () => {
  const c = loadCommands().get('freegames');
  assert.ok(c);
  assert.deepStrictEqual(c.data.toJSON().options.map((o) => o.name), ['now', 'setup', 'sources', 'stores', 'check', 'status']);
});

test('parseEpic: only 100%-off offers that are live now, with image, slug link, end date and original price', () => {
  const games = fg.parseEpic(epicJson(), NOW);
  assert.deepStrictEqual(games.map((x) => x.title), ['Skull and Bones™ Deluxe Edition']);
  const x = games[0];
  assert.strictEqual(x.image, 'https://img/w.jpg', 'prefers the wide offer image');
  assert.strictEqual(x.url, 'https://store.epicgames.com/ar/p/skull-and-bones');
  assert.strictEqual(x.endTs, Date.parse('2026-12-18T16:00:00Z')); assert.strictEqual(x.worth, '€39.99');
  assert.match(x.key, /^epic:e1:/); assert.strictEqual(x.platform, 'Epic Games Store');
  assert.deepStrictEqual(fg.parseEpic(null, NOW), []); assert.deepStrictEqual(fg.parseEpic({ data: {} }, NOW), []);
});

test('parseGamerPower: active games only, store tags stripped from titles, N/A dates → null, expired skipped', () => {
  const games = fg.parseGamerPower(gpJson(), NOW);
  assert.deepStrictEqual(games.map((x) => x.title), ['Skull and Bones Deluxe Edition', 'Dwarven Realms', 'Horn', 'Indie']);
  const dr = games.find((x) => x.title === 'Dwarven Realms');
  assert.strictEqual(dr.endTs, null); assert.strictEqual(dr.worth, '$9.99'); assert.strictEqual(dr.key, 'gp:2'); assert.strictEqual(dr.platform, 'PC, Steam');
  assert.strictEqual(games[0].endTs, Date.parse('2026-12-18T23:59:00Z'));
  assert.strictEqual(fg.cleanGiveawayTitle('Hades (Epic Games) Giveaway'), 'Hades');
  assert.strictEqual(fg.cleanGiveawayTitle('Foo: Bar (Remastered) Giveaway'), 'Foo: Bar (Remastered)', 'real parentheses are kept');
  assert.strictEqual(fg.parseGpDate('N/A'), null); assert.strictEqual(fg.parseGpDate('2027-01-05 23:59:59'), Date.parse('2027-01-05T23:59:59Z'));
});

test('titleKeyOf: same game across sources normalizes to the same key', () => {
  assert.strictEqual(fg.titleKeyOf('Skull and Bones™ Deluxe Edition!'), fg.titleKeyOf('Skull and Bones Deluxe Edition'));
  assert.notStrictEqual(fg.titleKeyOf('Hades'), fg.titleKeyOf('Hades II'));
});

test('matchesStores: default list skips mobile / itch / DRM-free; custom list is respected; Epic API entries always pass', () => {
  const gp = (platform) => ({ source: 'gamerpower', platform });
  assert.ok(fg.matchesStores(gp('PC, Steam'), [])); assert.ok(fg.matchesStores(gp('PC, Epic Games Store'), [])); assert.ok(fg.matchesStores(gp('PS5, Xbox One'), []));
  assert.ok(!fg.matchesStores(gp('Android, iOS'), [])); assert.ok(!fg.matchesStores(gp('PC, Itch.io, DRM-Free'), [])); assert.ok(!fg.matchesStores(gp('VR'), []));
  assert.ok(fg.matchesStores(gp('PC, Itch.io'), ['itch'])); assert.ok(!fg.matchesStores(gp('PC, Steam'), ['itch']));
  assert.ok(fg.matchesStores({ source: 'epic', platform: 'Epic Games Store' }, ['steam']));
  assert.deepStrictEqual(fg.parseStores('Steam, GOG،  epic\n'), ['steam', 'gog', 'epic']);
});

test('collect: merges both sources (Epic first) and survives a failing source', async () => {
  const ok = await fg.collect({}, { fetchFn: fakeFetch(), nowTs: NOW });
  assert.deepStrictEqual(ok.errors, []); assert.strictEqual(ok.games[0].source, 'epic'); assert.strictEqual(ok.games.length, 5);
  const bad = await fg.collect({}, { fetchFn: fakeFetch({ epicFails: true }), nowTs: NOW });
  assert.deepStrictEqual(bad.errors.map((e) => e.source), ['epic']); assert.strictEqual(bad.games.length, 4, 'GamerPower still works');
  const onlyGp = await fg.collect({ epic: false }, { fetchFn: fakeFetch(), nowTs: NOW });
  assert.ok(onlyGp.games.every((x) => x.source === 'gamerpower'));
  const http500 = await fg.collect({}, { fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }), nowTs: NOW });
  assert.strictEqual(http500.errors.length, 2); assert.strictEqual(http500.games.length, 0);
});

test('gameMessage: Arabic embed with title, image, end time, link button and optional ping role', () => {
  const game = fg.parseEpic(epicJson(), NOW)[0];
  const plain = fg.gameMessage('g-fg-msg', game);
  const d = plain.embeds[0].data;
  assert.match(d.title, /لعبة مجانية: Skull and Bones/); assert.strictEqual(d.image.url, 'https://img/w.jpg'); assert.strictEqual(d.url, game.url);
  assert.ok(d.fields.some((f) => /<t:\d+:R>/.test(f.value)), 'end date field'); assert.ok(d.fields.some((f) => f.value.includes('€39.99')));
  const btn = plain.components[0].toJSON().components[0];
  assert.strictEqual(btn.style, 5); assert.strictEqual(btn.url, game.url); assert.strictEqual(plain.content, undefined);
  const pinged = fg.gameMessage('g-fg-msg', game, { pingRoleId: '777' });
  assert.strictEqual(pinged.content, '<@&777>'); assert.deepStrictEqual(pinged.allowedMentions, { roles: ['777'], users: [] });
  const noEnd = fg.gameMessage('g-fg-msg', { ...game, endTs: null, worth: null, image: null });
  assert.ok(!noEnd.embeds[0].data.image); assert.match(JSON.stringify(noEnd.embeds[0].data.fields), /غير محدد/);
});

test('poll: posts new games once, dedupes across polls and across sources, respects the per-poll cap and store filter', async () => {
  const w = world(); const g = w.guild.id;
  settings.set(g, 'freegames.channelId', w.chan.id); settings.set(g, 'freegames.maxPerPoll', 2);
  const fetchFn = fakeFetch();
  const r1 = await fg.poll(w.client, { fetchFn, nowTs: NOW });
  assert.strictEqual(r1.posted, 2);
  assert.deepStrictEqual(w.posted.map((p) => p.embeds[0].data.title.replace('🎮 لعبة مجانية: ', '')), ['Skull and Bones™ Deluxe Edition', 'Dwarven Realms'], 'Epic first, then GamerPower; the GamerPower copy of Skull and Bones is a dup');
  assert.strictEqual(repo.freegames.count(g), 2);
  const r2 = await fg.poll(w.client, { fetchFn, nowTs: NOW + 1000 });
  assert.strictEqual(r2.posted, 0, 'mobile + itch are filtered, everything else already posted');
  assert.strictEqual(w.posted.length, 2);
  settings.set(g, 'freegames.stores', ['itch']);
  const r3 = await fg.poll(w.client, { fetchFn, nowTs: NOW + 2000 });
  assert.deepStrictEqual(w.posted.slice(2).map((p) => p.embeds[0].data.title), ['🎮 لعبة مجانية: Indie']);
  assert.strictEqual(r3.posted, 1);
});

test('poll: Epic API down → GamerPower alone covers Epic giveaways; the Epic copy is not re-posted when the API recovers', async () => {
  const w = world(); const g = w.guild.id;
  settings.set(g, 'freegames.channelId', w.chan.id);
  const r1 = await fg.poll(w.client, { fetchFn: fakeFetch({ epicFails: true }), nowTs: NOW });
  assert.strictEqual(r1.errors.length, 1); assert.strictEqual(r1.posted, 2);
  const r2 = await fg.poll(w.client, { fetchFn: fakeFetch(), nowTs: NOW + 1000 });
  assert.strictEqual(r2.posted, 0, 'title dedupe: same game from the official Epic API');
});

test('poll: ping role is mentioned, disabled sources / guild / missing channel post nothing, failed sends are retried', async () => {
  const w = world(); const g = w.guild.id;
  assert.strictEqual((await fg.poll(w.client, { fetchFn: fakeFetch(), nowTs: NOW })).posted, 0, 'no channel');
  settings.set(g, 'freegames.channelId', w.chan.id); settings.set(g, 'freegames.pingRoleId', '555');
  settings.set(g, 'freegames.enabled', false);
  assert.strictEqual((await fg.poll(w.client, { fetchFn: fakeFetch(), nowTs: NOW })).posted, 0, 'disabled');
  settings.set(g, 'freegames.enabled', true); settings.set(g, 'freegames.epic', false); settings.set(g, 'freegames.gamerpower', false);
  assert.strictEqual((await fg.poll(w.client, { fetchFn: fakeFetch(), nowTs: NOW })).posted, 0, 'both sources off');
  settings.set(g, 'freegames.epic', true);
  let fail = true; const send = w.chan.send;
  w.chan.send = async (p) => { if (fail) { const e = new Error('boom'); throw e; } return send(p); };
  assert.strictEqual((await fg.poll(w.client, { fetchFn: fakeFetch(), nowTs: NOW })).posted, 0);
  assert.strictEqual(repo.freegames.count(g), 0, 'failed send released the reservation');
  fail = false;
  assert.strictEqual((await fg.poll(w.client, { fetchFn: fakeFetch(), nowTs: NOW + 1000 })).posted, 1, 'retried and posted');
  assert.strictEqual(w.posted[0].content, '<@&555>');
});

test('repository: claim is atomic per guild+key, title dedupe window, prune, guild isolation', () => {
  const r = repo.freegames; const g = 'g-fg-repo';
  assert.strictEqual(r.claim(g, 'k1', { titleKey: 't1', title: 'T1', source: 'epic' }), true);
  assert.strictEqual(r.claim(g, 'k1', { titleKey: 't1', title: 'T1', source: 'epic' }), false);
  assert.strictEqual(r.claim('g-fg-other', 'k1', { titleKey: 't1', title: 'T1', source: 'epic' }), true);
  assert.ok(r.recentTitle(g, 't1', Date.now() - 1000)); assert.ok(!r.recentTitle(g, 't1', Date.now() + 1000)); assert.ok(!r.recentTitle(g, 'zzz', 0));
  r.setMessage(g, 'k1', 'm1'); assert.strictEqual(r.latest(g)[0].message_id, 'm1');
  assert.strictEqual(r.release(g, 'k1'), 1); assert.strictEqual(r.has(g, 'k1'), false);
  r.claim(g, 'k2', { titleKey: 't2', title: 'T2', source: 'gamerpower' });
  assert.ok(r.prune(Date.now() + 1000) >= 1); assert.strictEqual(r.count(g), 0);
});

test('setup: staff only, stores channel, ping role (existing / created / cleared), enable flag', async () => {
  const w = world(); const g = w.guild.id; const adm = admin(w);
  await assert.rejects(run(w, w.member('77', 'plain'), 'setup', { channel: w.chan }).exec(), (e) => e.key === 'freegames.staffOnly');
  await run(w, adm, 'setup', { channel: w.chan }).exec();
  assert.strictEqual(settings.get(g).freegames.channelId, w.chan.id); assert.strictEqual(settings.get(g).freegames.pingRoleId, null);
  const existing = M.makeRole(w.guild, 'My ping');
  await run(w, adm, 'setup', { channel: w.chan, ping_role: existing }).exec();
  assert.strictEqual(settings.get(g).freegames.pingRoleId, existing.id);
  await run(w, adm, 'setup', { channel: w.chan, clear_ping: true }).exec();
  assert.strictEqual(settings.get(g).freegames.pingRoleId, null);
  const s = run(w, adm, 'setup', { channel: w.chan, create_role: true }); await s.exec();
  const roleId = settings.get(g).freegames.pingRoleId; const role = w.guild.roles.cache.get(roleId);
  assert.strictEqual(role.name, '🎮│ألعاب مجانية'); assert.match(text(s.i), new RegExp(roleId));
  await run(w, adm, 'setup', { channel: w.chan, create_role: true }).exec();
  assert.strictEqual([...w.guild.roles.cache.values()].filter((r) => r.name === '🎮│ألعاب مجانية').length, 1, 'role reused');
  await run(w, adm, 'setup', { channel: w.chan, enabled: false }).exec();
  assert.strictEqual(settings.get(g).freegames.enabled, false);
});

test('sources / stores / status / now / check commands', async () => {
  const w = world(); const g = w.guild.id; const adm = admin(w); const plain = w.member('2', 'plain');
  await assert.rejects(run(w, plain, 'sources', { source: 'epic', enabled: false }).exec(), (e) => e.key === 'freegames.staffOnly');
  await assert.rejects(run(w, plain, 'status').exec(), (e) => e.key === 'freegames.staffOnly');
  await run(w, adm, 'sources', { source: 'epic', enabled: false }).exec();
  assert.strictEqual(settings.get(g).freegames.epic, false);
  await assert.rejects(run(w, adm, 'sources', { source: 'bogus', enabled: true }).exec(), (e) => e.key === 'freegames.badSource');
  await run(w, adm, 'stores', { list: 'steam, gog' }).exec();
  assert.deepStrictEqual(settings.get(g).freegames.stores, ['steam', 'gog']);
  await run(w, adm, 'stores', {}).exec();
  assert.deepStrictEqual(settings.get(g).freegames.stores, []);
  await assert.rejects(run(w, adm, 'check').exec(), (e) => e.key === 'freegames.notConfigured');
  settings.set(g, 'freegames.channelId', w.chan.id);
  const st = run(w, adm, 'status'); await st.exec();
  assert.match(text(st.i), /GamerPower/); assert.ok(st.i.replies[0].flags);
  // now: uses the real global fetch → stub it for the test
  const realFetch = global.fetch; global.fetch = fakeFetch();
  const realNow = Date.now; Date.now = () => NOW; // fixtures are dated around NOW; don't let the wall clock expire them
  try {
    settings.set(g, 'freegames.epic', true);
    const now = run(w, plain, 'now'); await now.exec();
    assert.match(text(now.i), /Dwarven Realms/); assert.ok(!/Horn/.test(text(now.i)), 'mobile filtered'); assert.strictEqual((text(now.i).match(/Skull and Bones/g) || []).length, 1, 'cross-source duplicate shown once');
    const chk = run(w, adm, 'check'); await chk.exec();
    assert.match(text(chk.i), /\*\*2\*\*/, 'check posts the 2 new games (Epic copy + Dwarven Realms); GamerPower duplicate, mobile and itch are skipped');
    assert.strictEqual(w.posted.length, 2);
  } finally { global.fetch = realFetch; Date.now = realNow; }
});

test('freegames: Epic falls back to the IPv4 host when the main host fails', async () => {
  const fg = require('../src/systems/freegames');
  const r = await fg.collect({ epic: true, gamerpower: false }, { fetchFn: fakeFetch({ epicMainFails: true }), nowTs: Date.parse('2026-12-14T12:00:00Z') });
  assert.strictEqual(r.errors.length, 0);
  assert.ok(r.games.some((x) => x.source === 'epic'));
  const r2 = await fg.collect({ epic: true, gamerpower: false }, { fetchFn: fakeFetch({ epicFails: true }), nowTs: Date.parse('2026-12-14T12:00:00Z') });
  assert.deepStrictEqual(r2.errors.map((x) => x.source), ['epic']);
});
