'use strict';
const config = require('../config');
const { PermissionFlagsBits, AttachmentBuilder } = require('discord.js');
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

function multiplier(row, guildId = row.guild_id, member = null) {
  let m = 1;
  const tiers = require('./rates').vipTiers(guildId);
  if (row.vip_tier && tiers[row.vip_tier] && (!row.vip_expires || row.vip_expires > Date.now())) m *= tiers[row.vip_tier].xpMultiplier;
  if (row.xp_boost_until && row.xp_boost_until > Date.now()) m *= 2;
  // Per-role XP multipliers (leveling.roleMultipliers [{roleId, multiplier}]): highest wins, stacks with VIP.
  const roleMults = settings.get(guildId).leveling?.roleMultipliers || [];
  if (member?.roles?.cache && roleMults.length) {
    const best = Math.max(1, ...roleMults.filter((r) => member.roles.cache.has(r.roleId)).map((r) => Number(r.multiplier) || 1));
    m *= best;
  }
  return m;
}

/** Add XP to a member; handles level-up message, level roles, and earned VIP (features 16, 37). */
async function addXp(member, baseAmount, channel = null) {
  const g = member.guild.id;
  const s = settings.get(g);
  if (!s.leveling.enabled) return null;
  const row = members.get(g, member.id);
  const gained = Math.round(baseAmount * multiplier(row, g, member));
  const xp = row.xp + gained;
  const { level } = levelFromXp(xp);
  members.update(g, member.id, { xp, level });
  if (level > row.level) await onLevelUp(member, level, channel, row.level).catch((e) => logger.warn('[levelup]', e.message));
  return { gained, level, leveledUp: level > row.level };
}

/** Normalize a channel name for LEVEL UP discovery (strip decoration/emoji/separators, unify Arabic). */
function normalizeChannelName(name) {
  return String(name || '').toLowerCase()
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^a-z0-9\u0590-\u08ff]+/g, '');
}
const LEVEL_UP_NAMES = new Set(['levelup', 'levelups', 'lvlup', 'level', 'levels', 'لفل', 'لفلاب', 'المستوى', 'المستويات', 'ترقيه', 'الترقيات', 'رفعالمستوى']);

/** A channel the bot can actually post the card in (text-based + SendMessages when permissions are known). */
function canPost(channel, guild) {
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function') return false;
  try {
    const me = guild?.members?.me;
    const perms = me && channel.permissionsFor?.(me);
    if (perms && typeof perms.has === 'function' && !perms.has(PermissionFlagsBits.SendMessages)) return false;
  } catch { /* unknown permissions → try and fall back on failure */ }
  return true;
}

/** Find an existing LEVEL UP channel by name (⭐・level-up, level_up, لفل…), or null. */
function findLevelUpChannel(guild) {
  const all = [...(guild?.channels?.cache?.values?.() || [])];
  return all.find((c) => LEVEL_UP_NAMES.has(normalizeChannelName(c.name)) && canPost(c, guild)) || null;
}

/**
 * Ordered delivery targets for a level-up announcement — never empty, never silent:
 * destination 'dm' → DM, then current channel; 'same' → current channel, then DM;
 * 'auto' (default) → configured channels.levelUp, else a LEVEL UP channel found by name,
 * else the current channel, else DM (voice XP has no channel). Each target: { kind, channel? }.
 */
function levelUpTargets(member, channel, s) {
  const guild = member.guild;
  const configured = s.channels?.levelUp ? guild.channels.cache.get(s.channels.levelUp) : null;
  const discovered = configured && canPost(configured, guild) ? null : findLevelUpChannel(guild);
  const out = [];
  const pushChannel = (c) => { if (canPost(c, guild) && !out.some((x) => x.channel?.id === c.id)) out.push({ kind: 'channel', channel: c }); };
  const pushDm = () => { if (!out.some((x) => x.kind === 'dm')) out.push({ kind: 'dm' }); };
  const dest = s.leveling?.destination || 'auto';
  if (dest === 'dm') { pushDm(); pushChannel(channel); }
  else if (dest === 'same') { pushChannel(channel); pushDm(); }
  else { pushChannel(configured); pushChannel(discovered); pushChannel(channel); pushDm(); }
  return out;
}

/**
 * Announce a level-up: professional LEVEL UP card image (leveling.card, default on) with the
 * member's real Discord avatar, old → new level and XP progress; rich embed fallback when the
 * card is off or rendering/sending the image fails. Tries each target in order and logs every
 * failure, so a missing/unwritable LEVEL UP channel degrades visibly instead of going silent.
 * Returns { delivered: 'channel'|'dm'|null, channelId? }.
 */
async function announceLevelUp(member, { oldLevel, level, channel, rewards }) {
  const g = member.guild.id;
  const s = settings.get(g);
  const row = members.get(g, member.id);
  const { current, needed } = levelFromXp(row.xp);
  const coins = level * 50;
  const text = t(g, 'levels.levelUp', { user: `<@${member.id}>`, level, coins })
    + (rewards?.added?.length ? `\n${t(g, 'levels.rewardEarned', { roles: rewards.added.map((id) => `<@&${id}>`).join(' ') })}` : '');
  let payload = null;
  if (s.leveling.card !== false) {
    try {
      const png = await require('./cards').levelUpCard({
        displayName: member.displayName || member.user.displayName || member.user.username,
        username: member.user.username,
        // Member's real Discord avatar: server-specific avatar first, then account avatar.
        avatarURL: member.displayAvatarURL({ extension: 'png', size: 512, forceStatic: true }),
        serverName: member.guild.name,
        oldLevel, newLevel: level, xpCurrent: current, xpNeeded: needed, totalXp: row.xp, coins,
        accent: member.displayColor || undefined,
      });
      payload = { content: text, files: [new AttachmentBuilder(png, { name: 'nexora-level-up.png' })], allowedMentions: { users: [member.id] } };
    } catch (e) { logger.warn('[levelup] card render failed, embed fallback:', e.message); }
  }
  if (!payload) {
    const e = embeds.success(g, text)
      .setThumbnail(member.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }))
      .addFields(
        { name: '⭐', value: `LVL ${oldLevel} ➜ LVL ${level}`, inline: true },
        { name: '✨ XP', value: `${current} / ${needed}`, inline: true },
      );
    payload = { embeds: [e], allowedMentions: { users: [member.id] } };
  }
  for (const target of levelUpTargets(member, channel, s)) {
    try {
      if (target.kind === 'dm') { await member.send(payload); return { delivered: 'dm' }; }
      await target.channel.send(payload);
      return { delivered: 'channel', channelId: target.channel.id };
    } catch (e) {
      logger.warn(`[levelup] ${g}: could not announce in ${target.kind === 'dm' ? 'DM' : `#${target.channel.name}`}: ${e.message}`);
      // Image rejected (e.g. no Attach Files) → retry this target once with the embed payload.
      if (payload.files) {
        try {
          const e2 = embeds.success(g, text).setThumbnail(member.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }));
          const retry = { embeds: [e2], allowedMentions: { users: [member.id] } };
          if (target.kind === 'dm') { await member.send(retry); return { delivered: 'dm' }; }
          await target.channel.send(retry);
          return { delivered: 'channel', channelId: target.channel.id };
        } catch (e3) { logger.warn(`[levelup] ${g}: embed retry also failed: ${e3.message}`); }
      }
    }
  }
  logger.warn(`[levelup] ${g}: level-up announcement for ${member.id} could not be delivered anywhere`);
  return { delivered: null };
}

async function onLevelUp(member, level, channel, oldLevel = Math.max(0, level - 1)) {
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
  await announceLevelUp(member, { oldLevel, level, channel, rewards });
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

module.exports = { xpForNext, totalXpFor, levelFromXp, addXp, onLevelUp, announceLevelUp, levelUpTargets, findLevelUpChannel, normalizeChannelName, syncLevelRoles, planLevelRoles, roleProblem, multiplier };
