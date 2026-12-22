'use strict';
const { SlashCommandBuilder } = require('discord.js');

/** AI admin assistant: staff describe a moderation action in natural language, the bot executes it (ban/kick need confirmation). */
module.exports = {
  data: new SlashCommandBuilder().setName('ai-admin').setDescription('مساعد الإدارة: نفّذ إجراءً بالكلام الطبيعي (للإدارة فقط)')
    .addStringOption((o) => o.setName('command').setDescription('مثال: اعطِ باند لـ @فلان بسبب السب / تايم أوت @فلان 10 دقائق').setRequired(true).setMaxLength(600)),
  permission: 'mod',
  async execute(interaction) {
    const text = interaction.options.getString('command');
    await interaction.deferReply();
    const reply = (content, components) => interaction.editReply({ content, components: components || [], allowedMentions: { parse: [] } });
    await require('../../systems/aiadmin').handle({
      guild: interaction.guild, channel: interaction.channel, invoker: interaction.member, text,
      mentionedIds: [...text.matchAll(/<@!?(\d{17,20})>/g)].map((m) => m[1]),
      mentionedRoleIds: [...text.matchAll(/<@&(\d{17,20})>/g)].map((m) => m[1]),
      reply,
    });
  },
};
