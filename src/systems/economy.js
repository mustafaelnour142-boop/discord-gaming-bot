'use strict';
const config = require('../config');
const { members, economy } = require('../db/repositories');
const settings = require('../db/repositories/settings');
const { UserError } = require('../utils/errors');
const challenges = require('./challenges');
const { isHexColor } = require('../utils/helpers');
const rates = require('./rates');

const DAY = 864e5;

/** Daily reward with streaks (feature 27). Pure-ish: returns result, throws UserError on cooldown. */
function claimDaily(guildId, userId, nowTs = Date.now()) {
  const row = members.get(guildId, userId);
  if (row.daily_last && nowTs - row.daily_last < DAY) throw new UserError('economy.dailyCooldown', { time: `<t:${Math.floor((row.daily_last + DAY) / 1000)}:R>` });
  const keepStreak = row.daily_last && nowTs - row.daily_last < 2 * DAY;
  const streak = keepStreak ? row.daily_streak + 1 : 1;
  const e = rates.economy(guildId);
  const tiers = rates.vipTiers(guildId);
  const vip = row.vip_tier && tiers[row.vip_tier] && (!row.vip_expires || row.vip_expires > nowTs) ? tiers[row.vip_tier].dailyBonus : 0;
  const amount = e.dailyAmount + Math.min(streak - 1, e.dailyStreakMax) * e.dailyStreakBonus + vip;
  members.update(guildId, userId, { daily_last: nowTs, daily_streak: streak });
  const balance = members.addCoins(guildId, userId, amount);
  challenges.track(guildId, userId, 'daily', 1);
  return { amount, streak, vipBonus: vip, balance };
}

function claimWeekly(guildId, userId, nowTs = Date.now()) {
  const row = members.get(guildId, userId);
  if (row.weekly_last && nowTs - row.weekly_last < 7 * DAY) throw new UserError('economy.weeklyCooldown', { time: `<t:${Math.floor((row.weekly_last + 7 * DAY) / 1000)}:R>` });
  members.update(guildId, userId, { weekly_last: nowTs });
  const amount = rates.economy(guildId).weeklyAmount;
  return { amount, balance: members.addCoins(guildId, userId, amount) };
}

function transfer(guildId, from, to, amount) {
  if (amount <= 0) throw new UserError('economy.invalidAmount');
  if (from === to) throw new UserError('economy.selfPay');
  if (!members.spendCoins(guildId, from, amount)) throw new UserError('economy.notEnough');
  members.addCoins(guildId, to, amount);
}

/** Buy a shop item (feature 28). Types: role | color | xpboost | vip | custom */
async function buy(member, itemId) {
  const g = member.guild.id;
  const item = economy.getItem(g, itemId);
  if (!item) throw new UserError('shop.notFound');
  if (['role', 'color'].includes(item.type) && economy.owns(g, member.id, item.id)) throw new UserError('shop.alreadyOwned');
  // Reserve stock FIRST with a conditional update (atomic): two buyers racing for the last unit
  // cannot both pass, unlike the old check-now-decrement-after-Discord flow. Both DB writes below
  // are synchronous and happen before any await, so no interleaving can split them.
  const reserved = item.stock !== null;
  if (reserved && economy.decStock(item.id).changes !== 1) throw new UserError('shop.outOfStock');
  if (!members.spendCoins(g, member.id, item.price)) {
    if (reserved) economy.incStock(item.id);
    throw new UserError('economy.notEnough');
  }
  try {
    const expires = item.duration_days ? Date.now() + item.duration_days * DAY : null;
    if (item.type === 'role' && item.role_id) await member.roles.add(item.role_id);
    if (item.type === 'color') {
      let role = item.role_id && member.guild.roles.cache.get(item.role_id);
      if (!role && isHexColor(item.color)) {
        role = await member.guild.roles.create({ name: `🎨 ${item.name}`, color: `#${item.color.replace('#', '')}`, reason: 'Shop color role' });
        economy.setItemRole(item.id, role.id);
      }
      // remove other owned color roles so only one color is active
      for (const inv of economy.inventory(g, member.id).filter((i) => i.type === 'color' && i.role_id && i.item_id !== item.id)) await member.roles.remove(inv.role_id).catch(() => {});
      if (role) await member.roles.add(role);
    }
    if (item.type === 'xpboost') members.update(g, member.id, { xp_boost_until: Date.now() + (item.duration_days || 1) * DAY });
    if (item.type === 'vip') await grantVip(member, item.data?.tier || 'silver', item.duration_days || rates.vipTiers(member.guild.id)[item.data?.tier || 'silver'].days, 'purchased', { strictRole: true });
    economy.addInventory(g, member.id, item.id, expires);
    return item;
  } catch (err) {
    members.addCoins(g, member.id, item.price); // refund on failure
    if (reserved) economy.incStock(item.id); // release the reserved unit
    throw err;
  }
}

/** VIP ranks: purchased, earned or granted (feature 37). */
async function grantVip(member, tier, days, source = 'granted', { strictRole = false } = {}) {
  if (!rates.vipTiers(member.guild.id)[tier]) throw new UserError('vip.invalidTier');
  const g = member.guild.id;
  const row = members.get(g, member.id);
  const base = row.vip_tier === tier && row.vip_expires && row.vip_expires > Date.now() ? row.vip_expires : Date.now();
  const s = settings.get(g);
  // Paid grants: add the role BEFORE recording VIP, so a Discord failure leaves no VIP behind
  // (the caller refunds). Free/admin grants keep the forgiving order.
  if (strictRole && s.roles.vip) await member.roles.add(s.roles.vip);
  members.update(g, member.id, { vip_tier: tier, vip_expires: days ? base + days * DAY : null, vip_source: source });
  if (!strictRole && s.roles.vip) await member.roles.add(s.roles.vip).catch(() => {});
}

async function buyVip(member, tier) {
  const def = rates.vipTiers(member.guild.id)[tier];
  if (!def) throw new UserError('vip.invalidTier');
  if (!members.spendCoins(member.guild.id, member.id, def.price)) throw new UserError('economy.notEnough');
  try {
    await grantVip(member, tier, def.days, 'purchased', { strictRole: true });
  } catch (err) {
    members.addCoins(member.guild.id, member.id, def.price); // refund: paid but VIP not granted
    throw err;
  }
  return def;
}

function claimMonthly(guildId, userId, nowTs = Date.now()) {
  const row = members.get(guildId, userId);
  if (row.monthly_last && nowTs - row.monthly_last < 30 * DAY) throw new UserError('economy.monthlyCooldown', { time: `<t:${Math.floor((row.monthly_last + 30 * DAY) / 1000)}:R>` });
  members.update(guildId, userId, { monthly_last: nowTs });
  const amount = rates.economy(guildId).monthlyAmount;
  return { amount, balance: members.addCoins(guildId, userId, amount) };
}

module.exports = { claimDaily, claimWeekly, claimMonthly, transfer, buy, grantVip, buyVip, DAY };
