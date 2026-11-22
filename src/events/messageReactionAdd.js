'use strict';
const { Events } = require('discord.js');
const autopin = require('../systems/autopin');
module.exports = {
  name: Events.MessageReactionAdd,
  async execute(client, reaction, user) {
    if (user.bot) return;
    if (reaction.partial) reaction = await reaction.fetch().catch(() => null);
    if (reaction?.message?.partial) await reaction.message.fetch().catch(() => {});
    if (reaction) await autopin.onReaction(reaction);
  },
};
