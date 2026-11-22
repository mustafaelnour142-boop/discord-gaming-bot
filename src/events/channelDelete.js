'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { tempVoice } = require('../db/repositories');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.ChannelDelete,
  async execute(client, channel) {
    if (!channel.guild) return;
    tempVoice.remove(channel.id);
    await logging.send(channel.guild, 'channels', logging.make(channel.guild, 'error', t(channel.guild.id, 'logs.channelDelete')).setDescription(`#${channel.name}`));
  },
};
