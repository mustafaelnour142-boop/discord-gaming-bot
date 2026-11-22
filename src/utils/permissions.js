'use strict';
const { PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const settings = require('../db/repositories/settings');

const LEVELS = { everyone: 0, mod: 1, admin: 2, owner: 3 };

/** Permission level of a guild member (feature 7). */
function levelOf(member) {
  if (!member) return 0;
  if (config.ownerIds.includes(member.id) || member.guild?.ownerId === member.id) return LEVELS.owner;
  const s = settings.get(member.guild.id);
  const has = (ids) => ids?.some((id) => member.roles.cache.has(id));
  if (member.permissions.has(PermissionFlagsBits.Administrator) || has(s.roles.admin)) return LEVELS.admin;
  if (has(s.roles.mod) || member.permissions.any([PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageMessages])) return LEVELS.mod;
  return LEVELS.everyone;
}

function requiredLevel(guildId, command) {
  const override = settings.get(guildId).permissions?.[command.data.name];
  return LEVELS[override ?? command.permission ?? 'everyone'] ?? 0;
}

function hasLevel(member, level) { return levelOf(member) >= (typeof level === 'string' ? LEVELS[level] : level); }

/**
 * Role-hierarchy check for moderation actions.
 * Returns null when allowed, otherwise a locale key explaining why not.
 */
function canModerate(actor, target, botMember) {
  if (!target) return 'errors.memberNotFound';
  if (target.id === actor.id) return 'errors.cannotTargetSelf';
  if (target.id === target.guild.ownerId) return 'errors.cannotTargetOwner';
  if (target.id === botMember.id) return 'errors.cannotTargetBot';
  if (actor.id !== actor.guild.ownerId && target.roles.highest.position >= actor.roles.highest.position) return 'errors.targetHigherRole';
  if (target.roles.highest.position >= botMember.roles.highest.position) return 'errors.botLowerRole';
  return null;
}

module.exports = { LEVELS, levelOf, requiredLevel, hasLevel, canModerate };
