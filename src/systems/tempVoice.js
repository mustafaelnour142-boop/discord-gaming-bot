'use strict';
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { tempVoice } = require('../db/repositories');
const { format } = require('../utils/i18n');
const logger = require('../utils/logger');

/** Join-to-create temporary voice channels (feature 34). */
async function onVoiceUpdate(oldState, newState) {
  const guild = newState.guild;
  const s = settings.get(guild.id);
  if (s.tempVoice.enabled === false) return;
  // joined the hub → create a channel
  // Never treat a public voice room as the join-to-create hub, even if it
  // was picked by mistake in the dashboard.
  if (s.tempVoice.hubChannel && newState.channelId === s.tempVoice.hubChannel && newState.member && !/public/i.test(newState.channel?.name || '')) {
    const existing = tempVoice.byOwner(guild.id, newState.member.id);
    const existingCh = existing && guild.channels.cache.get(existing.channel_id);
    if (existingCh) { await newState.setChannel(existingCh).catch(() => {}); }
    else {
      const hub = newState.channel;
      const ch = await guild.channels.create({
        name: format(s.tempVoice.nameTemplate, { user: newState.member.displayName }).slice(0, 100),
        type: ChannelType.GuildVoice,
        parent: s.categories.tempVoice || hub.parentId || null,
        userLimit: s.tempVoice.defaultLimit || 0,
        permissionOverwrites: [{ id: newState.member.id, allow: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.Connect] }],
      }).catch((e) => { logger.warn('[tempvoice] create failed', e.message); return null; });
      if (ch) {
        tempVoice.add(ch.id, guild.id, newState.member.id);
        if (s.tempVoice.waitingRoom) {
          const wait = await guild.channels.create({
            name: `⏳ انتظار ${newState.member.displayName}`.slice(0, 100), type: ChannelType.GuildVoice,
            parent: ch.parentId || null,
            permissionOverwrites: [{ id: guild.roles.everyone.id, allow: [PermissionFlagsBits.Connect, PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Speak] }],
          }).catch(() => null);
          if (wait) tempVoice.setWaiting(ch.id, wait.id);
        }
        await newState.setChannel(ch).catch(() => {});
      }
    }
  }
  // left a temp channel → delete if empty
  if (oldState.channelId && oldState.channelId !== newState.channelId) await cleanup(oldState.channel);
}

async function cleanup(channel) {
  if (!channel) return;
  const row = tempVoice.get(channel.id);
  if (!row) return;
  if (channel.members.size === 0) {
    if (row.waiting_channel_id) await channel.guild.channels.cache.get(row.waiting_channel_id)?.delete('Temp voice empty').catch(() => {});
    tempVoice.remove(channel.id); await channel.delete('Temp voice empty').catch(() => {});
  }
}

/** Remove DB rows whose channels vanished while offline; delete empty ones. */
async function sweep(client) {
  for (const row of tempVoice.all()) {
    const guild = client.guilds.cache.get(row.guild_id);
    const ch = guild?.channels.cache.get(row.channel_id);
    if (!ch) tempVoice.remove(row.channel_id); else await cleanup(ch);
  }
}

module.exports = { onVoiceUpdate, cleanup, sweep };
