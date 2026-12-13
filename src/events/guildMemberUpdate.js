'use strict';
const { Events } = require('discord.js');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(client, oldM, newM) {
    if (oldM.partial) return;
    const g = newM.guild.id;
    await require('../systems/fnvote').onMemberUpdate(oldM, newM).catch(() => {});
    const added = newM.roles.cache.filter((r) => !oldM.roles.cache.has(r.id));
    const removed = oldM.roles.cache.filter((r) => !newM.roles.cache.has(r.id));
    if (added.size || removed.size) {
      await logging.send(newM.guild, 'roles', logging.make(newM.guild, 'info', t(g, 'logs.rolesChanged')).setDescription(`<@${newM.id}>`)
        .addFields({ name: '➕', value: added.map((r) => `<@&${r.id}>`).join(' ') || '—', inline: true }, { name: '➖', value: removed.map((r) => `<@&${r.id}>`).join(' ') || '—', inline: true }));
    }
    if (oldM.nickname !== newM.nickname) {
      await logging.send(newM.guild, 'members', logging.make(newM.guild, 'info', t(g, 'logs.nickChanged')).setDescription(`<@${newM.id}>`)
        .addFields({ name: t(g, 'logs.before'), value: oldM.nickname || '—', inline: true }, { name: t(g, 'logs.after'), value: newM.nickname || '—', inline: true }));
    }
    if (oldM.communicationDisabledUntilTimestamp !== newM.communicationDisabledUntilTimestamp && newM.communicationDisabledUntilTimestamp > Date.now()) {
      await logging.send(newM.guild, 'moderation', logging.make(newM.guild, 'warning', t(g, 'logs.timeout')).setDescription(`<@${newM.id}> → <t:${Math.floor(newM.communicationDisabledUntilTimestamp / 1000)}:R>`));
    }
  },
};
