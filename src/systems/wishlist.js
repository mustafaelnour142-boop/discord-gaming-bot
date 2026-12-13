'use strict';
/** Cosmetic wishlist (/wishlist add|remove|list): saved per member; fnshop DMs them when an item appears in the item shop. */
const repo = require('../db/repositories');
const embeds = require('../utils/embeds');
const { t } = require('../utils/i18n');
const fortniteApi = require('./fortniteApi');
const fnshop = require('./fnshop');
const games = require('../config/games');
const { UserError } = require('../utils/errors');

const MAX_ITEMS = 25;
const ID_RE = /^[A-Za-z0-9_]{3,80}$/;
const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Turn the option value into one cosmetic { id, name, type }. Accepts a cosmetic id (autocomplete), an exact English name, or a text with a single match.
 * Throws UserError('wishlist.notFound' | 'wishlist.ambiguous') otherwise.
 */
async function resolveItem(input, api = fortniteApi) {
  const q = String(input || '').trim();
  if (!q) throw new UserError('wishlist.notFound', { q: '' });
  const pick = (c) => ({ id: c.id, name: c.name, type: c.type?.displayValue || '' });
  if (ID_RE.test(q) && /[_]/.test(q)) { const c = await api.cosmeticById(q); if (c) return pick(c); }
  const found = await api.searchCosmetics(q);
  const exact = found.filter((c) => norm(c.name) === norm(q));
  const list = exact.length ? exact : found;
  const unique = new Map(list.map((c) => [c.id, c]));
  if (unique.size === 1) return pick([...unique.values()][0]);
  if (exact.length && new Set(exact.map((c) => c.id)).size > 1) throw new UserError('wishlist.ambiguous', { q, names: [...unique.values()].slice(0, 5).map((c) => `${c.name} (${c.type?.displayValue || c.id})`).join('، ') });
  if (!unique.size) throw new UserError('wishlist.notFound', { q });
  throw new UserError('wishlist.ambiguous', { q, names: [...unique.values()].slice(0, 5).map((c) => `${c.name} (${c.type?.displayValue || c.id})`).join('، ') });
}

async function add(g, userId, input, api = fortniteApi) {
  if (repo.fnpack.wishlist.count(g, userId) >= MAX_ITEMS) throw new UserError('wishlist.full', { max: MAX_ITEMS });
  const item = await resolveItem(input, api);
  if (!repo.fnpack.wishlist.add(g, userId, item.id, item.name)) throw new UserError('wishlist.already', { item: item.name });
  return item;
}

/** Remove by cosmetic id (autocomplete value) or by (partial) name among the member's own list. */
function remove(g, userId, input) {
  const rows = repo.fnpack.wishlist.list(g, userId);
  const q = norm(input);
  const row = rows.find((r) => r.item_id === input) || rows.find((r) => norm(r.item_name) === q) || (rows.filter((r) => norm(r.item_name).includes(q)).length === 1 ? rows.find((r) => norm(r.item_name).includes(q)) : null);
  if (!row) throw new UserError('wishlist.notInList', { q: input });
  repo.fnpack.wishlist.remove(g, userId, row.item_id);
  return row;
}

/** Embed of a member's wishlist; `inShop` = Set of cosmetic ids in today's shop. */
function listEmbed(g, rows, inShop = new Set()) {
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'wishlist.listTitle', { n: rows.length, max: MAX_ITEMS }));
  e.setDescription(rows.length ? rows.map((r) => `${inShop.has(r.item_id) ? '🛍️' : '⭐'} ${r.item_name}${inShop.has(r.item_id) ? ` — **${t(g, 'wishlist.inShopNow')}**` : ''}`).join('\n') : t(g, 'wishlist.empty'));
  e.setFooter({ text: t(g, 'wishlist.footer') });
  return e;
}

// today's shop ids, cached 30 min (best effort for /wishlist list)
let cache = { at: 0, ids: new Set() };
async function shopIds(nowTs = Date.now(), loader = fortniteApi.shop) {
  if (nowTs - cache.at < 30 * 60_000) return cache.ids;
  try { const p = fnshop.parseShop(await loader()); cache = { at: nowTs, ids: new Set((p?.entries || []).flatMap((e) => e.itemIds)) }; } catch { cache = { at: nowTs - 25 * 60_000, ids: cache.ids }; }
  return cache.ids;
}
const resetCache = () => { cache = { at: 0, ids: new Set() }; };

module.exports = { MAX_ITEMS, resolveItem, add, remove, listEmbed, shopIds, resetCache };
