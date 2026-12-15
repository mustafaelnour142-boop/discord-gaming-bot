'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const efhub = require('../../systems/efhub');
const settings = require('../../db/repositories/settings');
const repo = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** eFHUB link (staff configuration only; members just use the buttons of the pinned panel and the automatic posts). */
module.exports = {
  data: new SlashCommandBuilder().setName('efhub').setDescription('ربط eFHUB 🌐: نشر الباكجات والمقالات الجديدة تلقائيًا في قناة eFootball (للإدارة)')
    .addSubcommand((s) => s.setName('setup').setDescription('حدّد القناة وانشر اللوحة المثبّتة بأزرار الروابط')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة eFootball').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addBooleanOption((o) => o.setName('enabled').setDescription('تشغيل أو إيقاف النشر التلقائي')))
    .addSubcommand((s) => s.setName('panel').setDescription('حدّث اللوحة المثبّتة'))
    .addSubcommand((s) => s.setName('check').setDescription('افحص eFHUB الحين وانشر الجديد'))
    .addSubcommand((s) => s.setName('status').setDescription('الإعدادات الحالية وآخر ما نُشر')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    if (!efhub.isStaff(interaction.member)) throw new UserError('efhub.staffOnly');
    const sub = interaction.options.getSubcommand();
    const cfg = () => settings.get(g).efhub;
    await interaction.deferReply({ flags: reply.Ephemeral });
    if (sub === 'setup') {
      const channel = interaction.options.getChannel('channel');
      await efhub.setup(interaction.guild, channel, { enabled: interaction.options.getBoolean('enabled') });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'efhub.setupDone', { channel: '<#' + channel.id + '>' }))] });
    }
    if (!cfg().channelId) throw new UserError('efhub.notConfigured');
    if (sub === 'panel') {
      const result = await efhub.ensurePanel(interaction.guild, { force: true });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'efhub.panelDone', { result }))] });
    }
    if (sub === 'check') {
      const r = await efhub.poll({ guilds: { cache: new Map([[g, interaction.guild]]) } }, { force: true });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, r.errors.length ? 'efhub.checkDoneErrors' : 'efhub.checkDone', { n: r.posted, sources: r.errors.map((x) => x.source).join(', ') }))] });
    }
    const s = cfg(); const latest = repo.efhub.latest(g, 5);
    const e = embeds.base(g).setTitle(t(g, 'efhub.statusTitle')).addFields(
      { name: t(g, 'efhub.statusChannel'), value: s.channelId ? '<#' + s.channelId + '>' : '—', inline: true },
      { name: t(g, 'efhub.statusEnabled'), value: s.enabled !== false ? '✅' : '⛔', inline: true },
      { name: t(g, 'efhub.statusPanel'), value: s.panelMessageId ? 'https://discord.com/channels/' + g + '/' + (s.panelChannelId || s.channelId) + '/' + s.panelMessageId : '—', inline: false },
      { name: t(g, 'efhub.statusKinds'), value: 'packs: ' + (s.packs !== false ? '✅' : '⛔') + ' • articles: ' + (s.articles !== false ? '✅' : '⛔'), inline: false },
      { name: t(g, 'efhub.statusLatest'), value: latest.length ? latest.map((r) => (r.kind === 'pack' ? '📦' : '📰') + ' [' + (r.title || r.slug).slice(0, 80) + '](' + (r.url || efhub.SITE) + ') — <t:' + Math.floor(r.created_at / 1000) + ':R>').join('\n') : t(g, 'efhub.statusNone'), inline: false },
    );
    return interaction.editReply({ embeds: [e] });
  },
};
