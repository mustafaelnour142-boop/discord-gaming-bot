'use strict';
const { Events } = require('discord.js');
const { route } = require('../handlers/interactions');
module.exports = { name: Events.InteractionCreate, execute: (client, interaction) => route(client, interaction) };
