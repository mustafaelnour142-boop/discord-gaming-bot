'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.ChannelCreate,
  async execute(client, channel) {
    if (!channel.guild) return;
    await logging.send(channel.guild, 'channels', logging.make(channel.guild, 'success', t(channel.guild.id, 'logs.channelCreate')).setDescription(`<#${channel.id}> (${channel.name})`));
  },
};
