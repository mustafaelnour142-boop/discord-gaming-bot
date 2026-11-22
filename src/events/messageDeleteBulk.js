'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.MessageBulkDelete,
  async execute(client, messages, channel) {
    if (!channel?.guild) return;
    await logging.send(channel.guild, 'messages', logging.make(channel.guild, 'error', t(channel.guild.id, 'logs.bulkDelete')).setDescription(`${messages.size} • <#${channel.id}>`));
  },
};
