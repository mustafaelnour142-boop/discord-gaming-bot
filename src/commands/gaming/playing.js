'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const embeds = require('../../utils/embeds');
const { UserError } = require('../../utils/errors');
const reply = require('../../utils/reply');
const settings = require('../../db/repositories/settings');
const sys = require('../../systems/fnplaying');
const kalja = require('../../systems/kalja');

/** Staff setup of the live "who is playing Fortnite" panel (members only use its buttons). */
module.exports = {
  data: new SlashCommandBuilder().setName('playing').setDescription('لوحة «مين يلعب فورتنايت الحين» 🎮 (إعدادات الإدارة)')
    .addSubcommand((s) => s.setName('setup').setDescription('انشر اللوحة وثبّتها في قناة فورتنايت (بدون قناة = قناة فورتنايت المحفوظة)')
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) => s.setName('remove').setDescription('احذف اللوحة وأوقف نشرها'))
    .addSubcommand((s) => s.setName('status').setDescription('حالة اللوحة ووضع الكشف (تلقائي أو يدوي)')),
  cooldown: 5,
  async execute(interaction, client) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand();
    if (!kalja.isAdmin(interaction.member)) throw new UserError('fnshop.staffOnly');
    await interaction.deferReply({ flags: reply.Ephemeral });
    const bot = client || interaction.client;
    if (sub === 'setup') {
      const channel = interaction.options.getChannel('channel') || (settings.get(g).fnpack.channelId && (interaction.guild.channels.cache.get(settings.get(g).fnpack.channelId)));
      if (!channel) throw new UserError('fnshop.notConfigured');
      const r = await sys.setup(interaction.guild, channel, bot);
      if (!r.messageId) throw new UserError('fnshop.postFailed');
      return interaction.editReply({ embeds: [embeds.success(g, 'اللوحة جاهزة في <#' + channel.id + '> وتتحدّث لحالها ✅\n' + (sys.presenceOn(bot) ? 'الكشف التلقائي شغّال.' : 'الكشف التلقائي مطفي (Presence Intent)، فالأعضاء يستخدمون زر «أنا ألعب الحين».'))] });
    }
    if (sub === 'remove') { await sys.remove(interaction.guild); return interaction.editReply({ embeds: [embeds.success(g, 'حذفت اللوحة وأوقفت نشرها 🗑️ (ترجع بـ /playing setup)')] }); }
    const s = settings.get(g).playing; const n = sys.playersOf(interaction.guild, bot).length;
    return interaction.editReply({ embeds: [embeds.info(g, [
      '**القناة:** ' + (s.channelId ? '<#' + s.channelId + '>' : 'غير محددة'),
      '**الحالة:** ' + (s.enabled ? '✅ شغّالة' : '⛔ مطفية'),
      '**الكشف التلقائي (Presence Intent):** ' + (sys.presenceOn(bot) ? '✅ شغّال' : '❌ مطفي — الأزرار اليدوية فقط'),
      '**يلعبون الحين:** ' + n,
    ].join('\n'), '🎮 لوحة اللعب')] });
  },
};
