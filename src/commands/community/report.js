'use strict';
const { SlashCommandBuilder } = require('discord.js');
const reports = require('../../systems/reports');
const { moderation } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

/** Player reports with admin review (feature 26). */
module.exports = {
  data: new SlashCommandBuilder().setName('report').setDescription('الإبلاغ عن لاعب')
    .addSubcommand((s) => s.setName('user').setDescription('أبلغ عن لاعب للإدارة')
      .addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('السبب').setRequired(true).setMaxLength(500))
      .addAttachmentOption((o) => o.setName('evidence').setDescription('صورة/فيديو إثبات'))
      .addStringOption((o) => o.setName('link').setDescription('رابط إثبات')))
    .addSubcommand((s) => s.setName('pending').setDescription('البلاغات المعلقة (للإدارة)')),
  cooldown: 60, subPermissions: { pending: 'mod' },
  async execute(interaction) {
    const g = interaction.guildId;
    if (interaction.options.getSubcommand() === 'pending') {
      const list = moderation.listReports(g);
      return reply.embed(interaction, embeds.info(g, list.map((r) => `\`#${r.id}\` <@${r.target_id}> ← <@${r.reporter_id}> — ${r.reason.slice(0, 80)} ${ts(r.created_at, 'R')}${r.message_id ? ` [↗](https://discord.com/channels/${g}/${r.channel_id}/${r.message_id})` : ''}`).join('\n') || t(g, 'reports.none')).setTitle(t(g, 'reports.pendingTitle')), true);
    }
    const user = interaction.options.getUser('user');
    if (user.bot || user.id === interaction.user.id) throw new UserError('reports.invalidTarget');
    const evidence = [interaction.options.getAttachment('evidence')?.url, interaction.options.getString('link')].filter(Boolean).join('\n');
    const id = await reports.submit(interaction, user, interaction.options.getString('reason'), evidence);
    return reply.ok(interaction, 'reports.submitted', { id }, true);
  },
};
