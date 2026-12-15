'use strict';
/** eFHUB feed (/efhub): sitemap + article-list parsing, item pages, first-run seeding, dedupe, caps, panel, Cloudflare/403 handling, command. Offline (fake fetch). */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const efhub = require('../src/systems/efhub');
const cmd = require('../src/commands/gaming/efhub');
const { loadCommands } = require('../src/handlers/loader');
const { modules } = require('../src/config/modules');

const perms = (...flags) => ({ has: (f) => [].concat(f).every((x) => flags.includes(x)), any: (f) => [].concat(f).some((x) => flags.includes(x)) });
const NOW = Date.parse('2026-12-15T20:00:00Z');

const sitemap = (slugs) => '<?xml version="1.0"?><urlset><url><loc>https://efhub.com/</loc></url><url><loc>https://efhub.com/fr/packs/x</loc></url>' + slugs.map((s) => '<url><loc>https://efhub.com/packs/' + s + '</loc><priority>0.8</priority></url>').join('') + '<url><loc>https://efhub.com/articles/261215_1-a</loc></url></urlset>';
const articlesPage = (slugs) => '<html><body><a href="/articles/cover">x</a>' + slugs.map((s) => '<div><a class="group" href="/articles/' + s + '"><img src="https://cdn.efhub.com/x.png"/></a></div>').join('') + '<a href="/articles?category=news">news</a></body></html>';
const card = (id, name, rating, pos) => '<a class="group" href="/players/' + id + '"><div class="relative"><img src="https://efimg.com/efootballhub22/images/player_cards/' + id + '_l.png" alt="' + name + '" class="h-full"/><div class="p"><span class="text-white" style="font-size:20cqi">' + rating + '</span><span class="text-white" style="x">' + pos + '</span></div></div></a>';
const packPage = (title, n = 3) => '<html><head><title>' + title + ' | eFHUB</title><meta name="description" content="Browse ' + n + ' players in the ' + title + ' pack."/><meta property="og:title" content="' + title + ' | eFHUB"/><meta property="og:description" content="Browse ' + n + ' players in the ' + title + ' pack."/><meta property="og:image" content="https://efhub.com/efhub-logo.png"/></head><body>' + card('111', 'Tyrone Mings', 80, 'CB') + card('222', 'Moises Caicedo', 86, 'DMF') + card('333', 'K. Tzolakis', 78, 'GK') + '</body></html>';
const articlePage = (title, d = '2026-12-16') => '<html><head><title>' + title + ' — eFHUB | eFHUB</title><meta property="og:title" content="' + title + '"/><meta property="og:description" content="Ribéry&#x27;s card is out &amp; rated."/><meta property="og:image" content="https://cdn.efhub.com/cdn-cgi/image/width=1200/https://cdn.efhub.com/a.png"/></head><body><time dateTime="' + d + '" class="x">' + d + '</time></body></html>';

/** Fake fetch backed by a mutable site model. */
function makeSite() {
  const site = { packs: ['english-league-selection-guardians-14-dec-26', 'potw-10-dec-26', 'european-clubs-selection-10-dec-26'], articles: ['261216_3-rundown-of-skills', '261216_1-ribery-s-final-rating', '261215_6-first-gk'], status: null, calls: [], etag: 'v1' };
  site.fetchFn = async (url, opts = {}) => {
    site.calls.push({ url, headers: opts.headers });
    const mk = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => body });
    if (site.status) return mk(site.status, '<html><title>Just a moment...</title></html>');
    if (url.endsWith('/sitemap.xml')) return opts.headers['if-none-match'] === site.etag ? mk(304, '') : mk(200, sitemap(site.packs), { etag: site.etag });
    if (url.endsWith('/articles')) return mk(200, articlesPage(site.articles));
    let m = url.match(/\/packs\/([a-z0-9-]+)$/); if (m) return mk(200, packPage('Pack ' + m[1]));
    m = url.match(/\/articles\/([0-9a-z_-]+)$/); if (m) return mk(200, articlePage('Article ' + m[1]));
    return mk(404, 'nope');
  };
  return site;
}

function world() {
  efhub._reset();
  const guild = M.makeGuild();
  const chan = M.makeChannel(guild, '⚽・efootball'); const lb = M.makeChannel(guild, 'efootball-leaderboard'); const chat = M.makeChannel(guild, 'general');
  const posted = []; const pins = []; const edits = [];
  chan.send = async (p) => { posted.push(p); const msg = M.makeMessage(chan); msg.pin = async () => { pins.push(msg.id); }; return msg; };
  chan.messages.edit = async (id, p) => { edits.push({ id, p }); };
  const client = M.makeClient(new Collection()); client.guilds.cache.set(guild.id, guild);
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  return { guild, chan, lb, chat, posted, pins, edits, client, member, site: makeSite() };
}
const items = (w) => w.posted.filter((p) => p.embeds[0].data.title && !/🌐/.test(p.embeds[0].data.title));
const run = (w, sub, values, member) => {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel: w.chat, commandName: 'efhub', options: M.makeOptions({ sub, values }) });
  return cmd.execute(i).then(() => i, (e) => { i.error = e; return i; });
};

test('parsers: sitemap packs (english only, ordered), article slugs (newest first, no cover), dates, entities', () => {
  assert.deepStrictEqual(efhub.parsePackSlugs(sitemap(['b-14-dec-26', 'a', 'b-14-dec-26'])), ['b-14-dec-26', 'a']);
  assert.deepStrictEqual(efhub.parseArticleSlugs(articlesPage(['261215_6-x', '261216_1-y', '261216_3-z', '261216_2-w'])), ['261216_3-z', '261216_2-w', '261216_1-y', '261215_6-x']);
  assert.strictEqual(efhub.packDateOf('potw-10-dec-26'), Date.UTC(2026, 11, 10));
  assert.strictEqual(efhub.packDateOf('copa-clubista-2026'), null);
  assert.strictEqual(efhub.articleDateOf('261216_1-x'), Date.UTC(2026, 11, 16));
  assert.strictEqual(efhub.decodeHtml('POTW 10 Dec &#x27;26 &amp; &quot;x&quot;'), 'POTW 10 Dec \'26 & "x"');
});

test('parseItem: pack (title suffix stripped, players sorted by rating, thumb) and article (og image, <time> date)', () => {
  const p = efhub.parseItem('pack', 'potw-10-dec-26', packPage('POTW 10 Dec &#x27;26'));
  assert.strictEqual(p.title, "POTW 10 Dec '26");
  assert.strictEqual(p.url, 'https://efhub.com/packs/potw-10-dec-26');
  assert.deepStrictEqual(p.players.map((x) => x.name), ['Moises Caicedo', 'Tyrone Mings', 'K. Tzolakis']);
  assert.strictEqual(p.players[0].rating, 86); assert.strictEqual(p.players[0].pos, 'DMF');
  assert.match(p.thumb, /^https:\/\/efimg\.com\/.*222_l\.png$/);
  assert.strictEqual(p.image, null); assert.strictEqual(p.ts, Date.UTC(2026, 11, 10));
  const a = efhub.parseItem('article', '261216_1-ribery-s-final-rating', articlePage('Ribéry’s Final Rating'));
  assert.strictEqual(a.title, 'Ribéry’s Final Rating'); assert.strictEqual(a.description, "Ribéry's card is out & rated.");
  assert.match(a.image, /^https:\/\/cdn\.efhub\.com\//); assert.strictEqual(a.ts, Date.UTC(2026, 11, 16));
  assert.strictEqual(efhub.parseItem('pack', 'x', '<html></html>'), null);
});

test('itemMessage: pack embed has title, date, players, thumbnail and a LINK button to the eFHUB page', () => {
  const g = 'g1';
  const pack = efhub.parseItem('pack', 'potw-10-dec-26', packPage('POTW'));
  const m = efhub.itemMessage(g, pack);
  const e = m.embeds[0].toJSON(); const b = m.components[0].components[0].toJSON();
  assert.strictEqual(e.url, 'https://efhub.com/packs/potw-10-dec-26'); assert.ok(e.thumbnail.url.startsWith('https://efimg.com/'));
  assert.ok(e.description.includes('Moises Caicedo')); assert.ok(e.fields.some((f) => f.value.startsWith('<t:')));
  assert.strictEqual(b.style, 5); assert.strictEqual(b.url, 'https://efhub.com/packs/potw-10-dec-26');
  const art = efhub.itemMessage(g, efhub.parseItem('article', '261216_1-x', articlePage('T'))).embeds[0].toJSON();
  assert.ok(art.image.url.startsWith('https://cdn.efhub.com/')); assert.deepStrictEqual(m.allowedMentions, { parse: [] });
});

test('panel: two rows of LINK buttons incl. iPhone app (user-supplied App Store link) and Android (the Play link eFHUB itself uses)', () => {
  const rows = efhub.panelComponents('g1').map((r) => r.toJSON().components);
  const all = rows.flat();
  assert.ok(rows.length === 2 && rows.every((r) => r.length <= 5));
  assert.ok(all.every((b) => b.style === 5 && /^https:\/\//.test(b.url)));
  const by = (label) => all.find((b) => b.label === label);
  assert.strictEqual(by('eFHUB App (iPhone)').url, 'https://apps.apple.com/app/id1591724001');
  assert.strictEqual(by('eFHUB App (Android)').url, 'https://play.google.com/store/apps/details?id=com.nova.peshub22');
  assert.ok(all.some((b) => b.url === 'https://efhub.com/players') && all.some((b) => b.url === 'https://efhub.com' ) && all.some((b) => b.url === 'https://x.com/eFHUBx'));
});

test('bootstrap picks the exact eFootball channel (not leaderboard/review) once; poll posts panel (pinned) + newest pack and article only on first run', async () => {
  const w = world();
  const r1 = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW });
  assert.strictEqual(settings.get(w.guild.id).efhub.channelId, w.chan.id);
  assert.strictEqual(r1.posted, 2);
  assert.strictEqual(w.posted.length, 3); assert.strictEqual(w.pins.length, 1);
  const titles = items(w).map((p) => p.embeds[0].data.title);
  assert.ok(titles[0].includes('Pack english-league-selection-guardians-14-dec-26')); assert.ok(titles[1].includes('Article 261216_3-rundown-of-skills'));
  // second poll: nothing new, nothing posted, panel not re-sent; list requests cached
  const calls = w.site.calls.length;
  const r2 = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 31 * 60_000 });
  assert.strictEqual(r2.posted, 0); assert.strictEqual(w.posted.length, 3);
  assert.ok(w.site.calls.length - calls <= 2, 'only the two list requests (sitemap conditional) after the cache expired');
  assert.ok(w.site.calls.every((c) => /TeamFalconsBot-eFHUBFeed/.test(c.headers['user-agent'])));
  assert.strictEqual(repo.efhub.count(w.guild.id, 'pack'), 3); // seeded all three
});

test('new items after seeding: posted once, oldest first, capped by maxPerPoll with overflow marked seen (no flood)', async () => {
  const w = world();
  await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW });
  const before = w.posted.length;
  w.site.packs = ['new-c-16-dec-26', 'new-b-16-dec-26', 'new-a-16-dec-26', ...w.site.packs]; w.site.etag = 'v2';
  w.site.articles = ['261217_1-fresh', ...w.site.articles];
  const r = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 40 * 60_000 });
  assert.strictEqual(r.posted, 3); // 2 packs (cap) + 1 article
  const t = items(w).slice(-3).map((p) => p.embeds[0].data.title);
  assert.ok(t[0].includes('new-b-16-dec-26') && t[1].includes('new-c-16-dec-26')); assert.ok(t[2].includes('261217_1-fresh'));
  assert.strictEqual(w.posted.length, before + 3);
  const r3 = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 80 * 60_000 });
  assert.strictEqual(r3.posted, 0); // new-a was marked seen, not drip-posted
  assert.strictEqual(repo.efhub.has(w.guild.id, 'pack', 'new-a-16-dec-26'), true);
});

test('failed send releases the reservation (retried next poll); disabled guild posts nothing', async () => {
  const w = world();
  await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW });
  w.site.articles = ['261218_1-boom', ...w.site.articles];
  const send = w.chan.send; let fail = true;
  w.chan.send = async (p) => { if (fail) throw new Error('boom'); return send(p); };
  const r1 = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 40 * 60_000 });
  assert.strictEqual(r1.posted, 0); assert.strictEqual(repo.efhub.has(w.guild.id, 'article', '261218_1-boom'), false);
  fail = false;
  const r2 = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 50 * 60_000 });
  assert.strictEqual(r2.posted, 1);
  settings.set(w.guild.id, 'efhub.enabled', false);
  w.site.articles = ['261219_1-off', ...w.site.articles];
  const n = w.posted.length;
  await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 90 * 60_000 });
  assert.strictEqual(w.posted.length, n);
});

test('Cloudflare / 403 / 429: never throws, nothing posted, polling paused 2 h, then resumes', async () => {
  const w = world();
  w.site.status = 403;
  const r = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW });
  assert.strictEqual(r.posted, 0); assert.ok(r.errors.length >= 1); assert.strictEqual(items(w).length, 0);
  assert.ok(efhub._blockedUntil() > NOW);
  const calls = w.site.calls.length;
  await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 30 * 60_000, force: true });
  assert.strictEqual(w.site.calls.length, calls, 'no requests during the pause');
  w.site.status = null;
  const r2 = await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW + 3 * 3600_000 });
  assert.strictEqual(r2.posted, 2);
  // a network error is also swallowed
  efhub._reset();
  const feed = await efhub.loadFeed({ fetchFn: async () => { throw new Error('ENOTFOUND'); }, nowTs: NOW });
  assert.strictEqual(feed.errors.length, 2); assert.deepStrictEqual(feed.packs, []);
});

test('panel is edited in place when its content changed, re-posted when deleted', async () => {
  const w = world();
  await efhub.poll(w.client, { fetchFn: w.site.fetchFn, nowTs: NOW });
  const g = w.guild.id; const id = settings.get(g).efhub.panelMessageId;
  assert.ok(id); assert.strictEqual(await efhub.ensurePanel(w.guild), 'same');
  assert.strictEqual(await efhub.ensurePanel(w.guild, { force: true }), 'edited'); assert.strictEqual(w.edits[0].id, id);
  w.chan.messages.edit = async () => { const e = new Error('Unknown Message'); e.code = 10008; throw e; };
  assert.strictEqual(await efhub.ensurePanel(w.guild, { force: true }), 'posted'); assert.notStrictEqual(settings.get(g).efhub.panelMessageId, id);
});

test('command: staff only; setup sets channel + posts panel; status/check work; registered as a module + loadable', async () => {
  const w = world();
  const user = w.member('50', 'plain', []); const admin = w.member('51', 'boss', ['Administrator']);
  admin.permissions = { has: () => true, any: () => true };
  const denied = await run(w, 'status', {}, user);
  assert.ok(denied.error, 'non-staff refused');
  const s = await run(w, 'setup', { channel: w.lb }, admin);
  assert.ok(!s.error, String(s.error));
  assert.strictEqual(settings.get(w.guild.id).efhub.channelId, w.lb.id);
  const st = await run(w, 'status', {}, admin);
  assert.ok(st.replies.at(-1).embeds[0].data.fields.length >= 4);
  assert.ok(modules.some((m) => m.id === 'efhub' && m.commands.includes('efhub')));
  assert.ok(loadCommands().has('efhub'));
});
