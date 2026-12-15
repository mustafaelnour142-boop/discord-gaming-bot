'use strict';
/**
 * Cosmetic lookup + item-shop history for the AI helper.
 *
 * fortnite-api.com no longer returns shopHistory, so the shop history comes from the public Fortnite.GG cosmetics data
 * (https://fortnite.gg/data/items/all.en.js: last-seen date + price for every item, cached 6 h) and the per-item page
 * (occurrences + every date, cached 6 h). Names, type, rarity, set, introduction and images come from fortnite-api.com,
 * with the Fortnite.GG list as fallback. Everything degrades gracefully: missing pieces are reported as unknown, never guessed.
 */
const { fetchJson } = require('../utils/helpers');
const logger = require('../utils/logger');

const GG_LIST_URL = 'https://fortnite.gg/data/items/all.en.js';
const GG_ITEM_URL = 'https://fortnite.gg/cosmetics?id=';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const LIST_TTL = 6 * 3600_000;
const PAGE_TTL = 6 * 3600_000;
const DAY = 86400_000;

const GG_TYPES = { 1: 'Outfit', 2: 'Back Bling', 3: 'Pickaxe', 4: 'Glider', 5: 'Contrail', 6: 'Emote', 7: 'Wrap', 9: 'Loading Screen', 10: 'Music', 11: 'Toy', 12: 'Spray', 13: 'Banner', 14: 'Bundle', 16: 'Banner Icon' };
const GG_SOURCES = { 0: 'unknown', 1: 'Item Shop', 3: 'Battle Pass', 4: 'Fortnite Crew', 5: 'Quests', 6: 'Exclusive', 7: 'Packs / Shop', 8: 'OG Pass', 9: 'Music Pass', 10: 'LEGO Pass', 11: 'Rocket League', 12: 'Tournaments' };

// Arabic / transliterated words members write -> English cosmetic words (fallback when the model does not translate)
const AR_WORDS = {
  'ترافس': 'travis', 'ترافيس': 'travis', 'سكوت': 'scott', 'استرو': 'astro', 'أسترو': 'astro', 'جاك': 'jack',
  'رينيقيد': 'renegade', 'رينيقد': 'renegade', 'رينيغيد': 'renegade', 'ريدر': 'raider', 'بلاك': 'black', 'نايت': 'knight',
  'ميداس': 'midas', 'غول': 'ghoul', 'تروبر': 'trooper', 'درفت': 'drift', 'بيلي': 'peely', 'فيش': 'fishstick', 'ستيك': 'stick',
  'جونز': 'jones', 'مارشميلو': 'marshmello', 'ايكون': 'icon', 'ايقون': 'icon', 'دارث': 'darth', 'فيدر': 'vader',
  'باتمان': 'batman', 'سبايدرمان': 'spider-man', 'سبيدرمان': 'spider-man', 'ناروتو': 'naruto', 'غوكو': 'goku', 'ليفاي': 'levi', 'ايرين': 'eren',
  'ميسي': 'messi', 'رونالدو': 'ronaldo', 'نيمار': 'neymar', 'بوست': 'post', 'مالون': 'malone', 'ايمينيم': 'eminem', 'إيمينيم': 'eminem', 'دريك': 'drake',
  'ثانوس': 'thanos', 'ثينوس': 'thanos', 'ايرون': 'iron', 'مان': 'man', 'سبايدر': 'spider', 'لوكي': 'loki', 'ثور': 'thor', 'سكال': 'skull',
  'سانتا': 'santa', 'هالك': 'hulk', 'لارا': 'lara', 'كروفت': 'croft', 'سنوب': 'snoop', 'دوغ': 'dogg', 'كارول': 'karol', 'غوست': 'ghost', 'شادو': 'shadow',
  'ماريو': 'mario', 'سونيك': 'sonic', 'كراش': 'crash', 'سوبر': 'super', 'سمبسون': 'simpson', 'هومر': 'homer', 'بارت': 'bart', 'ريك': 'rick', 'مورتي': 'morty',
  'بوكيمون': 'pokemon', 'بيكاتشو': 'pikachu', 'ديدبول': 'deadpool', 'وولفرين': 'wolverine', 'نينجا': 'ninja', 'مارفل': 'marvel', 'افنجرز': 'avengers',
  'كابتن': 'captain', 'امريكا': 'america', 'زورو': 'zoro', 'لوفي': 'luffy', 'ايتاتشي': 'itachi', 'ساسكي': 'sasuke', 'اوفرواتش': 'overwatch', 'سنيك': 'snake', 'ميتال': 'metal',
};

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();

/** Pure: Arabic/transliterated query -> English words (unknown Arabic words are dropped). */
function arabicToEnglish(query) {
  const words = norm(query).split(' ').filter(Boolean);
  const out = [];
  for (const w of words) {
    if (/[\u0600-\u06ff]/.test(w)) {
      const bare = w.replace(/^(ال|و|ب|ل)/, '');
      const mapped = AR_WORDS[w] ?? AR_WORDS[bare];
      if (mapped) out.push(mapped);
    } else out.push(w);
  }
  return out.join(' ').trim();
}

// ---------- Fortnite.GG list ----------
let ggCache = { at: 0, items: null, sets: [], promise: null };

/** Pure: parse the Fortnite.GG items JS (Sets=[...]; Items=[{...}]). */
function parseGgList(text) {
  const si = text.indexOf('Sets=');
  const ii = text.indexOf('Items=');
  if (ii < 0) throw new Error('unexpected Fortnite.GG data format');
  // the file is JavaScript (unquoted keys), not JSON: evaluate it in an isolated VM with no access to anything
  const vm = require('node:vm');
  const sandbox = Object.create(null);
  vm.runInNewContext(text, sandbox, { timeout: 10_000 });
  if (!Array.isArray(sandbox.Items)) throw new Error('unexpected Fortnite.GG data format');
  return { sets: Array.isArray(sandbox.Sets) ? sandbox.Sets : [], items: sandbox.Items };
}

/** curl fallback: Cloudflare in front of Fortnite.GG sometimes challenges Node's fetch (403) while curl passes. Fixed args, no shell. */
function curlText(url, timeout) {
  const { execFile } = require('node:child_process');
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-L', '--compressed', '-m', String(Math.ceil(timeout / 1000)), '-A', UA, '-w', '\n%{http_code}', url], { maxBuffer: 30 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) return reject(err);
      const i = stdout.lastIndexOf('\n');
      const status = Number(stdout.slice(i + 1));
      if (status !== 200) { const e = new Error('HTTP ' + status + ' (curl)'); e.status = status; return reject(e); }
      resolve(stdout.slice(0, i));
    });
  });
}

async function fetchText(url, timeout = 25_000) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
    if (res.ok) return await res.text();
    if (res.status !== 403 && res.status !== 503) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
  } catch (e) { if (e.status && e.status !== 403 && e.status !== 503) throw e; if (e.name === 'TimeoutError') throw e; }
  return curlText(url, timeout);
}

async function ggList() {
  if (ggCache.items && Date.now() - ggCache.at < LIST_TTL) return ggCache;
  if (ggCache.promise) return ggCache.promise;
  ggCache.promise = (async () => {
    try {
      const parsed = parseGgList(await fetchText(GG_LIST_URL));
      ggCache = { at: Date.now(), items: parsed.items, sets: parsed.sets, promise: null };
    } catch (e) {
      logger.warn('[cosmetics] Fortnite.GG list failed: ' + e.message);
      ggCache.promise = null;
    }
    return ggCache;
  })();
  return ggCache.promise;
}

/** Pure: YYMMDD number (200427) -> ms at 00:00 UTC, or null. */
function yymmddToMs(n) {
  const s = String(n || '').padStart(6, '0');
  if (!/^\d{6}$/.test(s) || !n) return null;
  const y = 2000 + Number(s.slice(0, 2)); const m = Number(s.slice(2, 4)); const d = Number(s.slice(4, 6));
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, m - 1, d);
}

// ---------- Fortnite.GG item page ----------
const pageCache = new Map();
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function parseEnDate(s) {
  const m = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s+(\d{4})/.exec(s || '');
  if (!m || MONTHS[m[1].toLowerCase()] === undefined) return null;
  return Date.UTC(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]));
}

/** Pure: extract source, occurrences and shop dates from a Fortnite.GG cosmetic page. */
function parseGgPage(html) {
  const out = { source: null, occurrences: null, dates: [], lastSeen: null, releaseDate: null };
  const src = /Sources?:<\/th><td>(.*?)<\/td>/s.exec(html);
  if (src) out.source = src[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/\s,/g, ',').trim();
  const occ = /Occurrences:<\/th><td>\s*([\d,]+)/.exec(html);
  if (occ) out.occurrences = Number(occ[1].replace(/,/g, ''));
  const last = /Last seen:<\/th><td[^>]*>([^<]+)</.exec(html);
  if (last) out.lastSeen = parseEnDate(last[1]);
  const rel = /Release date:<\/th><td>([^<]+)</.exec(html);
  if (rel) out.releaseDate = parseEnDate(rel[1]);
  const table = /<tr class='fn-assets'>.*?<\/table>/s.exec(html);
  if (table) for (const m of table[0].matchAll(/<tr><td>([A-Za-z]{3}[^<]*\d{4})<\/td>/g)) { const t = parseEnDate(m[1]); if (t) out.dates.push(t); }
  out.dates.sort((a, b) => b - a);
  return out;
}

async function ggPage(id) {
  const hit = pageCache.get(id);
  if (hit && Date.now() - hit.at < PAGE_TTL) return hit.data;
  try {
    const data = parseGgPage(await fetchText(GG_ITEM_URL + encodeURIComponent(id), 15_000));
    pageCache.set(id, { at: Date.now(), data });
    if (pageCache.size > 500) pageCache.delete(pageCache.keys().next().value);
    return data;
  } catch (e) { logger.warn('[cosmetics] Fortnite.GG page ' + id + ' failed: ' + e.message); return null; }
}

// ---------- search ----------
function scoreName(query, name) {
  const q = norm(query); const n = norm(name);
  if (!q || !n) return 0;
  if (q === n) return 100;
  const qw = q.split(' '); const nw = new Set(n.split(' '));
  const hit = qw.filter((w) => nw.has(w)).length;
  let s = (hit / qw.length) * 60;
  if (n.startsWith(q)) s += 25; else if (n.includes(q)) s += 15;
  if (hit === qw.length) s += 10;
  return s - Math.min(10, Math.abs(n.length - q.length) / 4);
}

async function apiSearch(name) {
  try {
    const res = await fetchJson('https://fortnite-api.com/v2/cosmetics/br/search/all?name=' + encodeURIComponent(name) + '&matchMethod=contains&language=en', { timeout: 12_000 });
    return Array.isArray(res?.data) ? res.data : [];
  } catch (e) { if (e.status !== 404) logger.warn('[cosmetics] fortnite-api search failed: ' + e.message); return []; }
}

const fmtDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const discordDate = (ms) => '<t:' + Math.floor(ms / 1000) + ':D> (<t:' + Math.floor(ms / 1000) + ':R>)';

/**
 * Search cosmetics by (English or Arabic) name and attach shop history.
 * Returns { query, resolvedQuery, matches: [...] } - matches sorted best first, max limit.
 */
async function searchCosmetic(name, { limit = 5, now = Date.now() } = {}) {
  const original = String(name || '').trim().slice(0, 60);
  let query = original;
  if (/[\u0600-\u06ff]/.test(original)) query = arabicToEnglish(original) || original;
  if (!query) return { query: original, resolvedQuery: query, matches: [] };

  const gg = await ggList();
  const apiResults = await apiSearch(query);
  const candidates = new Map();
  for (const c of apiResults) {
    const type = c.type?.displayValue || c.type?.value || '';
    candidates.set(norm(c.name) + '|' + norm(type), {
      name: c.name, type, rarity: c.rarity?.displayValue || null, set: c.set?.value || null, introduction: c.introduction?.text || null,
      image: c.images?.featured || c.images?.icon || null, apiId: c.id, score: scoreName(query, c.name),
    });
  }
  const ggByName = new Map();
  if (gg.items) {
    for (const it of gg.items) {
      const k = norm(it.name);
      if (!ggByName.has(k)) ggByName.set(k, []);
      ggByName.get(k).push(it);
    }
    const scored = gg.items.map((it) => ({ it, s: scoreName(query, it.name) })).filter((x) => x.s >= 45).sort((a, b) => b.s - a.s).slice(0, 12);
    for (const { it, s } of scored) {
      const exists = [...candidates.values()].some((c) => norm(c.name) === norm(it.name));
      if (!exists) candidates.set(norm(it.name) + '|gg' + it.id, { name: it.name, type: GG_TYPES[it.type] || null, rarity: null, set: it.set !== undefined ? gg.sets[it.set] || null : null, introduction: null, image: null, apiId: null, score: s });
    }
  }

  // variants / same-set items (e.g. "Astro Jack" belongs to the Travis Scott set): add them after the direct matches
  if (gg.items) {
    const direct = [...candidates.values()].sort((a, b) => b.score - a.score);
    const best = direct[0];
    const bestGg = best && (ggByName.get(norm(best.name)) || [])[0];
    if (bestGg && bestGg.set !== undefined) {
      for (const it of gg.items) {
        if (it.set !== bestGg.set || norm(it.name) === norm(best.name)) continue;
        if ([...candidates.values()].some((c) => norm(c.name) === norm(it.name))) continue;
        candidates.set(norm(it.name) + '|set' + it.id, { name: it.name, type: GG_TYPES[it.type] || null, rarity: null, set: gg.sets[it.set] || null, introduction: null, image: null, apiId: null, score: Math.min(best.score, 80) - 20, sameSet: true });
      }
    }
  }
  const list = [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  for (const c of list) {
    const ggMatches = ggByName.get(norm(c.name)) || [];
    const g = ggMatches.find((x) => c.type && norm(GG_TYPES[x.type] || '') === norm(c.type)) || ggMatches[0] || null;
    c.shop = { historyAvailable: Boolean(gg.items), source: null, price: null, lastSeen: null, lastSeenDiscord: null, occurrences: null, daysSinceLastSeen: null, recentDates: [], firstSeen: null, inShopToday: false, everInShop: null };
    if (g) {
      c.ggId = g.id;
      c.shop.source = GG_SOURCES[g.source] || null;
      if (g.p) c.shop.price = g.p;
      if (!c.image) c.image = 'https://fortnite.gg/img/items/' + g.id + '/icon.jpg';
      const page = await ggPage(g.id);
      if (page) {
        if (page.source) c.shop.source = page.source;
        if (page.occurrences !== null) c.shop.occurrences = page.occurrences;
        c.shop.recentDates = page.dates.slice(0, 8).map(fmtDate);
        if (page.dates.length) c.shop.firstSeen = fmtDate(page.dates[page.dates.length - 1]);
      }
      const lastMs = (page && page.lastSeen) || yymmddToMs(g.l) || (page && page.dates[0]) || null;
      if (lastMs) {
        c.shop.lastSeen = fmtDate(lastMs);
        c.shop.lastSeenDiscord = discordDate(lastMs);
        c.shop.daysSinceLastSeen = Math.max(0, Math.floor((now - lastMs) / DAY));
        c.shop.inShopToday = c.shop.daysSinceLastSeen <= 0;
      }
      if (c.shop.occurrences === null && c.shop.recentDates.length) c.shop.occurrences = c.shop.recentDates.length;
      c.shop.everInShop = Boolean(lastMs) || g.source === 1 || /shop/i.test(c.shop.source || '');
    }
  }
  return { query: original, resolvedQuery: query, matches: list };
}

/** Pure: compact English summary for the model (it answers the member in Arabic). */
function summarize(result) {
  if (!result.matches.length) return 'No cosmetic found for "' + result.query + '"' + (result.resolvedQuery !== result.query ? ' (searched as "' + result.resolvedQuery + '")' : '') + '. Ask the member for the English name or another spelling.';
  const lines = result.matches.map((c, i) => {
    const s = c.shop || {};
    const bits = [(i + 1) + '. ' + c.name + (c.type ? ' [' + c.type + ']' : '')];
    if (c.rarity) bits.push('rarity: ' + c.rarity);
    if (s.price) bits.push('price: ' + s.price + ' V-Bucks');
    if (c.set) bits.push('set: ' + c.set);
    if (c.introduction) bits.push(c.introduction.replace(/\.$/, ''));
    if (!s.historyAvailable) bits.push('shop history: data source unavailable right now');
    else if (s.lastSeen) {
      bits.push('LAST SEEN IN SHOP: ' + s.lastSeen + ' = Discord format ' + s.lastSeenDiscord + ', ' + s.daysSinceLastSeen + ' days ago' + (s.inShopToday ? ' (in the shop today)' : ''));
      if (s.occurrences !== null) bits.push('appeared ' + s.occurrences + ' times');
      if (s.recentDates.length) bits.push('recent dates: ' + s.recentDates.join(', '));
    } else bits.push('NEVER appeared in the Item Shop' + (s.source ? ' (source: ' + s.source + ')' : ''));
    if (s.source && s.lastSeen) bits.push('source: ' + s.source);
    return bits.join(' | ');
  });
  return 'Cosmetic search for "' + result.query + '"' + (result.resolvedQuery !== result.query ? ' (searched as "' + result.resolvedQuery + '")' : '') + ':\n' + lines.join('\n');
}

module.exports = { searchCosmetic, summarize, arabicToEnglish, parseGgList, parseGgPage, yymmddToMs, scoreName, discordDate, _reset() { ggCache = { at: 0, items: null, sets: [], promise: null }; pageCache.clear(); } };
