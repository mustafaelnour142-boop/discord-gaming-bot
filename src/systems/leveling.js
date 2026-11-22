'use strict';
const config = require('../config');
const settings = require('../db/repositories/settings');
const { members, economy } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

/** XP needed to go from `level` to `level+1` (MEE6-style curve). */
const xpForNext = (level) => 5 * level ** 2 + 50 * level + 100;
/** Total XP to reach `level`. */
function totalXpFor(level) { let x = 0; for (let i = 0; i < level; i++) x += xpForNext(i); return x; }
function levelFromXp(xp) { let lvl = 0; let rest = xp; while (rest >= xpForNext(lvl)) { rest -= xpForNext(lvl); lvl++; } return { level: lvl, current: rest, needed: xpForNext(lvl) }; }

function multiplier(row, guildId = row.guild_id) {
  let m = 1;
  const tiers = require('./rates').vipTiers(guildId);
  if (row.vip_tier && tiers[row.vip_tier] && (!row.vip_expires || row.vip_expires > Date.now())) m *= tiers[row.vip_tier].xpMultiplier;
  if (row.xp_boost_until && row.xp_boost_until > Date.now()) m *= 2;
  return m;
}

/** Add XP to a member; handles level-up message, level roles, and earned VIP (features 16, 37). */
async function addXp(member, baseAmount, channel = null) {
  const g = member.guild.id;
  const s = settings.get(g);
  if (!s.leveling.enabled) return null;
  const row = members.get(g, member.id);
  const gained = Math.round(baseAmount * multiplier(row, g));
  const xp = row.xp + gained;
  const { level } = levelFromXp(xp);
  members.update(g, member.id, { xp, level });
  if (level > row.level) await onLevelUp(member, level, channel).catch((e) => logger.debug('[levelup]', e.message));
  return { gained, level, leveledUp: level > row.level };
}

async function onLevelUp(member, level, channel) {
  const g = member.guild.id;
  const s = settings.get(g);
  members.addCoins(g, member.id, level * 50);
  await syncLevelRoles(member, level);
  // VIP earned by level (feature 37)
  const row = members.get(g, member.id);
  const tiers = require('./rates').vipTiers(g);
  for (const [tier, def] of Object.entries(tiers).reverse()) {
    if (level >= def.earnLevel) {
      const order = Object.keys(tiers);
      if (!row.vip_tier || order.indexOf(tier) > order.indexOf(row.vip_tier)) {
        members.update(g, member.id, { vip_tier: tier, vip_expires: null, vip_source: 'earned' });
        if (s.roles.vip) await member.roles.add(s.roles.vip).catch(() => {});
      }
      break;
    }
  }
  if (!s.leveling.announce) return;
  const target = (s.channels.levelUp && member.guild.channels.cache.get(s.channels.levelUp)) || channel;
  if (target?.isTextBased()) await target.send({ embeds: [embeds.success(g, t(g, 'levels.levelUp', { user: `<@${member.id}>`, level, coins: level * 50 }))] }).catch(() => {});
}

async function syncLevelRoles(member, level) {
  const g = member.guild.id;
  const roles = economy.levelRoles(g);
  if (!roles.length) return;
  const stack = settings.get(g).leveling.stackRoles;
  const earned = roles.filter((r) => r.level <= level);
  const highest = earned.at(-1);
  for (const r of roles) {
    const should = stack ? r.level <= level : highest && r.role_id === highest.role_id;
    const has = member.roles.cache.has(r.role_id);
    if (should && !has) await member.roles.add(r.role_id).catch(() => {});
    if (!should && has) await member.roles.remove(r.role_id).catch(() => {});
  }
}

module.exports = { xpForNext, totalXpFor, levelFromXp, addXp, syncLevelRoles, multiplier };
