'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { economy, members } = require('../../db/repositories');
const leveling = require('../../systems/leveling');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const logger = require('../../utils/logger');

/** Level reward roles (add/remove/list/mode/sync) + XP admin (feature 16). */
module.exports = {
  data: new SlashCommandBuilder().setName('levels').setDescription('إدارة رتب المستويات و XP')
    .addSubcommand((s) => s.setName('role-add').setDescription('رتبة تُعطى عند الوصول لمستوى').addIntegerOption((o) => o.setName('level').setDescription('المستوى').setRequired(true).setMinValue(1).setMaxValue(500)).addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true)))
    .addSubcommand((s) => s.setName('reward-mode').setDescription('عند الترقية: إبقاء رتب المكافآت السابقة أو إزالتها').addBooleanOption((o) => o.setName('remove_previous').setDescription('إزالة رتب المكافآت السابقة والإبقاء على الأعلى فقط').setRequired(true)))
    .addSubcommand((s) => s.setName('role-sync').setDescription('تطبيق رتب المكافآت على عضو حسب مستواه الحالي').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('role-remove').setDescription('حذف رتبة مستوى').addIntegerOption((o) => o.setName('level').setDescription('المستوى').setRequired(true)))
    .addSubcommand((s) => s.setName('roles').setDescription('عرض رتب المستويات'))
    .addSubcommand((s) => s.setName('give-xp').setDescription('إضافة/خصم XP لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('amount').setDescription('الكمية (سالب للخصم)').setRequired(true)))
    .addSubcommand((s) => s.setName('give-coins').setDescription('إضافة/خصم عملات لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('amount').setDescription('الكمية (سالب للخصم)').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'role-add') {
      const role = interaction.options.getRole('role');
      if (role.id === g) throw new UserError('levels.roleEveryone');
      const problem = leveling.roleProblem(interaction.guild, role.id);
      if (problem) throw new UserError(`levels.problem.${problem}`, { role: `<@&${role.id}>` });
      economy.setLevelRole(g, interaction.options.getInteger('level'), role.id);
      return reply.ok(interaction, 'levels.roleAdded', { level: interaction.options.getInteger('level'), role: `<@&${role.id}>` });
    }
    if (sub === 'reward-mode') {
      const removePrev = interaction.options.getBoolean('remove_previous');
      settings.set(g, 'leveling.stackRoles', !removePrev);
      return reply.ok(interaction, removePrev ? 'levels.modeReplace' : 'levels.modeStack');
    }
    if (sub === 'role-sync') {
      const user = interaction.options.getUser('user');
      const member = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (!member) throw new UserError('errors.memberNotFound');
      const res = await leveling.syncLevelRoles(member, members.get(g, user.id).level);
      return reply.ok(interaction, 'levels.synced', { user: `<@${user.id}>`, added: res.added.length, removed: res.removed.length, failed: res.failed.length });
    }
    if (sub === 'role-remove') { if (!economy.removeLevelRole(g, interaction.options.getInteger('level'))) throw new UserError('levels.roleNotFound'); return reply.ok(interaction, 'levels.roleRemoved'); }
    if (sub === 'roles') {
      const stack = settings.get(g).leveling.stackRoles !== false;
      const lines = economy.levelRoles(g).map((r) => { const p = leveling.roleProblem(interaction.guild, r.role_id); return `**${t(g, 'levels.level')} ${r.level}** → <@&${r.role_id}>${p ? ` ⚠️ ${t(g, `levels.problemShort.${p}`)}` : ''}`; });
      return reply.embed(interaction, embeds.info(g, `${lines.join('\n') || '—'}\n\n${t(g, stack ? 'levels.modeStackShort' : 'levels.modeReplaceShort')}`).setTitle(t(g, 'levels.rolesTitle')));
    }
    const user = interaction.options.getUser('user'); const amount = interaction.options.getInteger('amount');
    if (sub === 'give-coins') { const bal = members.addCoins(g, user.id, amount); return reply.ok(interaction, 'levels.coinsGiven', { user: `<@${user.id}>`, amount, balance: bal }); }
    const row = members.get(g, user.id);
    const xp = Math.max(0, row.xp + amount);
    const { level } = leveling.levelFromXp(xp);
    members.update(g, user.id, { xp, level });
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (member && level > row.level) {
      // Same path as natural XP: LEVEL UP card/announcement, level coins, reward
      // roles and earned VIP. onLevelUp syncs roles itself, so don't sync twice.
      // A failure there must not fail the command — the XP is already saved.
      await leveling.onLevelUp(member, level, interaction.channel, row.level).catch((e) => logger.warn('[levelup]', e.message));
    } else if (member) {
      await leveling.syncLevelRoles(member, level);
    }
    return reply.ok(interaction, 'levels.xpGiven', { user: `<@${user.id}>`, amount, level });
  },
};
