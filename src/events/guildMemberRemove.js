'use strict';
const { Events } = require('discord.js');
const welcome = require('../systems/welcome');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildMemberRemove,
  async execute(client, member) {
    require('../systems/fnstats').onMemberChange(member.guild);
    try { require('../systems/ori').onLeaveInvite(member); } catch { /* ignore */ }
    if (member.partial) return;
    try { require('../systems/communityPlus').snapshotRoles(member); } catch { /* ignore */ }
    await require('../systems/security').notifyWatch(member.guild, member.id, 'غادر السيرفر').catch(() => {});
    await welcome.onLeave(member);
    await require('../systems/fnvote').onMemberLeave(member).catch(() => {});
    await require('../systems/birthdays').onMemberLeave(member).catch(() => {});
    try { const fp = require('../db/repositories').fnpack; fp.wishlist.purgeUser(member.guild.id, member.id); fp.snapshots.purgeUser(member.guild.id, member.id); } catch { /* ignore */ }
    const g = member.guild.id;
    await logging.send(member.guild, 'members', logging.make(member.guild, 'warning', t(g, 'logs.memberLeave'))
      .setDescription(`<@${member.id}> (${member.user.tag})`)
      .addFields({ name: t(g, 'logs.roles'), value: member.roles.cache.filter((r) => r.id !== member.guild.id).map((r) => `<@&${r.id}>`).join(' ').slice(0, 1000) || '—' }));
  },
};
