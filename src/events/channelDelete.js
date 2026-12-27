'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { tempVoice, tickets } = require('../db/repositories');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.ChannelDelete,
  async execute(client, channel) {
    if (!channel.guild) return;
    tempVoice.remove(channel.id);
    // A deleted ticket channel closes its record, so the member is not
    // blocked by a ghost "open" ticket and stats stay truthful.
    try { tickets.closeByChannel(channel.id, client.user?.id || null); } catch { /* db optional */ }
    await logging.send(channel.guild, 'channels', logging.make(channel.guild, 'error', t(channel.guild.id, 'logs.channelDelete')).setDescription(`#${channel.name}`));
  },
};
