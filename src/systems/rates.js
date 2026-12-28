'use strict';
/**
 * Effective XP / economy / VIP numbers for a guild: global defaults from config,
 * overridden per guild from settings (editable in the web dashboard).
 */
const config = require('../config');
const settings = require('../db/repositories/settings');

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function xp(guildId) {
  const r = settings.get(guildId).rates || {};
  const min = num(r.xpMin, config.xp.min); const max = Math.max(min, num(r.xpMax, config.xp.max));
  return { min, max, cooldownSeconds: num(r.xpCooldown, config.xp.cooldownSeconds), voicePerMinute: num(r.voicePerMinute, config.xp.voicePerMinute) };
}

function economy(guildId) {
  const r = settings.get(guildId).rates || {};
  const e = config.economy;
  return {
    currency: e.currency,
    dailyAmount: num(r.daily, e.dailyAmount),
    dailyStreakBonus: num(r.streakBonus, e.dailyStreakBonus),
    dailyStreakMax: num(r.streakMax, e.dailyStreakMax),
    weeklyAmount: num(r.weekly, e.weeklyAmount),
    monthlyAmount: num(r.monthly, e.monthlyAmount),
    messageCoins: num(r.messageCoins, e.messageCoins),
  };
}

const VIP_FIELDS = ['price', 'days', 'earnLevel', 'xpMultiplier', 'dailyBonus'];
/** VIP tiers (same keys as config.vipTiers) with per-guild numeric overrides. */
function vipTiers(guildId) {
  const over = (guildId && settings.get(guildId).vipTiers) || {};
  const out = {};
  for (const [k, def] of Object.entries(config.vipTiers)) {
    out[k] = { ...def };
    for (const f of VIP_FIELDS) if (typeof over[k]?.[f] === 'number') out[k][f] = over[k][f];
  }
  return out;
}

module.exports = { xp, economy, vipTiers, VIP_FIELDS };
