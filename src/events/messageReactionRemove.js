'use strict';
const { Events } = require('discord.js');
module.exports = {
  name: Events.MessageReactionRemove,
  async execute(client, reaction, user) {
    if (user.bot) return;
    if (reaction.partial) reaction = await reaction.fetch().catch(() => null);
    if (reaction) await require('../systems/communityPlus').onReaction(reaction, user, false).catch(() => {});
  },
};
