'use strict';
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');

const locales = {};
const dir = path.join(__dirname, '..', 'locales');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) locales[path.basename(f, '.json')] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

function resolve(obj, key) { return key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj); }
function format(str, vars = {}) { return String(str).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m)); }

function langOf(guildId) {
  if (!guildId) return config.defaultLanguage;
  try { return require('../db/repositories/settings').get(guildId).language || config.defaultLanguage; } catch { return config.defaultLanguage; }
}

/**
 * Translate a key. Order: guild custom message (feature 44) → guild language → Arabic → key.
 * @param {string|null} guildId
 * @param {string} key dotted key, e.g. 'mod.kick.success'
 * @param {object} vars placeholder values
 */
function t(guildId, key, vars = {}) {
  let custom;
  if (guildId) { try { custom = require('../db/repositories/settings').getMessages(guildId)[key]; } catch { /* db not ready */ } }
  const lang = langOf(guildId);
  const value = custom ?? resolve(locales[lang], key) ?? resolve(locales.ar, key) ?? key;
  return format(value, vars);
}

/** Returns the raw value (arrays/objects) for a key. */
function raw(guildId, key) { const lang = langOf(guildId); return resolve(locales[lang], key) ?? resolve(locales.ar, key); }

function has(key) { return resolve(locales.ar, key) !== undefined; }

/** All flat leaf keys of the Arabic locale (for /messages autocomplete + validation). */
function keys(obj = locales.ar, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...keys(v, full));
    else if (typeof v === 'string') out.push(full);
  }
  return out;
}

const bound = (guildId) => (key, vars) => t(guildId, key, vars);

module.exports = { t, raw, has, keys, format, bound, locales, langOf };
