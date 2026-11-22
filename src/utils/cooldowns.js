'use strict';
const config = require('../config');
const settings = require('../db/repositories/settings');

const store = new Map(); // key -> expiresAt

/**
 * Command cooldowns (feature 43). Returns remaining seconds (0 = ok) and records usage.
 */
function check(guildId, userId, command, bypass = false) {
  const name = command.data.name;
  const seconds = settings.get(guildId).cooldowns?.[name] ?? command.cooldown ?? config.defaultCooldown;
  if (!seconds || bypass) return 0;
  const key = `${guildId}:${name}:${userId}`;
  const nowTs = Date.now();
  const exp = store.get(key);
  if (exp && exp > nowTs) return Math.ceil((exp - nowTs) / 1000);
  store.set(key, nowTs + seconds * 1000);
  return 0;
}

/** Generic in-memory rate limiter for buttons / systems. */
function hit(key, seconds) {
  const nowTs = Date.now();
  const exp = store.get(key);
  if (exp && exp > nowTs) return Math.ceil((exp - nowTs) / 1000);
  store.set(key, nowTs + seconds * 1000);
  return 0;
}

setInterval(() => { const n = Date.now(); for (const [k, v] of store) if (v < n) store.delete(k); }, 60_000).unref();

module.exports = { check, hit, _store: store };
