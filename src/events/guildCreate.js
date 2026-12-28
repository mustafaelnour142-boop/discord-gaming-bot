'use strict';
const { Events, ChannelType, PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');
const embeds = require('../utils/embeds');
const config = require('../config');
const about = require('../config/about');
const { t } = require('../utils/i18n');

/** Onboarding embed for a newly joined guild (setup steps + dashboard + legal links). */
function onboardingEmbed(guild) {
  const dashboard = config.dashboardUrl || 'NEXORA';
  return embeds.base(guild.id)
    .setTitle(t(guild.id, 'onboarding.title', { guild: guild.name }))
    .setDescription(t(guild.id, 'onboarding.desc', {
      dashboard,
      privacy: config.dashboardUrl ? `${config.dashboardUrl}/privacy` : '/privacy',
      terms: config.dashboardUrl ? `${config.dashboardUrl}/terms` : '/terms',
      designer: about.designer.name,
      instagram: about.designer.instagram,
      tiktok: about.designer.tiktok,
    }));
}

/** First text channel the bot can actually post in (system channel preferred). */
function firstWritableChannel(guild) {
  const me = guild.members?.me;
  const canPost = (ch) => ch && ch.type === ChannelType.GuildText
    && typeof ch.send === 'function'
    && (!me || !ch.permissionsFor || ch.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]));
  if (canPost(guild.systemChannel)) return guild.systemChannel;
  const channels = guild.channels?.cache ? [...guild.channels.cache.values()] : [];
  return channels.filter(canPost).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0] || null;
}

module.exports = {
  name: Events.GuildCreate,
  onboardingEmbed,
  firstWritableChannel,
  async execute(client, guild) {
    logger.info(`[bot] joined guild ${guild.name} (${guild.id})`);
    await guild.members.fetch().catch(() => {});
    // Private «مساعد-الإدارة» staff channel in every guild that adds the bot
    // (unless disabled in the dashboard; never blocks onboarding).
    await require('../systems/aiadmin').ensureChannel(guild, client?.user?.id || guild.members?.me?.id)
      .catch((e) => logger.warn('[aiadmin] ensureChannel on join failed: ' + e.message));
    // Private «غرفة-الفريق» AI-team room in every guild that adds the bot
    await require('../systems/ai/teamRoom').ensureChannel(guild, client?.user?.id || guild.members?.me?.id)
      .catch((e) => logger.warn('[ai-team-room] ensureChannel on join failed: ' + e.message));
    // Onboard once per join: DM the owner; if DMs are closed, post in the first
    // writable channel instead. Never let onboarding failures break the join.
    const embed = onboardingEmbed(guild);
    let delivered = false;
    try {
      const owner = await guild.fetchOwner();
      await owner.send({ embeds: [embed] });
      delivered = true;
    } catch { /* owner DMs closed or owner unfetchable — fall back to a channel */ }
    if (!delivered) {
      const channel = firstWritableChannel(guild);
      if (channel) {
        try { await channel.send({ embeds: [embed] }); delivered = true; } catch { /* no writable channel */ }
      }
    }
    logger.info(`[bot] onboarding for guild ${guild.id}: ${delivered ? 'sent' : 'no reachable owner/channel'}`);
  },
};
