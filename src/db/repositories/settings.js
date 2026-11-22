'use strict';
const { one, run, all, now, parse } = require('./_base');
const defaults = require('../../config/defaults');

const cache = new Map();
const msgCache = new Map();

// The bot and the web dashboard run as separate processes sharing one SQLite file.
// PRAGMA data_version changes whenever ANOTHER connection commits, so we drop our
// caches then — dashboard edits apply live in the bot without restarts.
let lastDataVersion = null;
function syncCache() {
  try {
    const v = require('../index').get().pragma('data_version', { simple: true });
    if (lastDataVersion !== null && v !== lastDataVersion) { cache.clear(); msgCache.clear(); }
    lastDataVersion = v;
  } catch { /* db not ready */ }
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over || {})) out[k] = isObj(v) && isObj(base?.[k]) ? deepMerge(base[k], v) : v;
  return out;
}

function getRaw(guildId) {
  const row = one('SELECT data FROM guild_settings WHERE guild_id = ?', guildId);
  return parse(row?.data, {});
}

/** Full settings (defaults merged with stored overrides). Cached. */
function get(guildId) {
  if (!guildId) return deepMerge(defaults, {});
  syncCache();
  if (cache.has(guildId)) return cache.get(guildId);
  const s = deepMerge(defaults, getRaw(guildId));
  cache.set(guildId, s);
  return s;
}

/** Set a dotted path, e.g. set(g, 'channels.logs', '123'). */
function set(guildId, dottedPath, value) {
  const raw = getRaw(guildId);
  const keys = dottedPath.split('.');
  let node = raw;
  for (const k of keys.slice(0, -1)) { if (!isObj(node[k])) node[k] = {}; node = node[k]; }
  node[keys.at(-1)] = value;
  save(guildId, raw);
  return get(guildId);
}

function save(guildId, raw) {
  run('INSERT INTO guild_settings (guild_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at', guildId, JSON.stringify(raw), now());
  cache.delete(guildId);
}

function reset(guildId) { run('DELETE FROM guild_settings WHERE guild_id = ?', guildId); cache.delete(guildId); }

// ---- custom messages (feature 44) ----
function getMessages(guildId) {
  if (!guildId) return {};
  syncCache();
  if (msgCache.has(guildId)) return msgCache.get(guildId);
  const map = Object.fromEntries(all('SELECT key, value FROM custom_messages WHERE guild_id = ?', guildId).map((r) => [r.key, r.value]));
  msgCache.set(guildId, map);
  return map;
}
function setMessage(guildId, key, value) {
  run('INSERT INTO custom_messages (guild_id, key, value) VALUES (?, ?, ?) ON CONFLICT(guild_id, key) DO UPDATE SET value = excluded.value', guildId, key, value);
  msgCache.delete(guildId);
}
function resetMessage(guildId, key) {
  if (key) run('DELETE FROM custom_messages WHERE guild_id = ? AND key = ?', guildId, key);
  else run('DELETE FROM custom_messages WHERE guild_id = ?', guildId);
  msgCache.delete(guildId);
}
function clearCache(guildId) { if (guildId) { cache.delete(guildId); msgCache.delete(guildId); } else { cache.clear(); msgCache.clear(); } }

function resetCacheState() { lastDataVersion = null; clearCache(); }

module.exports = { resetCacheState, syncCache, get, getRaw, set, save, reset, getMessages, setMessage, resetMessage, clearCache, deepMerge };
