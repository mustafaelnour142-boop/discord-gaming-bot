'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
/** Voice channel management (feature 14). */
module.exports = {
  data: new SlashCommandBuilder().setName('voice').setDescription('إدارة القنوات الصوتية')
    .addSubcommand((s) => s.setName('lock').setDescription('قفل روم صوتي').addChannelOption((o) => o.setName('channel').setDescription('الروم (افتراضياً رومك الحالي)').addChannelTypes(ChannelType.GuildVoice)))
    .addSubcommand((s) => s.setName('unlock').setDescription('فتح روم صوتي').addChannelOption((o) => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildVoice)))
    .addSubcommand((s) => s.setName('limit').setDescription('تحديد عدد الأعضاء').addIntegerOption((o) => o.setName('limit').setDescription('0 = بلا حد').setRequired(true).setMinValue(0).setMaxValue(99)).addChannelOption((o) => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildVoice)))
    .addSubcommand((s) => s.setName('move').setDescription('نقل عضو إلى روم').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addChannelOption((o) => o.setName('to').setDescription('إلى').setRequired(true).addChannelTypes(ChannelType.GuildVoice)))
    .addSubcommand((s) => s.setName('moveall').setDescription('نقل كل أعضاء روم إلى روم آخر').addChannelOption((o) => o.setName('from').setDescription('من').setRequired(true).addChannelTypes(ChannelType.GuildVoice)).addChannelOption((o) => o.setName('to').setDescription('إلى').setRequired(true).addChannelTypes(ChannelType.GuildVoice)))
    .addSubcommand((s) => s.setName('disconnect').setDescription('فصل عضو من الصوت').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('rename').setDescription('تغيير اسم روم صوتي').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(90)).addChannelOption((o) => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildVoice)))
    .setDefaultMemberPermissions(PermissionFlagsBits.MoveMembers),
  permission: 'mod', botPermissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers],
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const pickChannel = () => { const c = interaction.options.getChannel('channel') || interaction.member.voice.channel; if (!c) throw new UserError('voice.noChannel'); return c; };
    if (sub === 'lock' || sub === 'unlock') {
      const ch = pickChannel();
      await ch.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: sub === 'lock' ? false : null });
      return reply.ok(interaction, sub === 'lock' ? 'voice.locked' : 'voice.unlocked', { channel: `<#${ch.id}>` });
    }
    if (sub === 'limit') { const ch = pickChannel(); const n = interaction.options.getInteger('limit'); await ch.setUserLimit(n); return reply.ok(interaction, 'voice.limited', { channel: `<#${ch.id}>`, n: n || '∞' }); }
    if (sub === 'rename') { const ch = pickChannel(); await ch.setName(interaction.options.getString('name')); return reply.ok(interaction, 'voice.renamed', { channel: `<#${ch.id}>` }); }
    if (sub === 'move' || sub === 'disconnect') {
      const member = await interaction.guild.members.fetch(interaction.options.getUser('user').id).catch(() => null);
      if (!member?.voice.channel) throw new UserError('voice.userNotInVoice');
      const to = sub === 'move' ? interaction.options.getChannel('to') : null;
      await member.voice.setChannel(to);
      return reply.ok(interaction, sub === 'move' ? 'voice.moved' : 'voice.disconnected', { user: `<@${member.id}>`, channel: to ? `<#${to.id}>` : '' });
    }
    if (sub === 'moveall') {
      const from = interaction.options.getChannel('from'); const to = interaction.options.getChannel('to');
      let n = 0; for (const m of from.members.values()) { await m.voice.setChannel(to).catch(() => {}); n++; }
      return reply.ok(interaction, 'voice.movedAll', { n, channel: `<#${to.id}>` });
    }
  },
};
