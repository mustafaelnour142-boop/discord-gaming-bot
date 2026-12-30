'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const community = require('../../systems/communityPlus');
const settings = require('../../db/repositories/settings');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { num } = require('../../utils/helpers');

const LABELS = { activity: '👥 نشاط الأعضاء', messages: '💬 الرسائل', voice: '🔊 الصوت', online: '🟢 الأونلاين', support: '🎫 الدعم' };

/** Server analytics + health score, last 7 days (ZMN). */
module.exports = {
  data: new SlashCommandBuilder().setName('analytics').setDescription('تحليلات السيرفر وصحة المجتمع (آخر ٧ أيام)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin', cooldown: 15,
  async execute(interaction) {
    const g = interaction.guildId;
    if (settings.get(g).analytics?.enabled === false) {
      return reply.embed(interaction, embeds.warning(g, 'التحليلات معطّلة في هذا السيرفر.'), true);
    }
    const a = community.guildAnalytics(interaction.guild);
    const { health } = a;
    const breakdown = Object.entries(health.breakdown)
      .map(([k, p]) => `${LABELS[k]}: \`${embeds.bar(p.points, p.max)}\` ${p.points}/${p.max}`)
      .join('\n');
    const e = embeds.base(g)
      .setTitle(`📊 تحليلات ${interaction.guild.name}`)
      .setDescription(`**صحة السيرفر: ${health.score}/100 — ${health.grade}**\n${breakdown}`)
      .addFields(
        { name: '👥 الأعضاء', value: num(a.members), inline: true },
        { name: '🟢 أونلاين الآن', value: num(a.online), inline: true },
        { name: '✨ نشطون (٧ أيام)', value: num(a.active7d), inline: true },
        { name: '💬 رسائل (٧ أيام)', value: num(a.messages7d), inline: true },
        { name: '🔊 دقائق صوت (٧ أيام)', value: num(a.voiceMinutes7d), inline: true },
        { name: '🗂️ مسجلون في البوت', value: num(a.registeredMembers), inline: true },
        { name: '🎫 تذاكر مفتوحة', value: num(a.openTickets), inline: true },
        { name: '🚩 بلاغات معلّقة', value: num(a.openReports), inline: true },
      )
      .setFooter({ text: `منذ ${a.since}` });
    return reply.embed(interaction, e, true);
  },
};
