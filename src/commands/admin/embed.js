'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const community = require('../../systems/communityPlus');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');

/** Pure-ish: "الاسم=القيمة | اسم٢=قيمة٢" -> embed fields (inline with trailing *). */
function parseFields(text) {
  return String(text || '').split('|').map((part) => {
    const i = part.indexOf('=');
    if (i < 0) return null;
    let name = part.slice(0, i).trim();
    const inline = name.endsWith('*');
    if (inline) name = name.slice(0, -1).trim();
    return { name, value: part.slice(i + 1).trim(), inline };
  }).filter((f) => f && f.name && f.value).slice(0, 25);
}

/** Embed builder (ZMN): compose, post and optionally save a named embed. */
module.exports = {
  data: new SlashCommandBuilder().setName('embed').setDescription('منشئ الإمبدات (رسائل منسّقة محفوظة)')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء إمبد ونشره')
      .addStringOption((o) => o.setName('title').setDescription('العنوان').setMaxLength(256))
      .addStringOption((o) => o.setName('description').setDescription('الوصف').setMaxLength(4000))
      .addStringOption((o) => o.setName('color').setDescription('اللون بصيغة #8b5cf6'))
      .addStringOption((o) => o.setName('footer').setDescription('النص السفلي').setMaxLength(2048))
      .addStringOption((o) => o.setName('image').setDescription('رابط صورة كبيرة'))
      .addStringOption((o) => o.setName('thumbnail').setDescription('رابط صورة مصغّرة'))
      .addStringOption((o) => o.setName('fields').setDescription('حقول: الاسم=القيمة | الاسم*=قيمة (النجمة = بجانب غيره)').setMaxLength(3000))
      .addChannelOption((o) => o.setName('channel').setDescription('قناة النشر (الافتراضي: الحالية)'))
      .addStringOption((o) => o.setName('save_as').setDescription('حفظ باسم لاستخدامه لاحقًا').setMaxLength(100)))
    .addSubcommand((s) => s.setName('list').setDescription('الإمبدات المحفوظة'))
    .addSubcommand((s) => s.setName('send').setDescription('نشر إمبد محفوظ')
      .addStringOption((o) => o.setName('name').setDescription('اسم الإمبد أو رقمه').setRequired(true))
      .addChannelOption((o) => o.setName('channel').setDescription('قناة النشر (الافتراضي: الحالية)')))
    .addSubcommand((s) => s.setName('delete').setDescription('حذف إمبد محفوظ')
      .addStringOption((o) => o.setName('name').setDescription('اسم الإمبد أو رقمه').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  permission: 'admin', cooldown: 10,
  parseFields,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const list = community.listEmbeds(g);
      const text = list.map((e) => `• **${e.name}** (#${e.id})${e.data.title ? ` — ${e.data.title}` : ''}`).join('\n');
      return reply.embed(interaction, embeds.info(g, text || 'لا توجد إمبدات محفوظة بعد. أنشئ واحدًا بـ `/embed create`.').setTitle('🖼️ الإمبدات المحفوظة'), true);
    }
    if (sub === 'delete') {
      const name = interaction.options.getString('name').trim();
      if (!community.deleteEmbed(g, name)) throw new UserError('zmn.embedNotFound');
      return reply.embed(interaction, embeds.success(g, `تم حذف الإمبد **${name}**.`), true);
    }
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    if (!channel?.isTextBased()) throw new UserError('zmn.channelNotText');
    if (sub === 'send') {
      const found = community.getEmbed(g, interaction.options.getString('name').trim());
      if (!found) throw new UserError('zmn.embedNotFound');
      await channel.send({ embeds: [community.toEmbed(found.data)], allowedMentions: { parse: [] } });
      return reply.embed(interaction, embeds.success(g, `تم نشر **${found.name}** في <#${channel.id}>.`), true);
    }
    // create
    const data = community.buildEmbedData({
      title: interaction.options.getString('title'),
      description: interaction.options.getString('description'),
      color: interaction.options.getString('color'),
      footer: interaction.options.getString('footer'),
      image: interaction.options.getString('image'),
      thumbnail: interaction.options.getString('thumbnail'),
      fields: parseFields(interaction.options.getString('fields')),
    });
    const message = await channel.send({ embeds: [community.toEmbed(data)], allowedMentions: { parse: [] } });
    const saveAs = interaction.options.getString('save_as');
    let note = `تم نشر الإمبد في <#${channel.id}>.`;
    if (saveAs) {
      const saved = community.saveEmbed(g, saveAs, data, { channelId: channel.id, messageId: message.id });
      note += ` وحُفظ باسم **${saved.name}** (#${saved.id}).`;
    }
    return reply.embed(interaction, embeds.success(g, note), true);
  },
};
