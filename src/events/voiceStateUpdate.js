'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const tempVoice = require('../systems/tempVoice');
const voiceAi = require('../systems/voiceAi');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(client, oldState, newState) {
    await tempVoice.onVoiceUpdate(oldState, newState); // feature 34
    voiceAi.onVoiceState(oldState, newState); // live voice: leave when channel empties
    if (oldState.channelId === newState.channelId || !newState.member || newState.member.user.bot) return;
    const g = newState.guild.id;
    let desc;
    if (!oldState.channelId) desc = t(g, 'logs.voiceJoin', { user: `<@${newState.id}>`, channel: `<#${newState.channelId}>` });
    else if (!newState.channelId) desc = t(g, 'logs.voiceLeave', { user: `<@${newState.id}>`, channel: `<#${oldState.channelId}>` });
    else desc = t(g, 'logs.voiceMove', { user: `<@${newState.id}>`, from: `<#${oldState.channelId}>`, to: `<#${newState.channelId}>` });
    await logging.send(newState.guild, 'voice', logging.make(newState.guild, 'info', t(g, 'logs.voice')).setDescription(desc));
  },
};
