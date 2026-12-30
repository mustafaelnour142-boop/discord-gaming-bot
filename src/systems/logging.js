'use strict';
const settings = require('../db/repositories/settings');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

/**
 * Send an embed to the guild's log channel (feature 12).
 * Per-category channel (logging.categoryChannels) wins over the shared logs
 * channel; moderation keeps its modLogs channel. opts: { channelId, member }
 * — events from ignored channels/roles are dropped.
 * @param {import('discord.js').Guild} guild
 * @param {'messages'|'members'|'moderation'|'voice'|'roles'|'channels'|'server'} category
 */
async function send(guild, category, embed, files = [], opts = {}) {
  if (!guild) return;
  const s = settings.get(guild.id);
  if (!s.logging.enabled || s.logging.events?.[category] === false) return;
  if (opts.channelId && (s.logging.ignoreChannels || []).includes(opts.channelId)) return;
  if (opts.member?.roles?.cache && (s.logging.ignoreRoles || []).some((r) => opts.member.roles.cache.has(r))) return;
  const channelId = s.logging.categoryChannels?.[category]
    || (category === 'moderation' && s.channels.modLogs) || s.channels.logs;
  if (!channelId) return;
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  await channel.send({ embeds: [embed], files }).catch((e) => logger.debug('[log] send failed', e.message));
}

const make = (guild, type, title) => embeds.base(guild.id, type).setTitle(title);

module.exports = { send, make };
