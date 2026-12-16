'use strict';
const { SlashCommandBuilder, ChannelType, MessageFlags } = require('discord.js');
const settings = require('../../db/repositories/settings');
const media = require('../../systems/aimedia');
const perms = require('../../utils/permissions');

/** AI drawing + the AI media button panel (draw / analyse a clip / analyse an image). Members mostly use the panel buttons. */
module.exports = {
  data: new SlashCommandBuilder().setName('draw').setDescription('🎨 ارسم صورة بالذكاء من وصفك + لوحة أزرار ميزات الذكاء')
    .addSubcommand((s) => s.setName('image').setDescription('ارسم صورة من وصف')
      .addStringOption((o) => o.setName('prompt').setDescription('وصف الصورة').setRequired(true).setMinLength(3).setMaxLength(600)))
    .addSubcommand((s) => s.setName('panel').setDescription('انشر لوحة أزرار ميزات الذكاء (رسم، تحليل كليب، تحليل صورة) وثبّتها (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('القناة (الافتراضي: قناة الذكاء)').addChannelTypes(ChannelType.GuildText))),
  subPermissions: { panel: 'mod' },
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand();
    if (sub === 'image') return media.replyDraw(interaction, interaction.options.getString('prompt'));
    if (!perms.hasLevel(interaction.member, 'mod')) return interaction.reply({ content: '⛔ للإدارة فقط.', flags: MessageFlags.Ephemeral });
    const s = settings.get(g);
    const channel = interaction.options.getChannel('channel') || (s.fnai?.channelId && interaction.guild.channels.cache.get(s.fnai.channelId)) || interaction.channel;
    const msg = await channel.send(media.panelPayload(s.fnai?.channelId));
    await msg.pin().catch(() => {});
    settings.set(g, 'aimedia.panelChannelId', channel.id); settings.set(g, 'aimedia.panelMessageId', msg.id);
    return interaction.reply({ content: '✅ نشرت لوحة ميزات الذكاء في <#' + channel.id + '> وثبّتها.', flags: MessageFlags.Ephemeral });
  },
};
