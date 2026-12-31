'use strict';
const { Events, AuditLogEvent, PermissionFlagsBits } = require('discord.js');

/** Anti-Nuke feed: translate audit-log entries into security actions. */
module.exports = {
  name: Events.GuildAuditLogEntryCreate,
  async execute(client, entry, guild) {
    const security = require('../systems/security');
    const base = { executorId: entry.executorId, targetId: entry.targetId };
    switch (entry.action) {
      case AuditLogEvent.MemberBanAdd: return security.onAuditAction(guild, { ...base, actionType: 'ban' });
      case AuditLogEvent.MemberKick: return security.onAuditAction(guild, { ...base, actionType: 'kick' });
      case AuditLogEvent.ChannelDelete: return security.onAuditAction(guild, { ...base, actionType: 'channelDelete' });
      case AuditLogEvent.RoleDelete: return security.onAuditAction(guild, { ...base, actionType: 'roleDelete' });
      case AuditLogEvent.BotAdd: return security.onAuditAction(guild, { ...base, actionType: 'botAdd' });
      case AuditLogEvent.MemberRoleUpdate: {
        // Admin grant = a role carrying Administrator was just added.
        const added = entry.changes?.find((c) => c.key === '$add')?.new || [];
        const grantsAdmin = added.some((r) => {
          const role = guild.roles.cache.get(r.id);
          return role?.permissions?.has(PermissionFlagsBits.Administrator);
        });
        if (grantsAdmin) return security.onAuditAction(guild, { ...base, actionType: 'adminGrant' });
        return undefined;
      }
      case AuditLogEvent.GuildUpdate: {
        if (entry.changes?.some((c) => c.key === 'vanity_url_code')) {
          return security.onAuditAction(guild, { ...base, actionType: 'vanityChange' });
        }
        return undefined;
      }
      default: return undefined;
    }
  },
};
