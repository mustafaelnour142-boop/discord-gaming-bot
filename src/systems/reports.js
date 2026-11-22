'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const { moderation } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const perms = require('../utils/permissions');

/** Player reports with staff review (feature 26). */
function reviewRow(guildId, id, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('report', 'warn', id)).setLabel(t(guildId, 'reports.actionWarn')).setEmoji('⚠️').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(cid('report', 'timeout', id)).setLabel(t(guildId, 'reports.actionTimeout')).setEmoji('⏳').setStyle(ButtonStyle.Danger).setDisabled(disabled),
    new ButtonBuilder().setCustomId(cid('report', 'dismiss', id)).setLabel(t(guildId, 'reports.actionDismiss')).setEmoji('✖️').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  );
}

async function submit(interaction, target, reason, evidence) {
  const g = interaction.guildId;
  const s = settings.get(g);
  const channelId = s.channels.reports || s.channels.modLogs || s.channels.logs;
  const channel = channelId && interaction.guild.channels.cache.get(channelId);
  if (!channel) throw new (require('../utils/errors').UserError)('reports.noChannel');
  if (moderation.recentReportBy(g, interaction.user.id, target.id, Date.now() - 3600_000)) throw new (require('../utils/errors').UserError)('reports.duplicate');
  const id = moderation.addReport({ guildId: g, reporterId: interaction.user.id, targetId: target.id, reason, evidence });
  const e = embeds.base(g, 'warning').setTitle(t(g, 'reports.newTitle', { id }))
    .addFields(
      { name: t(g, 'reports.reported'), value: `<@${target.id}> (${target.id})`, inline: true },
      { name: t(g, 'reports.reporter'), value: `<@${interaction.user.id}>`, inline: true },
      { name: t(g, 'common.reason'), value: reason },
      { name: t(g, 'reports.evidence'), value: evidence || '—' },
      { name: t(g, 'reports.previousWarns'), value: String(moderation.countWarns(g, target.id)), inline: true },
    ).setThumbnail(target.displayAvatarURL());
  const msg = await channel.send({ embeds: [e], components: [reviewRow(g, id)] });
  moderation.updateReport(id, { channel_id: channel.id, message_id: msg.id });
  return id;
}

module.exports = {
  customIdPrefix: 'report', submit, reviewRow,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    if (!perms.hasLevel(interaction.member, 'mod')) return interaction.reply({ embeds: [embeds.error(g, t(g, 'errors.noPermission', { level: t(g, 'permissions.levels.mod') }))], flags: MessageFlags.Ephemeral });
    const report = moderation.getReport(Number(args[0]));
    if (!report || report.status !== 'pending') return interaction.reply({ embeds: [embeds.error(g, t(g, 'reports.alreadyHandled'))], flags: MessageFlags.Ephemeral });
    const target = await interaction.guild.members.fetch(report.target_id).catch(() => null);
    let status = 'dismissed';
    if (action === 'warn') { moderation.addWarn(g, report.target_id, interaction.user.id, `Report #${report.id}: ${report.reason}`); status = 'warned'; }
    if (action === 'timeout') {
      if (target?.moderatable) await target.timeout(30 * 60_000, `Report #${report.id}`).catch(() => {});
      moderation.addCase(g, 'timeout', report.target_id, interaction.user.id, `Report #${report.id}`, 30 * 60_000);
      status = 'timed_out';
    }
    moderation.updateReport(report.id, { status, handled_by: interaction.user.id, handled_at: Date.now() });
    const e = embeds.base(g, status === 'dismissed' ? 'info' : 'success').setDescription(t(g, 'reports.handled', { id: report.id, status: t(g, `reports.status.${status}`), mod: `<@${interaction.user.id}>` }));
    await interaction.update({ embeds: [...interaction.message.embeds, e], components: [reviewRow(g, report.id, true)] });
    const reporter = await interaction.client.users.fetch(report.reporter_id).catch(() => null);
    await reporter?.send({ embeds: [embeds.info(g, t(g, 'reports.dmReporter', { id: report.id, server: interaction.guild.name, status: t(g, `reports.status.${status}`) }))] }).catch(() => {});
  },
};
