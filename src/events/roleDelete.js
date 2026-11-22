'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildRoleDelete,
  async execute(client, role) { await logging.send(role.guild, 'roles', logging.make(role.guild, 'error', t(role.guild.id, 'logs.roleDelete')).setDescription(role.name)); },
};
