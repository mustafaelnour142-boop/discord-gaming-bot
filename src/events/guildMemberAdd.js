'use strict';
const { Events } = require('discord.js');
const welcome = require('../systems/welcome');
const logging = require('../systems/logging');
const { t } = require('../utils/i18n');
module.exports = {
  name: Events.GuildMemberAdd,
  async execute(client, member) {
    await require('../systems/raidGuard').onJoin(member);
    await require('../systems/security').onJoinGuard(member).catch(() => {});
    await require('../systems/communityPlus').restoreRoles(member).catch(() => {});
    await require('../systems/security').notifyWatch(member.guild, member.id, 'دخل السيرفر').catch(() => {});
    // Suspicious-alt heads-up in the admin channel (alert only, never a
    // punishment). Dashboard: aiAdmin.suspicion (on/off + sensitivity) and
    // the per-type aiAdmin.alerts.suspicious / .alt switches.
    try {
      const hit = require('../systems/aiadminServer').suspicionAlert(member.guild, member);
      if (hit) {
        await require('../systems/aiadminServer').alertStaff(member.guild,
          'عضو جديد مشبوه <@' + member.id + '> (' + member.user.tag + '): ' + hit.signals.join('، ')
          + '. تنبيه فقط — راجعوه بأنفسكم.', hit.kind + ':' + member.id);
      }
    } catch { /* alerting must never break joins */ }
    const invite = await require('../systems/ori').onJoinInvite(member).catch(() => null);
    await welcome.onJoin(member, { invite });
    require('../systems/fnstats').onMemberChange(member.guild);
    const g = member.guild.id;
    const age = Math.floor((Date.now() - member.user.createdTimestamp) / 864e5);
    await logging.send(member.guild, 'members', logging.make(member.guild, 'success', t(g, 'logs.memberJoin'))
      .setDescription(`<@${member.id}> (${member.user.tag})`).setThumbnail(member.user.displayAvatarURL())
      .addFields({ name: t(g, 'logs.accountAge'), value: `${age} ${t(g, 'common.days')}${age < 7 ? ' ⚠️' : ''}`, inline: true }, { name: t(g, 'logs.memberCount'), value: String(member.guild.memberCount), inline: true }));
  },
};
