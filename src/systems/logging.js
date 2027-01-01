'use strict';
const { PermissionFlagsBits } = require('discord.js');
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
 *
 * Action channels are usually read-only for members (@everyone Send denied,
 * staff only), and the bot role has no Administrator, so the bot itself is
 * locked out unless it has its own overwrite. Each candidate is therefore
 * checked for View/Send/Embed before use: when the bot may manage channel
 * overwrites it repairs its own overwrite (bot-only exception, members stay
 * read-only), otherwise the next candidate in the chain is tried. A log that
 * cannot land anywhere is reported at warn level, never swallowed silently.
 * opts: { channelId, member, action } — ignored channels/roles are dropped.
 * @param {import('discord.js').Guild} guild
 * @param {'messages'|'members'|'moderation'|'voice'|'roles'|'channels'|'server'} category
 */
async function send(guild, category, embed, files = [], opts = {}) {
  if (!guild) return false;
  const s = settings.get(guild.id);
  if (!s.logging.enabled || s.logging.events?.[category] === false) return false;
  if (opts.channelId && (s.logging.ignoreChannels || []).includes(opts.channelId)) return false;
  if (opts.member?.roles?.cache && (s.logging.ignoreRoles || []).some((r) => opts.member.roles.cache.has(r))) return false;
  const actionNames = { kick: ['kick'], ban: ['ban'], warn: ['warn'], timeout: ['time-out', 'timeout'] };
  const discovered = actionNames[opts.action]
    ? [...guild.channels.cache.values()].find((c) => c.isTextBased?.() && actionNames[opts.action].includes(c.name?.toLowerCase()))?.id
    : null;
  const candidates = [...new Set([
    opts.action && s.logging.actionChannels?.[opts.action],
    discovered,
    s.logging.categoryChannels?.[category],
    category === 'moderation' && s.channels.modLogs,
    s.channels.logs,
  ].filter(Boolean))];
  if (!candidates.length) {
    logger.warn(`[log] no ${category} log channel configured in guild ${guild.id}; entry dropped`);
    return false;
  }
  for (const channelId of candidates) {
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) continue;
    if (!(await ensureCanSend(guild, channel))) {
      logger.warn(`[log] cannot send in #${channel.name} (${channel.id}) in guild ${guild.id}: missing View/Send/Embed and overwrite repair not possible; trying next log channel`);
      continue;
    }
    try {
      await channel.send({ embeds: [embed], files });
      return true;
    } catch (e) {
      logger.warn(`[log] send failed in #${channel.name} (${channel.id}) in guild ${guild.id}: ${e.message}; trying next log channel`);
    }
  }
  logger.warn(`[log] ${category} log entry could not be delivered in guild ${guild.id} (tried ${candidates.length} channel(s))`);
  return false;
}

/** True when the bot can view/send/embed in the channel, repairing its own
 * overwrite first when it has ManageRoles. Unknown (mock) channels pass. */
async function ensureCanSend(guild, channel) {
  const me = guild.members?.me;
  if (!me || typeof channel.permissionsFor !== 'function') return true;
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  const has = () => {
    const perms = channel.permissionsFor(me);
    return !!perms && needed.every((p) => perms.has(p));
  };
  if (has()) return true;
  if (!me.permissions?.has?.(PermissionFlagsBits.ManageRoles) || !channel.permissionOverwrites?.create) return false;
  await channel.permissionOverwrites.create(me.id, { ViewChannel: true, SendMessages: true, EmbedLinks: true, ReadMessageHistory: true },
    { reason: 'NEXORA log channel: bot-only send exception' }).catch(() => null);
  return has();
}

const make = (guild, type, title) => embeds.base(guild.id, type).setTitle(title);

module.exports = { send, make, ensureCanSend };
