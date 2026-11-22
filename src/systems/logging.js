'use strict';
const settings = require('../db/repositories/settings');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

/**
 * Send an embed to the guild's log channel (feature 12).
 * @param {import('discord.js').Guild} guild
 * @param {'messages'|'members'|'moderation'|'voice'|'roles'|'channels'|'server'} category
 */
async function send(guild, category, embed, files = []) {
  if (!guild) return;
  const s = settings.get(guild.id);
  if (!s.logging.enabled || s.logging.events?.[category] === false) return;
  const channelId = (category === 'moderation' && s.channels.modLogs) || s.channels.logs;
  if (!channelId) return;
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  await channel.send({ embeds: [embed], files }).catch((e) => logger.debug('[log] send failed', e.message));
}

const make = (guild, type, title) => embeds.base(guild.id, type).setTitle(title);

module.exports = { send, make };
