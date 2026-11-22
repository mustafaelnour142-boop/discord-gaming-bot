'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildRoleCreate,
  async execute(client, role) { await logging.send(role.guild, 'roles', logging.make(role.guild, 'success', t(role.guild.id, 'logs.roleCreate')).setDescription(`<@&${role.id}> (${role.name})`)); },
};
