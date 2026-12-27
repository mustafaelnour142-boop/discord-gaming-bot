'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const automod = require('../systems/automod');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.MessageUpdate,
  async execute(client, oldMsg, newMsg) {
    if (!newMsg.guild || newMsg.author?.bot || oldMsg.partial || oldMsg.content === newMsg.content) return;
    if (newMsg.partial) newMsg = await newMsg.fetch().catch(() => null);
    if (!newMsg) return;
    if (await automod.check(newMsg)) return;
    require('../systems/aimod').onMessage(newMsg).catch(() => {}); // edited-in insults are moderated too
    const g = newMsg.guild.id;
    await logging.send(newMsg.guild, 'messages', logging.make(newMsg.guild, 'warning', t(g, 'logs.messageEdited'))
      .setDescription(`<@${newMsg.author.id}> • <#${newMsg.channel.id}> • [${t(g, 'logs.jump')}](${newMsg.url})`)
      .addFields({ name: t(g, 'logs.before'), value: (oldMsg.content || '—').slice(0, 1024) }, { name: t(g, 'logs.after'), value: (newMsg.content || '—').slice(0, 1024) }));
  },
};
