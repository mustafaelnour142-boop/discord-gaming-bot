'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const community = require('../../systems/communityPlus');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');

/** Reaction-role panels (ZMN): members pick roles by reacting. */
module.exports = {
  data: new SlashCommandBuilder().setName('reactionroles').setDescription('لوحات رتب الريأكشن (الأعضاء يختارون رتبهم بالريأكشن)')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء لوحة رتب جديدة')
      .addStringOption((o) => o.setName('title').setDescription('عنوان اللوحة').setRequired(true).setMaxLength(256))
      .addStringOption((o) => o.setName('pairs').setDescription('إيموجي + رتبة، مفصولة بـ | مثال: 🎮 @Fortnite | 🔥 @Active').setRequired(true).setMaxLength(1500))
      .addChannelOption((o) => o.setName('channel').setDescription('القناة (الافتراضي: القناة الحالية)')))
    .addSubcommand((s) => s.setName('list').setDescription('اللوحات الحالية في السيرفر'))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف لوحة (برقم رسالتها من list)')
      .addStringOption((o) => o.setName('message_id').setDescription('رقم رسالة اللوحة').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  permission: 'admin', cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') {
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      if (!channel?.isTextBased()) throw new UserError('zmn.channelNotText');
      const pairs = community.parseReactionPairs(interaction.options.getString('pairs'));
      if (!pairs.length) throw new UserError('zmn.reactionRolesBadPairs');
      await interaction.deferReply({ ephemeral: true });
      const { message, saved, skipped } = await community.createPanel(
        interaction.guild, channel, interaction.options.getString('title'), pairs);
      const lines = [`✅ تم إنشاء اللوحة في <#${channel.id}> (${saved.length} رتبة) — رقم الرسالة: \`${message.id}\``];
      if (skipped.length) lines.push(`⚠️ تم تخطي ${skipped.length}: ${skipped.map((p) => `${p.emoji} (${p.reason})`).join('، ')}`);
      return interaction.editReply({ embeds: [embeds.success(g, lines.join('\n'))] });
    }
    if (sub === 'list') {
      const panels = community.listPanels(g);
      const text = panels.map((p) => `• <#${p.channelId}> — \`${p.messageId}\`\n  ${p.pairs.map((x) => `${/^\d+$/.test(x.emoji) ? `<:e:${x.emoji}>` : x.emoji} <@&${x.roleId}>`).join(' • ')}`).join('\n');
      return reply.embed(interaction, embeds.info(g, text || 'لا توجد لوحات رتب بعد. أنشئ واحدة بـ `/reactionroles create`.').setTitle('🎭 لوحات رتب الريأكشن'), true);
    }
    // remove
    const messageId = interaction.options.getString('message_id').trim();
    const removed = community.removePanel(g, messageId);
    if (!removed) throw new UserError('zmn.reactionRolesPanelNotFound');
    return reply.embed(interaction, embeds.success(g, `تم حذف اللوحة \`${messageId}\` (${removed} رتبة). الرسالة نفسها ما زالت في القناة — احذفها يدويًا إن أردت.`), true);
  },
};
