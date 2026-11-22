'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { members } = require('../../db/repositories');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

/** Inactive member detection (feature 29). */
module.exports = {
  data: new SlashCommandBuilder().setName('inactive').setDescription('كشف الأعضاء غير النشطين')
    .addSubcommand((s) => s.setName('list').setDescription('قائمة غير النشطين').addIntegerOption((o) => o.setName('days').setDescription('منذ كم يوم (افتراضي من الإعدادات)').setMinValue(1).setMaxValue(365)))
    .addSubcommand((s) => s.setName('mark').setDescription('إعطاء رتبة "غير نشط" لهم الآن (تتطلب /config role inactive)'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  permission: 'mod', cooldown: 30,
  async execute(interaction) {
    const g = interaction.guildId;
    const s = settings.get(g);
    const days = interaction.options.getInteger('days') || s.inactive.days;
    await interaction.deferReply({ flags: reply.Ephemeral });
    const since = Date.now() - days * 864e5;
    const rows = new Map(members.inactiveSince(g, since).map((r) => [r.user_id, r]));
    const humans = interaction.guild.members.cache.filter((m) => !m.user.bot);
    // members never seen by the bot are also inactive if they joined before the cutoff
    const list = humans.filter((m) => (rows.has(m.id) || !members.get(g, m.id).last_active) && m.joinedTimestamp < since);
    if (interaction.options.getSubcommand() === 'mark') {
      if (!s.roles.inactive) throw new UserError('inactive.noRole');
      let n = 0; for (const m of list.values()) { if (!m.roles.cache.has(s.roles.inactive)) { await m.roles.add(s.roles.inactive).catch(() => {}); n++; } }
      return reply.ok(interaction, 'inactive.marked', { n });
    }
    const lines = [...list.values()].slice(0, 40).map((m) => { const r = members.get(g, m.id); return `<@${m.id}> — ${r.last_active ? ts(r.last_active, 'R') : t(g, 'inactive.never')}`; });
    return interaction.editReply({ embeds: [embeds.info(g, lines.join('\n') || t(g, 'inactive.none')).setTitle(t(g, 'inactive.title', { n: list.size, days }))] });
  },
};
