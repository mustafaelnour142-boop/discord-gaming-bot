'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { autopin } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** Auto-pin rules (feature 32). */
module.exports = {
  data: new SlashCommandBuilder().setName('autopin').setDescription('تثبيت الرسائل المهمة تلقائياً')
    .addSubcommand((s) => s.setName('keyword').setDescription('تثبيت أي رسالة تحتوي كلمة').addStringOption((o) => o.setName('keyword').setDescription('الكلمة').setRequired(true)).addChannelOption((o) => o.setName('channel').setDescription('قناة محددة (فارغ = الكل)').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('role').setDescription('تثبيت رسائل أصحاب رتبة في قناة').addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true)).addChannelOption((o) => o.setName('channel').setDescription('القناة').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('reactions').setDescription('تثبيت عند وصول تفاعلات 📌 لعدد معين').addIntegerOption((o) => o.setName('count').setDescription('العدد').setRequired(true).setMinValue(1).setMaxValue(50)).addChannelOption((o) => o.setName('channel').setDescription('القناة (فارغ = الكل)').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('pin').setDescription('تثبيت رسالة الآن').addStringOption((o) => o.setName('message_id').setDescription('ID الرسالة في هذه القناة').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('القواعد الحالية'))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف قاعدة').addIntegerOption((o) => o.setName('id').setDescription('رقم القاعدة').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  permission: 'mod', botPermissions: [PermissionFlagsBits.ManageMessages],
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const ch = interaction.options.getChannel('channel');
    if (sub === 'keyword') { const id = autopin.add(g, ch?.id || null, 'keyword', interaction.options.getString('keyword'), interaction.user.id); return reply.ok(interaction, 'autopin.added', { id }); }
    if (sub === 'role') { const id = autopin.add(g, ch.id, 'role', interaction.options.getRole('role').id, interaction.user.id); return reply.ok(interaction, 'autopin.added', { id }); }
    if (sub === 'reactions') { const id = autopin.add(g, ch?.id || null, 'reaction', String(interaction.options.getInteger('count')), interaction.user.id); return reply.ok(interaction, 'autopin.added', { id }); }
    if (sub === 'pin') {
      const msg = await interaction.channel.messages.fetch(interaction.options.getString('message_id')).catch(() => null);
      if (!msg) throw new UserError('autopin.messageNotFound');
      await msg.pin(); return reply.ok(interaction, 'autopin.pinned', {}, true);
    }
    if (sub === 'remove') { if (!autopin.remove(g, interaction.options.getInteger('id'))) throw new UserError('autopin.notFound'); return reply.ok(interaction, 'autopin.removed'); }
    const rules = autopin.list(g);
    const fmt = (r) => `\`#${r.id}\` ${r.type === 'keyword' ? `🔤 "${r.value}"` : r.type === 'role' ? `👤 <@&${r.value}>` : `📌 ×${r.value}`} — ${r.channel_id ? `<#${r.channel_id}>` : t(g, 'autopin.allChannels')}`;
    return reply.embed(interaction, embeds.info(g, rules.map(fmt).join('\n') || t(g, 'autopin.none')).setTitle(t(g, 'autopin.listTitle')), true);
  },
};
