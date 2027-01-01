'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildBanRemove,
  async execute(client, ban) {
    await logging.send(ban.guild, 'moderation', logging.make(ban.guild, 'success', t(ban.guild.id, 'logs.unban')).setDescription(`${ban.user.tag} (${ban.user.id})`), [], { action: 'ban' });
  },
};
