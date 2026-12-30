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
    if (reaction) await require('../systems/communityPlus').onReaction(reaction, user, true).catch(() => {});
    if (reaction) await require('../systems/ori').onStarReaction(reaction).catch(() => {});
    if (reaction?.message?.guildId) require('../systems/challenges').track(reaction.message.guildId, user.id, 'reactions', 1);
  },
};
