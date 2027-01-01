'use strict';
const settings = require('../db/repositories/settings');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

/**
 * Send an embed to the guild's log channel (feature 12).
 * Per-action channel (logging.actionChannels, opts.action = kick|ban|warn|
 * timeout) wins first; when unset, a text channel named after the action
 * (kick / ban / warn / time-out) is discovered by name so servers that made
 * those channels get routing with zero setup. Then the per-category channel
 * (logging.categoryChannels), then modLogs for moderation, then shared logs.
 * opts: { channelId, member, action } — ignored channels/roles are dropped.
 * @param {import('discord.js').Guild} guild
 * @param {'messages'|'members'|'moderation'|'voice'|'roles'|'channels'|'server'} category
 */
async function send(guild, category, embed, files = [], opts = {}) {
  if (!guild) return;
  const s = settings.get(guild.id);
  if (!s.logging.enabled || s.logging.events?.[category] === false) return;
  if (opts.channelId && (s.logging.ignoreChannels || []).includes(opts.channelId)) return;
  if (opts.member?.roles?.cache && (s.logging.ignoreRoles || []).some((r) => opts.member.roles.cache.has(r))) return;
  const actionNames = { kick: ['kick'], ban: ['ban'], warn: ['warn'], timeout: ['time-out', 'timeout'] };
  const discovered = actionNames[opts.action]
    ? [...guild.channels.cache.values()].find((c) => c.isTextBased?.() && actionNames[opts.action].includes(c.name?.toLowerCase()))?.id
    : null;
  const channelId = (opts.action && s.logging.actionChannels?.[opts.action]) || discovered
    || s.logging.categoryChannels?.[category]
    || (category === 'moderation' && s.channels.modLogs) || s.channels.logs;
  if (!channelId) return;
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  await channel.send({ embeds: [embed], files }).catch((e) => logger.debug('[log] send failed', e.message));
}

const make = (guild, type, title) => embeds.base(guild.id, type).setTitle(title);

module.exports = { send, make };
