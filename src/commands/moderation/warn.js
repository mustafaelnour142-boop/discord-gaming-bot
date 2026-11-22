'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../../systems/moderation');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const settings = require('../../db/repositories/settings');
const { moderation } = require('../../db/repositories');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
module.exports = {
  data: new SlashCommandBuilder().setName('warn').setDescription('نظام التحذيرات مع السجل')
    .addSubcommand((s) => s.setName('add').setDescription('تحذير عضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addStringOption((o) => o.setName('reason').setDescription('السبب').setRequired(true).setMaxLength(500)))
    .addSubcommand((s) => s.setName('list').setDescription('سجل تحذيرات وعقوبات عضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف تحذير برقمه').addIntegerOption((o) => o.setName('id').setDescription('رقم التحذير').setRequired(true)))
    .addSubcommand((s) => s.setName('clear').setDescription('مسح كل تحذيرات عضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  permission: 'mod',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'remove') {
      if (!moderation.removeWarn(g, interaction.options.getInteger('id'))) throw new UserError('warns.notFound');
      return reply.ok(interaction, 'warns.removed');
    }
    const user = interaction.options.getUser('user');
    if (sub === 'add') {
      const target = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (target) mod.assertCanModerate(interaction, target);
      const reason = interaction.options.getString('reason');
      const id = moderation.addWarn(g, user.id, interaction.user.id, reason);
      const count = moderation.countWarns(g, user.id);
      await mod.notify(interaction.guild, user, 'warn', reason);
      await mod.record(interaction, 'warn', user, reason);
      // auto-escalation
      const s = settings.get(g);
      if (target?.moderatable && s.automod.timeoutAfterWarns && count % s.automod.timeoutAfterWarns === 0) {
        await target.timeout(s.automod.timeoutMinutes * 60_000, `${count} warns`).catch(() => {});
      }
      return reply.ok(interaction, 'warns.added', { user: user.tag, id, count });
    }
    if (sub === 'clear') { const n = moderation.clearWarns(g, user.id); return reply.ok(interaction, 'warns.cleared', { n, user: user.tag }); }
    const warns = moderation.listWarns(g, user.id);
    const cases = moderation.listCases(g, user.id);
    const e = embeds.base(g, 'warning').setTitle(t(g, 'warns.historyTitle', { user: user.tag })).setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: t(g, 'warns.warnsField', { n: warns.length }), value: warns.slice(0, 10).map((w) => `\`#${w.id}\` ${w.reason} — <@${w.mod_id}> ${ts(w.created_at, 'R')}`).join('\n').slice(0, 1024) || '—' },
        { name: t(g, 'warns.casesField'), value: cases.map((c) => `\`#${c.id}\` **${t(g, `mod.actions.${c.action}`)}** — ${c.reason || '—'} ${ts(c.created_at, 'R')}`).join('\n').slice(0, 1024) || '—' },
      );
    return reply.embed(interaction, e, true);
  },
};
