'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildBanAdd,
  async execute(client, ban) {
    await logging.send(ban.guild, 'moderation', logging.make(ban.guild, 'error', t(ban.guild.id, 'logs.ban')).setDescription(`${ban.user.tag} (${ban.user.id})\n${ban.reason || ''}`), [], { action: 'ban' });
  },
};
