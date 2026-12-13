'use strict';
const config = require('../config');
const games = require('../config/games');
const { fetchJson } = require('../utils/helpers');

/**
 * fortnite-api.com client (features 22, 23, 24, 30).
 * News/AES/cosmetics need no key; stats require FORTNITE_API_KEY (free at https://dash.fortnite-api.com).
 */
const fn = () => games.get('fortnite');

async function news(lang = 'ar') {
  const res = await fetchJson(`${fn().news.newsUrl}?language=${lang}`);
  const motds = res?.data?.motds || [];
  return motds.map((m) => ({ id: m.id || m.title, title: m.title || 'Fortnite', body: m.body || '', image: m.image || m.tileImage || null, url: 'https://www.fortnite.com/news' }));
}

/** Current game build — a change means a new update was released. */
async function build() {
  const res = await fetchJson(fn().news.versionUrl);
  return res?.data?.build || null;
}

function parseVersion(buildStr) {
  const m = /Release-(\d+\.\d+)/.exec(buildStr || '');
  return m ? m[1] : buildStr;
}

async function stats(name, { accountType = 'epic', timeWindow = 'lifetime' } = {}) {
  if (!config.fortniteApiKey) { const e = new Error('NO_KEY'); e.code = 'NO_KEY'; throw e; }
  const url = `${fn().stats.url}?name=${encodeURIComponent(name)}&accountType=${accountType}&timeWindow=${timeWindow}`;
  try {
    const res = await fetchJson(url, { headers: { Authorization: config.fortniteApiKey } });
    return res.data;
  } catch (e) {
    if (e.status === 404) e.code = 'NOT_FOUND';
    if (e.status === 403) e.code = 'PRIVATE';
    throw e;
  }
}

async function randomCosmetic() {
  const res = await fetchJson(fn().imagesUrl);
  const items = res?.data?.items?.br || res?.data?.items || [];
  const list = Array.isArray(items) ? items.filter((i) => i?.images?.icon || i?.images?.featured) : [];
  if (!list.length) return null;
  const it = list[Math.floor(Math.random() * list.length)];
  return { name: it.name, description: it.description, rarity: it.rarity?.displayValue, image: it.images.featured || it.images.icon };
}

/** Today's item shop (no key needed): { hash, date, entries: [...] }. */
async function shop() {
  const res = await fetchJson('https://fortnite-api.com/v2/shop');
  return res?.data || null;
}

/** Search cosmetics by (English) name, contains-match. Returns [] when nothing matches. */
async function searchCosmetics(name) {
  try {
    const res = await fetchJson(`https://fortnite-api.com/v2/cosmetics/br/search/all?name=${encodeURIComponent(name)}&matchMethod=contains&language=en`);
    return Array.isArray(res?.data) ? res.data : [];
  } catch (e) { if (e.status === 404) return []; throw e; }
}

/** One cosmetic by id (e.g. "Shoes_QuillJaxBray"), or null. */
async function cosmeticById(id) {
  try { const res = await fetchJson(`https://fortnite-api.com/v2/cosmetics/br/${encodeURIComponent(id)}?language=en`); return res?.data || null; } catch (e) { if (e.status === 404) return null; throw e; }
}

/** Lifetime wins / kills / matches from a stats() payload (all input, overall). */
function totals(data) {
  const o = data?.stats?.all?.overall || {};
  return { wins: Number(o.wins) || 0, kills: Number(o.kills) || 0, matches: Number(o.matches) || 0 };
}

module.exports = { news, build, parseVersion, stats, randomCosmetic, shop, searchCosmetics, cosmeticById, totals };
