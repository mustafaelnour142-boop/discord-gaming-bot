'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const staff = require('../../systems/staff');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { t } = require('../../utils/i18n');
const { truncate } = require('../../utils/helpers');

/** Staff management (ZMN): recruit / promote / warn / terminate / history. */
const userOpt = (o) => o.setName('user').setDescription('العضو').setRequired(true);
const roleOpt = (o) => o.setName('role').setDescription('الرول').setRequired(true);
const reasonOpt = (o, required = false) => o.setName('reason').setDescription('السبب').setRequired(required).setMaxLength(500);

module.exports = {
  data: new SlashCommandBuilder().setName('staff').setDescription('إدارة طاقم السيرفر')
    .addSubcommand((s) => s.setName('recruit').setDescription('توظيف عضو وإعطاؤه رول طاقم')
      .addUserOption(userOpt).addRoleOption(roleOpt).addStringOption((o) => reasonOpt(o)))
    .addSubcommand((s) => s.setName('promote').setDescription('ترقية عضو لرول جديد')
      .addUserOption(userOpt).addRoleOption(roleOpt)
      .addRoleOption((o) => o.setName('from-role').setDescription('الرول القديم (يُزال)'))
      .addStringOption((o) => reasonOpt(o)))
    .addSubcommand((s) => s.setName('warn').setDescription('تحذير عضو طاقم')
      .addUserOption(userOpt).addStringOption((o) => reasonOpt(o, true)))
    .addSubcommand((s) => s.setName('terminate').setDescription('فصل عضو طاقم وإزالة رولات الطاقم')
      .addUserOption(userOpt).addStringOption((o) => reasonOpt(o)))
    .addSubcommand((s) => s.setName('history').setDescription('سجل الطاقم لعضو')
      .addUserOption(userOpt))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  permission: 'admin', cooldown: 5,

  async execute(interaction) {
    const g = interaction.guildId;
    if (!staff.staffConfig(g).enabled) return reply.fail(interaction, 'staff.disabled');
    const sub = interaction.options.getSubcommand();
    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason') || null;

    if (sub === 'history') {
      const rows = staff.staffHistory(g, user.id);
      const lines = rows.map((r) => t(g, 'staff.historyLine', {
        time: `<t:${Math.floor(r.created_at / 1000)}:R>`,
        action: t(g, `staff.actions.${r.action}`),
        role: r.role_id ? `<@&${r.role_id}>` : '—',
        by: r.by_id ? `<@${r.by_id}>` : '—',
        reason: truncate(r.reason || '—', 200),
      }));
      const e = embeds.base(g).setTitle(t(g, 'staff.historyTitle', { user: `<@${user.id}>` }))
        .setDescription(lines.length ? truncate(lines.join('\n'), 4000) : t(g, 'staff.historyEmpty'));
      return reply.embed(interaction, e, true);
    }

    const member = interaction.options.getMember('user')
      || await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return reply.fail(interaction, 'errors.memberNotFound');

    if (sub === 'warn') {
      await staff.warnStaff(interaction.guild, member, interaction.user, reason);
      return reply.ok(interaction, 'staff.warned', { user: `<@${user.id}>` }, true);
    }
    if (sub === 'terminate') {
      const row = await staff.terminate(interaction.guild, member, interaction.user, reason);
      return reply.ok(interaction, 'staff.terminated', { user: `<@${user.id}>`, count: row.removedRoleIds.length }, true);
    }

    const role = interaction.options.getRole('role', true);
    const me = interaction.guild.members.me;
    if (role.managed || role.id === g || (me && role.position >= me.roles.highest.position)) {
      return reply.fail(interaction, 'staff.roleNotAssignable', { role: `<@&${role.id}>` });
    }
    if (sub === 'recruit') {
      await staff.recruit(interaction.guild, member, role, interaction.user, reason);
      return reply.ok(interaction, 'staff.recruited', { user: `<@${user.id}>`, role: `<@&${role.id}>` }, true);
    }
    // promote
    const fromRole = interaction.options.getRole('from-role');
    await staff.promote(interaction.guild, member, role, interaction.user, reason, { fromRole });
    return reply.ok(interaction, 'staff.promoted', { user: `<@${user.id}>`, role: `<@&${role.id}>` }, true);
  },
};
