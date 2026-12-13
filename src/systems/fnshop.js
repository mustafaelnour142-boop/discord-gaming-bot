'use strict';
/**
 * Fortnite item shop: posted right after the daily reset (00:00 UTC) in the Fortnite channel as a generated grid image + section lists.
 * Wishlist: members save cosmetics (/wishlist) and get a DM when one appears in the shop. Source: fortnite-api.com (/v2/shop, no key).
 */
const { AttachmentBuilder } = require('discord.js');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const fortniteApi = require('./fortniteApi');
const games = require('../config/games');

const GRID_MAX = 40; const COLS = 8; const TILE_W = 240; const TILE_H = 290; const PAD = 10; const HEAD = 90;
const RARITY = { common: '#8a8a8a', uncommon: '#5fa626', rare: '#2f8fd9', epic: '#a64ad8', legendary: '#e0832a', mythic: '#e7c43c', icon: '#2bc7c0', marvel: '#c9283e', dc: '#2c4a8a', dark: '#c42be0', gaminglegends: '#6a4cc4', shadow: '#555', slurp: '#27b6d8', starwars: '#1e3b73', lava: '#d9532b', frozen: '#7fd6f0' };
const dayKey = (iso) => String(iso || '').slice(0, 10);

/** Pure: normalise /v2/shop → { date, hash, entries } with cosmetic (BR) entries only, newest first then by price. */
function parseShop(data) {
  if (!data || !Array.isArray(data.entries)) return null;
  const date = dayKey(data.date);
  const dayStart = Date.parse(`${date}T00:00:00Z`);
  const entries = [];
  for (const e of data.entries) {
    const items = Array.isArray(e.brItems) ? e.brItems : [];
    if (!items.length) continue;
    const first = items[0];
    const name = e.bundle?.name || first.name;
    if (!name) continue;
    entries.push({
      key: e.offerId || `${name}:${e.inDate}`, name, section: e.layout?.name || '—', price: Number(e.finalPrice) || 0, regular: Number(e.regularPrice) || 0,
      rarity: first.rarity?.value || 'common', type: first.type?.displayValue || '', bundle: Boolean(e.bundle), count: items.length,
      image: e.bundle?.image || first.images?.icon || first.images?.smallIcon || e.newDisplayAsset?.renderImages?.[0]?.image || null,
      itemIds: [...new Set(items.map((i) => i.id).filter(Boolean))], inDate: e.inDate || null, outDate: e.outDate || null,
      isNew: Boolean(e.inDate) && Date.parse(e.inDate) >= dayStart,
    });
  }
  entries.sort((a, b) => (b.isNew - a.isNew) || (b.price - a.price) || a.name.localeCompare(b.name));
  return { date, hash: data.hash || null, entries };
}

/** Pure: group entries by section → [{ section, entries }] in order of first appearance of the priciest items. */
function sections(entries) {
  const map = new Map();
  for (const e of entries) { if (!map.has(e.section)) map.set(e.section, []); map.get(e.section).push(e); }
  return [...map].map(([section, list]) => ({ section, entries: list })).sort((a, b) => Math.max(...b.entries.map((x) => x.price)) - Math.max(...a.entries.map((x) => x.price)));
}

/** Pure: text lines of the sections, chunked into pieces that fit an embed description (≤ `limit` chars). */
function sectionChunks(entries, limit = 1800) {
  const chunks = []; let cur = '';
  for (const s of sections(entries)) {
    const line = `**${s.section}** — ${s.entries.map((e) => `${e.name} (${e.price})`).join('، ')}\n`;
    const pieces = line.length > limit ? line.match(new RegExp(`[\\s\\S]{1,${limit}}`, 'g')) : [line];
    for (const p of pieces) { if (cur.length + p.length > limit) { chunks.push(cur); cur = ''; } cur += p; }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

// ---------- Grid image ----------
async function fetchImage(url, { fetchFn = fetch, timeoutMs = 8000 } = {}) {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch { return null; }
}

/** Render the grid PNG of the first GRID_MAX entries (new first). Returns a Buffer. Images that fail to load become blank tiles. */
async function renderGrid(shopData, { fetchFn = fetch } = {}) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const list = shopData.entries.slice(0, GRID_MAX);
  const rows = Math.max(1, Math.ceil(list.length / COLS));
  const canvas = createCanvas(COLS * (TILE_W + PAD) + PAD, HEAD + rows * (TILE_H + PAD) + PAD);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#12112b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 44px sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(`FORTNITE ITEM SHOP — ${shopData.date}`, PAD + 10, 58);
  const images = await Promise.all(list.map((e) => (e.image ? fetchImage(e.image, { fetchFn }) : null)));
  for (let i = 0; i < list.length; i++) {
    const e = list[i]; const x = PAD + (i % COLS) * (TILE_W + PAD); const y = HEAD + Math.floor(i / COLS) * (TILE_H + PAD);
    ctx.fillStyle = RARITY[e.rarity] || '#444'; ctx.fillRect(x, y, TILE_W, TILE_H);
    ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(x + 4, y + 4, TILE_W - 8, TILE_H - 8);
    if (images[i]) { try { const img = await loadImage(images[i]); ctx.drawImage(img, x + 6, y + 6, TILE_W - 12, TILE_W - 12); } catch { /* blank tile */ } }
    ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fillRect(x, y + TILE_W - 6, TILE_W, TILE_H - TILE_W + 6);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = 'bold 20px sans-serif';
    const name = e.name.length > 22 ? e.name.slice(0, 21) + '…' : e.name;
    ctx.fillText(name, x + TILE_W / 2, y + TILE_W + 20);
    ctx.fillStyle = '#ffd24a'; ctx.font = 'bold 22px sans-serif'; ctx.fillText(`${e.price} V-Bucks${e.isNew ? '  NEW' : ''}`, x + TILE_W / 2, y + TILE_W + 46);
  }
  return canvas.toBuffer('image/png');
}

// ---------- Message ----------
/** Build the shop message: header embed (grid image) + section list embeds (max 3). */
function shopPayload(g, shopData, { image = null, pingRoleId = null } = {}) {
  const color = games.get('fortnite').color;
  const head = embeds.base(g).setColor(color).setTitle(t(g, 'fnshop.title', { date: shopData.date }))
    .setDescription(t(g, 'fnshop.desc', { n: shopData.entries.length, fresh: shopData.entries.filter((e) => e.isNew).length, reset: `<t:${Math.floor(Date.parse(`${shopData.date}T00:00:00Z`) / 1000) + 86400}:R>` }));
  const files = [];
  if (image) { files.push(new AttachmentBuilder(image, { name: 'shop.png' })); head.setImage('attachment://shop.png'); }
  const chunks = sectionChunks(shopData.entries);
  const list = chunks.slice(0, 3).map((c, i) => embeds.base(g).setColor(color).setTitle(i === 0 ? t(g, 'fnshop.listTitle') : null).setDescription(c).setTimestamp(null));
  if (chunks.length > 3) list[2].setFooter({ text: t(g, 'fnshop.more') });
  const payload = { embeds: [head, ...list], files, allowedMentions: pingRoleId ? { roles: [pingRoleId] } : { parse: [] } };
  if (pingRoleId) payload.content = `<@&${pingRoleId}>`;
  return payload;
}

const channelOf = async (guild, id) => id && (guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null));

/** Post the shop in a guild once per shop date (force = re-post anyway, e.g. /fnshop now). Returns the message or null. Never throws. */
async function postShop(guild, shopData, { force = false, fetchFn = fetch, renderer = renderGrid } = {}) {
  const g = guild.id; const s = settings.get(g).fnpack;
  try {
    const channel = await channelOf(guild, s.channelId);
    if (!channel?.isTextBased?.()) return null;
    if (!force && !repo.fnpack.shop.claim(g, shopData.date, shopData.hash)) return null;
    if (force) repo.fnpack.shop.claim(g, shopData.date, shopData.hash);
    let image = null;
    try { image = await renderer(shopData, { fetchFn }); } catch (e) { logger.warn(`[fnshop] grid failed: ${e.message}`); }
    const msg = await channel.send(shopPayload(g, shopData, { image, pingRoleId: s.shop.pingRoleId }));
    if (msg?.id) repo.fnpack.shop.setMessage(g, shopData.date, msg.id);
    return msg;
  } catch (e) { if (!force) repo.fnpack.shop.release(g, shopData.date); logger.warn(`[fnshop] ${g}: post failed (${e.message})`); return null; }
}

// ---------- Wishlist DMs ----------
function wishEmbed(g, item, entry) {
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'fnshop.wishTitle', { item: item.item_name }))
    .setDescription(t(g, 'fnshop.wishDesc', { item: item.item_name, price: entry.price, ends: entry.outDate ? `<t:${Math.floor(Date.parse(entry.outDate) / 1000)}:R>` : '—' }));
  if (entry.image) e.setThumbnail(entry.image);
  return e;
}

/** DM members whose wishlist items are in the shop (once per shop appearance). Returns the number of DMs sent. Never throws. */
async function notifyWishlist(client, guild, shopData) {
  const g = guild.id; let sent = 0;
  const byItem = new Map();
  for (const e of shopData.entries) for (const id of e.itemIds) if (!byItem.has(id)) byItem.set(id, e);
  for (const row of repo.fnpack.wishlist.guildRows(g)) {
    const entry = byItem.get(row.item_id);
    if (!entry) continue;
    const key = `${entry.inDate || shopData.date}`;
    if (row.notified === key) continue;
    repo.fnpack.wishlist.markNotified(g, row.user_id, row.item_id, key); // mark first: never DM twice, even if the DM fails
    try {
      const user = client.users?.cache?.get(row.user_id) || await client.users.fetch(row.user_id);
      await user.send({ embeds: [wishEmbed(g, row, entry)] });
      sent++;
    } catch (e) { logger.warn(`[fnshop] wishlist DM to ${row.user_id} failed (${e.code || e.message})`); }
  }
  return sent;
}

// ---------- Scheduler ----------
const state = { date: null, fetchedAt: 0 };
/**
 * Fetch the shop and post/notify. Until today's (UTC) shop has been processed it runs on every call (every 10 min, so the post lands
 * minutes after the 00:00 UTC reset); afterwards only about once an hour (mid-day shop changes → wishlist DMs).
 */
async function poll(client, { nowTs = Date.now(), fetchFn = fetch, loader = fortniteApi.shop, renderer = renderGrid } = {}) {
  const today = new Date(nowTs).toISOString().slice(0, 10);
  if (state.date === today && nowTs - state.fetchedAt < 55 * 60_000) return { skipped: true };
  const guilds = [...client.guilds.cache.values()].filter((gd) => { const s = settings.get(gd.id).fnpack; return (s.shop.enabled && s.channelId) || repo.fnpack.wishlist.guildRows(gd.id).length; });
  if (!guilds.length) return { skipped: true };
  const shopData = parseShop(await loader());
  if (!shopData || !shopData.entries.length) return { skipped: true };
  state.fetchedAt = nowTs;
  const result = { date: shopData.date, posted: 0, dms: 0 };
  if (shopData.date < today) return { ...result, stale: true }; // the API has not rolled over yet → retry in 10 min (state.date stays old)
  state.date = today;
  for (const guild of guilds) {
    if (settings.get(guild.id).fnpack.shop.enabled && await postShop(guild, shopData, { fetchFn, renderer })) result.posted++;
    result.dms += await notifyWishlist(client, guild, shopData);
  }
  return result;
}
const resetState = () => { state.date = null; state.fetchedAt = 0; };

module.exports = { parseShop, sections, sectionChunks, renderGrid, shopPayload, postShop, wishEmbed, notifyWishlist, poll, resetState, GRID_MAX };
