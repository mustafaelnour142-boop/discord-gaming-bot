'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { backup } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const { cid } = require('../../utils/helpers');
const { ts } = require('../../utils/time');
const perms = require('../../utils/permissions');

const pending = new Map(); // token -> { guildId, data, mode, userId, expires }

/** Backup & restore of settings and data (feature 40). */
module.exports = {
  data: new SlashCommandBuilder().setName('backup').setDescription('نسخ احتياطي واستعادة للإعدادات والبيانات')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء نسخة احتياطية (JSON + نسخة كاملة لقاعدة البيانات)'))
    .addSubcommand((s) => s.setName('list').setDescription('النسخ المحفوظة على السيرفر'))
    .addSubcommand((s) => s.setName('restore').setDescription('استعادة نسخة')
      .addAttachmentOption((o) => o.setName('file').setDescription('ملف JSON للنسخة'))
      .addStringOption((o) => o.setName('name').setDescription('أو اسم ملف من القائمة').setAutocomplete(true))
      .addStringOption((o) => o.setName('mode').setDescription('ماذا تستعيد').addChoices({ name: 'كل البيانات', value: 'full' }, { name: 'الإعدادات والرسائل فقط', value: 'settings' })))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  permission: 'admin', cooldown: 30, customIdPrefix: 'backup',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { jsonFile, dbFile } = await backup.createBackup(g, interaction.user.id);
      const file = new AttachmentBuilder(jsonFile);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'backup.created', { db: dbFile ? '✅' : '—' }))], files: [file] });
    }
    if (sub === 'list') {
      const list = backup.list(g);
      return reply.embed(interaction, embeds.info(g, list.map((b) => `\`${b.file}\` — ${ts(b.created_at, 'f')} — <@${b.created_by}>`).join('\n') || t(g, 'backup.none')).setTitle(t(g, 'backup.listTitle')), true);
    }
    // restore
    let data;
    const att = interaction.options.getAttachment('file');
    const name = interaction.options.getString('name');
    if (att) {
      if (att.size > 25 * 1024 * 1024) throw new UserError('backup.tooLarge');
      const res = await fetch(att.url); data = await res.json().catch(() => null);
    } else if (name) data = backup.readFile(name);
    if (!data || !backup.validate(data)) throw new UserError('backup.invalid');
    if (data.guildId !== g) throw new UserError('backup.otherGuild');
    const token = Math.random().toString(36).slice(2, 10);
    pending.set(token, { guildId: g, data, mode: interaction.options.getString('mode') || 'full', userId: interaction.user.id, expires: Date.now() + 120_000 });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(cid('backup', 'confirm', token)).setLabel(t(g, 'common.confirm')).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(cid('backup', 'cancel', token)).setLabel(t(g, 'common.cancel')).setStyle(ButtonStyle.Secondary));
    return interaction.reply({ embeds: [embeds.warning(g, t(g, 'backup.confirmRestore', { date: data.createdAt }))], components: [row], flags: MessageFlags.Ephemeral });
  },
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const p = pending.get(args[0]);
    pending.delete(args[0]);
    if (!p || p.expires < Date.now() || p.userId !== interaction.user.id || !perms.hasLevel(interaction.member, 'admin')) return interaction.update({ embeds: [embeds.error(g, t(g, 'backup.expired'))], components: [] });
    if (action === 'cancel') return interaction.update({ embeds: [embeds.info(g, t(g, 'common.cancelled'))], components: [] });
    const n = backup.importGuild(g, p.data, { settingsOnly: p.mode === 'settings' });
    return interaction.update({ embeds: [embeds.success(g, t(g, 'backup.restored', { n }))], components: [] });
  },
  async autocomplete(interaction) {
    const q = interaction.options.getFocused().toLowerCase();
    await interaction.respond(backup.list(interaction.guildId).filter((b) => b.file.toLowerCase().includes(q)).slice(0, 25).map((b) => ({ name: b.file.slice(0, 100), value: b.file })));
  },
};
