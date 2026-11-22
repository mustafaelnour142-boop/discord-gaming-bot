'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.MessageDelete,
  async execute(client, message) {
    if (!message.guild || message.partial || message.author?.bot) return;
    const g = message.guild.id;
    const e = logging.make(message.guild, 'error', t(g, 'logs.messageDeleted'))
      .addFields({ name: t(g, 'common.user'), value: `<@${message.author.id}>`, inline: true }, { name: t(g, 'common.channel'), value: `<#${message.channel.id}>`, inline: true },
        { name: t(g, 'common.content'), value: (message.content || '—').slice(0, 1024) });
    if (message.attachments.size) e.addFields({ name: t(g, 'logs.attachments'), value: message.attachments.map((a) => a.name).join(', ').slice(0, 1024) });
    await logging.send(message.guild, 'messages', e);
  },
};
