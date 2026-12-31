'use strict';
const { SlashCommandBuilder } = require('discord.js');
const staff = require('../../systems/staff');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { t } = require('../../utils/i18n');
const { truncate } = require('../../utils/helpers');

/** Staff attendance (ZMN): clock in / out / hours report. Staff roles (or managers) only. */
module.exports = {
  data: new SlashCommandBuilder().setName('attendance').setDescription('حضور الطاقم: تسجيل دخول وخروج وتقرير ساعات')
    .addSubcommand((s) => s.setName('in').setDescription('تسجيل بداية وردية'))
    .addSubcommand((s) => s.setName('out').setDescription('تسجيل نهاية الوردية'))
    .addSubcommand((s) => s.setName('report').setDescription('تقرير ساعات الطاقم')
      .addIntegerOption((o) => o.setName('days').setDescription('عدد الأيام (الافتراضي 7)').setMinValue(1).setMaxValue(90))),
  cooldown: 5,

  async execute(interaction) {
    const g = interaction.guildId;
    if (!staff.attendanceConfig(g).enabled) return reply.fail(interaction, 'attendance.disabled');
    if (!staff.isStaffMember(interaction.member)) return reply.fail(interaction, 'attendance.staffOnly');
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;

    if (sub === 'in') {
      const row = staff.clockIn(g, userId); // UserError attendance.alreadyIn via global handler
      await staff.logAttendance(interaction.guild, userId, 'in', row);
      return reply.ok(interaction, 'attendance.clockedIn', { time: `<t:${Math.floor(row.clock_in / 1000)}:t>` }, true);
    }
    if (sub === 'out') {
      const row = staff.clockOut(g, userId); // UserError attendance.notIn via global handler
      await staff.logAttendance(interaction.guild, userId, 'out', row);
      return reply.ok(interaction, 'attendance.clockedOut', { duration: staff.formatHours(row.durationMs) }, true);
    }
    // report
    const days = interaction.options.getInteger('days') || 7;
    const rows = staff.shiftReport(g, days);
    const lines = rows.map((r) => t(g, 'attendance.reportLine', { user: `<@${r.userId}>`, hours: r.hours, shifts: r.shifts }));
    const e = embeds.base(g).setTitle(t(g, 'attendance.reportTitle', { days }))
      .setDescription(lines.length ? truncate(lines.join('\n'), 4000) : t(g, 'attendance.reportEmpty'));
    return reply.embed(interaction, e, true);
  },
};
