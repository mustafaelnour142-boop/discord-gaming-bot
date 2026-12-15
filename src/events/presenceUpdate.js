'use strict';
const { Events } = require('discord.js');
module.exports = {
  name: Events.PresenceUpdate,
  async execute(client, oldPresence, newPresence) { require('../systems/fnplaying').onPresenceUpdate(client, oldPresence, newPresence); },
};
