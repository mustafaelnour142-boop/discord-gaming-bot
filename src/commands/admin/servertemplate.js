'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const community = require('../../systems/communityPlus');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
const { cid } = require('../../utils/helpers');
const perms = require('../../utils/permissions');

const pending = new Map(); // token -> {guildId, templateId, userId, expires}

/**
 * Server-structure templates (ZMN): snapshot THIS guild's roles/channels and
 * restore the missing parts later. Restore is add-only — it never deletes,
 * renames or moves anything — and needs a button confirmation.
 */
module.exports = {
  data: new SlashCommandBuilder().setName('server-template').setDescription('قوالب بنية السيرفر (حفظ/استعادة الرتب والقنوات)')
    .addSubcommand((s) => s.setName('save').setDescription('حفظ بنية السيرفر الحالية كقالب')
      .addStringOption((o) => o.setName('name').setDescription('اسم القالب').setRequired(true).setMaxLength(100)))
    .addSubcommand((s) => s.setName('list').setDescription('القوالب المحفوظة'))
    .addSubcommand((s) => s.setName('restore').setDescription('استعادة قالب (إنشاء الناقص فقط، بدون حذف أي شيء)')
      .addStringOption((o) => o.setName('template').setDescription('اسم القالب أو رقمه').setRequired(true))
      .addBooleanOption((o) => o.setName('dry_run').setDescription('معاينة فقط: ماذا سيُنشأ، بدون تنفيذ')))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin', cooldown: 15, customIdPrefix: 'zmntemplate',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'save') {
      const saved = community.saveTemplate(interaction.guild, interaction.options.getString('name'), interaction.user.id);
      return reply.embed(interaction, embeds.success(g,
        `تم حفظ القالب **${saved.name}** (#${saved.id}) — ${saved.roles} رتبة و${saved.channels} قناة.`), true);
    }
    if (sub === 'list') {
      const list = community.listTemplates(g);
      const text = list.map((t) => `• **${t.name}** (#${t.id}) — ${t.roles} رتبة، ${t.channels} قناة`).join('\n');
      return reply.embed(interaction, embeds.info(g, text || 'لا توجد قوالب محفوظة بعد. احفظ واحدًا بـ `/server-template save`.').setTitle('🧩 قوالب بنية السيرفر'), true);
    }
    // restore: preview the add-only plan, then confirm with a button.
    const tpl = community.getTemplate(g, interaction.options.getString('template').trim());
    if (!tpl?.data) throw new UserError('zmn.templateNotFound');
    const plan = await community.restoreTemplate(interaction.guild, tpl.data, { dryRun: true });
    const preview = [
      `القالب: **${tpl.name}** (#${tpl.id})`,
      `سيُنشأ: ${plan.rolesToCreate.length} رتبة و${plan.channelsToCreate.length} قناة`,
      `موجود أصلًا (لن يُمسّ): ${plan.rolesSkipped} رتبة و${plan.channelsSkipped} قناة`,
      plan.rolesToCreate.length ? `رتب جديدة: ${plan.rolesToCreate.map((r) => r.name).join('، ').slice(0, 500)}` : null,
      plan.channelsToCreate.length ? `قنوات جديدة: ${plan.channelsToCreate.map((c) => c.name).join('، ').slice(0, 500)}` : null,
      'الاستعادة إضافية فقط: لا حذف ولا إعادة تسمية ولا نقل لأي شيء موجود.',
    ].filter(Boolean).join('\n');
    if (interaction.options.getBoolean('dry_run')) {
      return reply.embed(interaction, embeds.info(g, preview).setTitle('👀 معاينة الاستعادة'), true);
    }
    if (!plan.rolesToCreate.length && !plan.channelsToCreate.length) {
      return reply.embed(interaction, embeds.info(g, `${preview}\n\n✅ لا شيء ناقص — البنية مطابقة للقالب.`), true);
    }
    const token = Math.random().toString(36).slice(2, 10);
    pending.set(token, { guildId: g, templateId: tpl.id, userId: interaction.user.id, expires: Date.now() + 120_000 });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(cid('zmntemplate', 'confirm', token)).setLabel('تأكيد الاستعادة').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(cid('zmntemplate', 'cancel', token)).setLabel('إلغاء').setStyle(ButtonStyle.Secondary));
    return interaction.reply({ embeds: [embeds.warning(g, preview).setTitle('⚠️ تأكيد استعادة القالب')], components: [row], flags: MessageFlags.Ephemeral });
  },
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const p = pending.get(args[0]);
    pending.delete(args[0]);
    if (!p || p.guildId !== g || p.expires < Date.now() || p.userId !== interaction.user.id || !perms.hasLevel(interaction.member, 'admin')) {
      return interaction.update({ embeds: [embeds.error(g, 'انتهت صلاحية التأكيد — شغّل الأمر من جديد.')], components: [] });
    }
    if (action === 'cancel') return interaction.update({ embeds: [embeds.info(g, 'تم الإلغاء.')], components: [] });
    const tpl = community.getTemplate(g, p.templateId);
    if (!tpl?.data) return interaction.update({ embeds: [embeds.error(g, 'القالب لم يعد موجودًا.')], components: [] });
    await interaction.deferUpdate();
    const report = await community.restoreTemplate(interaction.guild, tpl.data);
    const lines = [
      `✅ تمت استعادة **${tpl.name}**`,
      `أُنشئ: ${report.createdRoles.length} رتبة و${report.createdChannels.length} قناة`,
      `كان موجودًا: ${report.rolesSkipped} رتبة و${report.channelsSkipped} قناة`,
    ];
    if (report.errors.length) lines.push(`⚠️ تعذّر إنشاء ${report.errors.length}: ${report.errors.map((e) => e.name).join('، ').slice(0, 400)}`);
    return interaction.editReply({ embeds: [embeds.success(g, lines.join('\n'))], components: [] });
  },
};
