'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const staff = require('../../systems/staff');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { t } = require('../../utils/i18n');
const { truncate } = require('../../utils/helpers');

/** Staff applications review (ZMN): list + decide. Buttons live in systems/staff.js (prefix 'app'). */
module.exports = {
  data: new SlashCommandBuilder().setName('applications').setDescription('مراجعة طلبات الانضمام للطاقم')
    .addSubcommand((s) => s.setName('list').setDescription('قائمة الطلبات')
      .addStringOption((o) => o.setName('status').setDescription('الحالة').addChoices(
        { name: 'قيد المراجعة', value: 'pending' },
        { name: 'مقبولة', value: 'accepted' },
        { name: 'مرفوضة', value: 'rejected' },
        { name: 'الكل', value: 'all' },
      )))
    .addSubcommand((s) => s.setName('decide').setDescription('قبول أو رفض طلب')
      .addIntegerOption((o) => o.setName('id').setDescription('رقم الطلب').setRequired(true).setMinValue(1))
      .addStringOption((o) => o.setName('decision').setDescription('القرار').setRequired(true).addChoices(
        { name: 'قبول', value: 'accept' },
        { name: 'رفض', value: 'reject' },
      ))
      .addIntegerOption((o) => o.setName('score').setDescription('درجة يدوية (0-100) بدل الدرجة التلقائية').setMinValue(0).setMaxValue(100)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin', cooldown: 5,

  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();

    if (sub === 'list') {
      const status = interaction.options.getString('status') || 'pending';
      const rows = staff.listApplications(g, status);
      const lines = rows.map((r) => t(g, 'applications.listLine', {
        id: r.id,
        user: `<@${r.user_id}>`,
        score: r.score === null || r.score === undefined ? '—' : r.score,
        status: t(g, `applications.status.${r.status}`),
        time: `<t:${Math.floor(r.created_at / 1000)}:R>`,
      }));
      const e = embeds.base(g).setTitle(t(g, 'applications.listTitle'))
        .setDescription(lines.length ? truncate(lines.join('\n'), 4000) : t(g, 'applications.listEmpty'));
      return reply.embed(interaction, e, true);
    }

    // decide — UserErrors (notFound / alreadyDecided / belowMinScore) surface via the global handler.
    const id = interaction.options.getInteger('id', true);
    const accept = interaction.options.getString('decision', true) === 'accept';
    const score = interaction.options.getInteger('score');
    const row = await staff.decideApplication(id, interaction.member, accept, score === null ? undefined : score);
    return reply.ok(interaction, 'applications.decided', {
      id: row.id, user: `<@${row.user_id}>`, status: t(g, `applications.status.${row.status}`),
    }, true);
  },
};
