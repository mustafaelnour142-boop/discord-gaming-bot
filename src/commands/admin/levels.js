'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { economy, members } = require('../../db/repositories');
const leveling = require('../../systems/leveling');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** Level roles + XP admin (feature 16). */
module.exports = {
  data: new SlashCommandBuilder().setName('levels').setDescription('إدارة رتب المستويات و XP')
    .addSubcommand((s) => s.setName('role-add').setDescription('رتبة تُعطى عند الوصول لمستوى').addIntegerOption((o) => o.setName('level').setDescription('المستوى').setRequired(true).setMinValue(1).setMaxValue(500)).addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true)))
    .addSubcommand((s) => s.setName('role-remove').setDescription('حذف رتبة مستوى').addIntegerOption((o) => o.setName('level').setDescription('المستوى').setRequired(true)))
    .addSubcommand((s) => s.setName('roles').setDescription('عرض رتب المستويات'))
    .addSubcommand((s) => s.setName('give-xp').setDescription('إضافة/خصم XP لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('amount').setDescription('الكمية (سالب للخصم)').setRequired(true)))
    .addSubcommand((s) => s.setName('give-coins').setDescription('إضافة/خصم عملات لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('amount').setDescription('الكمية (سالب للخصم)').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'role-add') { economy.setLevelRole(g, interaction.options.getInteger('level'), interaction.options.getRole('role').id); return reply.ok(interaction, 'levels.roleAdded', { level: interaction.options.getInteger('level'), role: `<@&${interaction.options.getRole('role').id}>` }); }
    if (sub === 'role-remove') { if (!economy.removeLevelRole(g, interaction.options.getInteger('level'))) throw new UserError('levels.roleNotFound'); return reply.ok(interaction, 'levels.roleRemoved'); }
    if (sub === 'roles') return reply.embed(interaction, embeds.info(g, economy.levelRoles(g).map((r) => `**${t(g, 'levels.level')} ${r.level}** → <@&${r.role_id}>`).join('\n') || '—').setTitle(t(g, 'levels.rolesTitle')));
    const user = interaction.options.getUser('user'); const amount = interaction.options.getInteger('amount');
    if (sub === 'give-coins') { const bal = members.addCoins(g, user.id, amount); return reply.ok(interaction, 'levels.coinsGiven', { user: `<@${user.id}>`, amount, balance: bal }); }
    const row = members.get(g, user.id);
    const xp = Math.max(0, row.xp + amount);
    const { level } = leveling.levelFromXp(xp);
    members.update(g, user.id, { xp, level });
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (member) await leveling.syncLevelRoles(member, level);
    return reply.ok(interaction, 'levels.xpGiven', { user: `<@${user.id}>`, amount, level });
  },
};
