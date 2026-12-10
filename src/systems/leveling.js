'use strict';
const config = require('../config');
const { PermissionFlagsBits } = require('discord.js');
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
  const rewards = await syncLevelRoles(member, level);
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
  const text = t(g, 'levels.levelUp', { user: `<@${member.id}>`, level, coins: level * 50 }) + (rewards.added.length ? `\n${t(g, 'levels.rewardEarned', { roles: rewards.added.map((id) => `<@&${id}>`).join(' ') })}` : '');
  if (target?.isTextBased()) await target.send({ embeds: [embeds.success(g, text)], allowedMentions: { users: [member.id] } }).catch(() => {});
}

/**
 * Pure plan for level reward roles. stack=true keeps every earned reward; stack=false keeps only the highest
 * earned reward and removes the previous ones. Returns role ids to add/remove given the member's current roles.
 * @param {{level:number, role_id:string}[]} rewards
 * @param {number} level
 * @param {boolean} stack
 * @param {Set<string>|string[]} has
 */
function planLevelRoles(rewards, level, stack, has) {
  const owned = has instanceof Set ? has : new Set(has);
  const sorted = [...rewards].sort((a, b) => a.level - b.level);
  const earned = sorted.filter((r) => r.level <= level);
  const keep = new Set(stack ? earned.map((r) => r.role_id) : (earned.length ? [earned.at(-1).role_id] : []));
  const add = [...keep].filter((id) => !owned.has(id));
  const remove = [...new Set(sorted.map((r) => r.role_id))].filter((id) => !keep.has(id) && owned.has(id));
  return { add, remove, keep: [...keep] };
}

/**
 * Why the bot cannot manage a role (null if it can): 'missing' (deleted), 'managed' (integration/booster),
 * 'noPerms' (bot lacks Manage Roles), 'hierarchy' (role is at/above the bot's highest role).
 */
function roleProblem(guild, roleId) {
  const role = guild.roles.cache.get(roleId);
  if (!role) return 'missing';
  if (role.managed) return 'managed';
  const me = guild.members.me;
  if (!me) return null; // unknown (e.g. tests) → try and catch
  if (!me.permissions?.has?.(PermissionFlagsBits.ManageRoles)) return 'noPerms';
  if (me.roles?.highest && role.position >= me.roles.highest.position) return 'hierarchy';
  return null;
}

/** Apply level reward roles to a member. Never throws; returns { added, removed, failed:[{roleId, reason}] }. */
async function syncLevelRoles(member, level) {
  const g = member.guild.id;
  const result = { added: [], removed: [], failed: [] };
  const rewards = economy.levelRoles(g);
  if (!rewards.length) return result;
  const stack = settings.get(g).leveling.stackRoles !== false;
  const owned = new Set(member.roles.cache.keys());
  // Plan only with roles the bot can manage, so in "replace" mode a member keeps their current reward when the
  // next one is above the bot's role; unmanageable rewards the member has earned are reported as failed.
  const problems = new Map(rewards.map((r) => [r.role_id, roleProblem(member.guild, r.role_id)]));
  const wanted = planLevelRoles(rewards, level, stack, owned);
  for (const roleId of wanted.add) if (problems.get(roleId)) result.failed.push({ roleId, reason: problems.get(roleId) });
  const plan = planLevelRoles(rewards.filter((r) => !problems.get(r.role_id)), level, stack, owned);
  for (const [list, op, out] of [[plan.add, 'add', result.added], [plan.remove, 'remove', result.removed]]) {
    for (const roleId of list) {
      try { await member.roles[op](roleId, 'Level reward'); out.push(roleId); } catch (e) { result.failed.push({ roleId, reason: e.code === 50013 ? 'noPerms' : 'error' }); }
    }
  }
  if (result.failed.length) logger.warn(`[leveling] ${g}: could not update ${result.failed.length} reward role(s): ${result.failed.map((f) => `${f.roleId}:${f.reason}`).join(', ')}`);
  return result;
}

module.exports = { xpForNext, totalXpFor, levelFromXp, addXp, syncLevelRoles, planLevelRoles, roleProblem, multiplier };
