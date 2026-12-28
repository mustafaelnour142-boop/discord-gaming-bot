'use strict';
/**
 * The AI team providers the bot can use, and the per-guild control panel settings for them
 * (settings.aiProviders, edited from the dashboard "AI Intelligence" page, admin-only):
 *   gemini      = GEMINI_API_KEY     → main assistant (chat, knowledge, media)
 *   gemini2     = GEMINI_API_KEY_2   → admin assistant + moderation confirmation (separate quota)
 *   groq        = GROQ_API_KEY       → fast first insult classifier, any language
 *   ovhcloud    = keyless            → fast summarizer (OVHcloud free anonymous tier)
 *   sambanova   = SAMBANOVA_API_KEY  → analysis/reports (free tier, no card linked)
 *   openrouter  = OPENROUTER_API_KEY → free-model chat/knowledge teammate
 *   mistral     = keyless            → translator (Mistral Small via OVHcloud free tier)
 *   kilo        = keyless            → quiz maker (Kilo Gateway free models)
 * Extra providers only run when their key is set on the host.
 * Each provider: { enabled, model (null = built-in chain), dailyCap (0 = no local cap) }.
 * fallbackOrder decides who is tried first when a task can use several providers and the
 * first one is disabled / keyless / over its local daily cap / out of quota.
 * Keys themselves live only in the host env and are NEVER returned here — only keySet booleans.
 */
const gemini = require('./gemini');
const groq = require('./groq');
const compat = require('./openaiCompat');

const IDS = ['gemini', 'gemini2', 'groq', ...compat.IDS];
const TASKS = {
  gemini: 'main-assistant',
  gemini2: 'admin-assistant',
  groq: 'insult-moderation',
  openrouter: 'chat-knowledge',
  mistral: 'chat-translate',
  ovhcloud: 'fast-chat-classify',
  sambanova: 'fast-chat-classify',
  kilo: 'quiz-general',
};
const KEY_ENV = { gemini: 'GEMINI_API_KEY', gemini2: 'GEMINI_API_KEY_2', groq: 'GROQ_API_KEY',
  ...Object.fromEntries(compat.IDS.map((id) => [id, compat.PROVIDERS[id].keyless && !compat.PROVIDERS[id].env
    ? 'بدون مفتاح — مجاني' : compat.PROVIDERS[id].env])) };
// Renamed Dec 2026 when their free tiers ended: cerebras→ovhcloud, huggingface→kilo.
// Old guild settings keep working through this alias map.
const LEGACY_IDS = { cerebras: 'ovhcloud', huggingface: 'kilo' };
// Existing behaviour first (Groq judges insults, Gemini-2 confirms/administers, main Gemini),
// then the extra teammates fastest-first when a key exists for them.
const DEFAULT_ORDER = ['groq', 'gemini2', 'gemini', 'ovhcloud', 'sambanova', 'openrouter', 'mistral', 'kilo'];
// Moderation historically runs Groq first; that stays the default task order unless the
// admin reorders fallbackOrder (classifySmart follows fallbackOrder as given).

const keySet = (id) => (id === 'gemini' ? gemini.hasKey() : id === 'gemini2' ? gemini.hasKey2() : id === 'groq' ? groq.hasKey() : compat.hasKey(id));

/** Pure: a valid permutation of IDS from any input (unknown/duplicates dropped, missing appended). */
function normalizeOrder(order) {
  const seen = [];
  for (const rawId of Array.isArray(order) ? order : []) { const id = LEGACY_IDS[rawId] || rawId; if (IDS.includes(id) && !seen.includes(id)) seen.push(id); }
  return [...seen, ...DEFAULT_ORDER.filter((id) => !seen.includes(id))];
}

/** Pure: merged provider config from guild settings (defaults: all enabled, no model override, no local cap). */
function cfgOf(settingsObj) {
  const raw = settingsObj?.aiProviders || {};
  const out = { fallbackOrder: normalizeOrder(raw.fallbackOrder) };
  for (const id of IDS) {
    const legacy = Object.keys(LEGACY_IDS).find((old) => LEGACY_IDS[old] === id);
    const p = raw[id] || (legacy ? raw[legacy] : null) || {};
    out[id] = {
      enabled: p.enabled !== false,
      model: p.model ? String(p.model).trim() || null : null,
      dailyCap: Math.max(0, Math.floor(Number(p.dailyCap) || 0)),
    };
  }
  return out;
}

// Per-guild per-day local usage counters (in memory; the provider's own quota is the hard limit,
// this cap is the admin's own brake). Key: guildId:provider:YYYY-MM-DD (Europe/Berlin).
const used = new Map();
const dayKey = (now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
const usedToday = (guildId, id, now = Date.now()) => used.get(guildId + ':' + id + ':' + dayKey(now)) || 0;

/** Why a provider cannot be used right now, or null when it can. Pure given keySet/counters. */
function blockedReason(settingsObj, id, guildId = null, now = Date.now()) {
  const cfg = cfgOf(settingsObj)[id];
  if (!cfg.enabled) return 'disabled';
  if (!keySet(id)) return 'nokey';
  if (guildId && cfg.dailyCap > 0 && usedToday(guildId, id, now) >= cfg.dailyCap) return 'cap';
  return null;
}
const usable = (settingsObj, id, guildId = null) => blockedReason(settingsObj, id, guildId) === null;

/**
 * Reserve one call on a provider for this guild. Returns true when allowed (and counts it),
 * false when disabled/keyless/over the local daily cap — the caller then tries the next
 * provider in fallbackOrder. guildId may be null (global tasks: enabled+key checks only).
 */
function tryUse(settingsObj, id, guildId = null, now = Date.now()) {
  if (!usable(settingsObj, id, guildId)) return false;
  if (guildId) {
    const k = guildId + ':' + id + ':' + dayKey(now);
    used.set(k, (used.get(k) || 0) + 1);
    if (used.size > 5000) { const today = dayKey(now); for (const key of used.keys()) if (!key.endsWith(today)) used.delete(key); }
  }
  return true;
}

/** Providers in fallback order, optionally restricted to a subset (e.g. the two Gemini keys). */
function ordered(settingsObj, only = null) {
  const order = cfgOf(settingsObj).fallbackOrder;
  return only ? order.filter((id) => only.includes(id)) : order;
}

/** Dashboard status cards. NEVER includes key values — only whether each key is set on the host. */
function status(settingsObj, guildId = null) {
  const cfg = cfgOf(settingsObj);
  const team = require('./team');
  const work = team.workToday(guildId);
  return {
    fallbackOrder: cfg.fallbackOrder,
    providers: IDS.map((id) => ({
      id,
      task: TASKS[id],
      keyEnv: KEY_ENV[id],
      keyless: Boolean(compat.PROVIDERS[id]?.keyless),
      keySet: keySet(id),
      enabled: cfg[id].enabled,
      model: cfg[id].model,
      dailyCap: cfg[id].dailyCap,
      usedToday: guildId ? usedToday(guildId, id) : 0,
      blocked: blockedReason(settingsObj, id, guildId),
      name: team.MEMBERS[id]?.name || id,
      role: team.MEMBERS[id]?.desc || '',
      primaryTask: team.MEMBERS[id]?.primary || null,
      primaryLabel: team.TASKS[team.MEMBERS[id]?.primary]?.label || '',
      skills: team.MEMBERS[id]?.skills || [],
      work: work[id],
    })),
  };
}

function _reset() { used.clear(); }

module.exports = { IDS, TASKS, KEY_ENV, DEFAULT_ORDER, keySet, normalizeOrder, cfgOf, blockedReason, usable, tryUse, ordered, usedToday, status, _reset };
