'use strict';
/** Cosmetic lookup + shop history (Fortnite.GG data + fortnite-api), Arabic names, variants, never-in-shop. Offline: fetch stubbed. */
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const cos = require('../src/systems/fncosmetics');

const GG_LIST = 'Sets=["hello","travis scott","banana bunch"];Items=['
  + '{id:251,type:1,set:1,l:200427,source:1,r:4,rarity:11,added:200422,name:"Travis Scott",img:11,p:1500,season:12},'
  + '{id:201,type:1,set:1,l:200427,source:1,r:4,rarity:11,added:200422,name:"Astro Jack",img:14,p:2000,season:12},'
  + '{id:300,type:4,set:1,source:6,r:4,rarity:11,added:200422,name:"Astroworld Cyclone",img:1,season:12},'
  + '{id:589,type:1,set:2,source:3,r:3,rarity:3,added:190101,name:"Peely",img:1,season:8},'
  + '{id:700,type:1,set:2,l:261120,source:1,r:3,rarity:3,added:190101,name:"Peely Bone",img:1,p:1500,season:11}'
  + ']';
const page = (occ, dates, source = 'Shop') => "<table class='fn-detail-table'><tr><th scope='row' class='grey'>Source:</th><td>" + source + "</td></tr>"
  + "<tr><th scope='row' class='grey'>Last seen:</th><td title='x'>Apr 27, 2020 (2423 days ago)</td></tr><tr class='fn-assets-header'><th scope='row' class='grey'>Occurrences:</th><td>" + occ + " <i class='arrow'></i></td></tr>"
  + "<tr class='fn-assets'><td colspan='2'><table><tr><th>Date</th><th>Days ago</th></tr>" + dates.map((d) => '<tr><td>' + d + '</td><td>1</td></tr>').join('') + '</table>';
const TRAVIS_DATES = ['Apr 27, 2020', 'Apr 26, 2020', 'Apr 25, 2020', 'Apr 24, 2020', 'Apr 23, 2020', 'Apr 22, 2020'];

const realFetch = global.fetch;
let calls = [];
function stub({ api = {}, pages = {} } = {}) {
  calls = [];
  global.fetch = async (url) => {
    const u = String(url); calls.push(u);
    const ok = (body, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': type } });
    if (u.startsWith('https://fortnite.gg/data/items/')) return ok(GG_LIST, 'text/javascript');
    const pm = /fortnite\.gg\/cosmetics\?id=(\d+)/.exec(u);
    if (pm) return pages[pm[1]] ? ok(pages[pm[1]], 'text/html') : new Response('nope', { status: 404 });
    if (u.startsWith('https://fortnite-api.com/v2/cosmetics/br/search/all')) {
      const name = decodeURIComponent(/name=([^&]*)/.exec(u)[1]).toLowerCase();
      const data = api[name];
      return data ? ok({ status: 200, data }) : new Response('{}', { status: 404 });
    }
    return realFetch(url);
  };
}
const apiItem = (id, name, type, extra = {}) => ({ id, name, type: { value: type.toLowerCase(), displayValue: type }, rarity: { displayValue: extra.rarity || 'Icon Series' }, set: extra.set ? { value: extra.set } : undefined, introduction: extra.intro ? { text: extra.intro } : undefined, images: { icon: 'https://img/' + id + '.png', featured: 'https://img/' + id + '-f.png' } });
const NOW = Date.UTC(2026, 11, 15);

test('parsers: GG list (JS object literal), YYMMDD, item page', () => {
  const p = cos.parseGgList(GG_LIST);
  assert.strictEqual(p.items.length, 5); assert.strictEqual(p.sets[1], 'travis scott');
  assert.strictEqual(cos.yymmddToMs(200427), Date.UTC(2020, 3, 27));
  assert.strictEqual(cos.yymmddToMs(0), null);
  const pg = cos.parseGgPage(page(6, TRAVIS_DATES));
  assert.strictEqual(pg.occurrences, 6); assert.strictEqual(pg.dates.length, 6); assert.strictEqual(pg.dates[0], Date.UTC(2020, 3, 27)); assert.strictEqual(pg.source, 'Shop');
});

test('arabic / transliterated names map to English', () => {
  assert.strictEqual(cos.arabicToEnglish('ترافس سكوت'), 'travis scott');
  assert.strictEqual(cos.arabicToEnglish('سكن ترافيس'), 'travis');
  assert.strictEqual(cos.arabicToEnglish('متى آخر مرة كان سكن ميداس في المتجر'), 'midas');
});

test('Travis Scott: last seen 2020-04-27 with Discord timestamps, 6 occurrences, days since, price, set, season, image, variants from the same set', async () => {
  cos._reset();
  stub({ api: { 'travis scott': [apiItem('CID_703', 'Travis Scott', 'Outfit', { set: 'Travis Scott', intro: 'Introduced in Chapter 2, Season 2.' })] }, pages: { 251: page(6, TRAVIS_DATES), 201: page(6, TRAVIS_DATES) } });
  const r = await cos.searchCosmetic('Travis Scott', { now: NOW });
  const c = r.matches[0];
  assert.strictEqual(c.name, 'Travis Scott');
  assert.strictEqual(c.shop.lastSeen, '2020-04-27');
  assert.strictEqual(c.shop.lastSeenDiscord, '<t:1587945600:D> (<t:1587945600:R>)');
  assert.strictEqual(c.shop.occurrences, 6);
  assert.strictEqual(c.shop.daysSinceLastSeen, 2423);
  assert.strictEqual(c.shop.price, 1500);
  assert.strictEqual(c.set, 'Travis Scott'); assert.match(c.introduction, /Chapter 2, Season 2/);
  assert.strictEqual(c.image, 'https://img/CID_703-f.png');
  const names = r.matches.map((m) => m.name);
  assert.ok(names.includes('Astro Jack'), 'variant listed'); assert.ok(names.includes('Astroworld Cyclone'));
  const cyc = r.matches.find((m) => m.name === 'Astroworld Cyclone');
  assert.strictEqual(cyc.shop.everInShop, false);
  const text = cos.summarize(r);
  assert.match(text, /LAST SEEN IN SHOP: 2020-04-27 = Discord format <t:1587945600:D>/); assert.match(text, /appeared 6 times/); assert.match(text, /2423 days ago/);
  assert.match(text, /NEVER appeared in the Item Shop \(source: Exclusive/);
  global.fetch = realFetch;
});

test('Arabic query "ترافس سكوت" resolves to Travis Scott', async () => {
  cos._reset();
  stub({ api: { 'travis scott': [apiItem('CID_703', 'Travis Scott', 'Outfit', { set: 'Travis Scott' })] }, pages: { 251: page(6, TRAVIS_DATES) } });
  const r = await cos.searchCosmetic('ترافس سكوت', { now: NOW });
  assert.strictEqual(r.resolvedQuery, 'travis scott');
  assert.strictEqual(r.matches[0].name, 'Travis Scott'); assert.strictEqual(r.matches[0].shop.lastSeen, '2020-04-27');
  global.fetch = realFetch;
});

test('battle-pass item that never appeared in the shop is reported as never in shop; unknown name -> no matches', async () => {
  cos._reset();
  stub({ api: { peely: [apiItem('CID_P', 'Peely', 'Outfit', { set: 'Banana Bunch', rarity: 'Epic', intro: 'Introduced in Chapter 1, Season 8.' })] } });
  const r = await cos.searchCosmetic('Peely', { now: NOW });
  assert.strictEqual(r.matches[0].name, 'Peely'); assert.strictEqual(r.matches[0].shop.lastSeen, null);
  assert.match(cos.summarize(r), /NEVER appeared in the Item Shop \(source: Battle Pass\)/);
  const none = await cos.searchCosmetic('zzzzqqq', { now: NOW });
  assert.strictEqual(none.matches.length, 0); assert.match(cos.summarize(none), /No cosmetic found/);
  global.fetch = realFetch;
});

test('GG list is cached: second search does not download it again', async () => {
  cos._reset();
  stub({ api: { 'travis scott': [apiItem('CID_703', 'Travis Scott', 'Outfit')] } });
  await cos.searchCosmetic('Travis Scott', { now: NOW });
  const n = calls.filter((u) => u.includes('/data/items/')).length;
  await cos.searchCosmetic('Travis Scott', { now: NOW });
  assert.strictEqual(calls.filter((u) => u.includes('/data/items/')).length, n); assert.strictEqual(n, 1);
  global.fetch = realFetch;
});
