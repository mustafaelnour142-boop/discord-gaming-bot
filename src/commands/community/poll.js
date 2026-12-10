'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { polls } = require('../../db/repositories');
const pollSys = require('../../systems/polls');
const reply = require('../../utils/reply');
const { parseDuration } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
const perms = require('../../utils/permissions');

/** Advanced polls (feature 33). */
module.exports = {
  data: new SlashCommandBuilder().setName('poll').setDescription('اقتراعات متقدمة')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء اقتراع')
      .addStringOption((o) => o.setName('question').setDescription('السؤال').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('options').setDescription('الخيارات مفصولة بـ | (2-10) مثال: فورت نايت | FC | GTA 6').setRequired(true).setMaxLength(1000))
      .addStringOption((o) => o.setName('duration').setDescription('المدة مثل 1h (فارغ = بدون نهاية)'))
      .addBooleanOption((o) => o.setName('multiple').setDescription('السماح بأكثر من خيار'))
      .addBooleanOption((o) => o.setName('hidden').setDescription('إخفاء النتائج حتى النهاية'))
      .addRoleOption((o) => o.setName('role').setDescription('التصويت لرتبة معينة فقط')))
    .addSubcommand((s) => s.setName('end').setDescription('إنهاء اقتراع').addIntegerOption((o) => o.setName('id').setDescription('رقم الاقتراع').setRequired(true))),
  cooldown: 15,
  async execute(interaction, client) {
    const g = interaction.guildId;
    if (interaction.options.getSubcommand() === 'end') {
      const p = polls.get(interaction.options.getInteger('id'));
      if (!p || p.guild_id !== g) throw new UserError('polls.notFound');
      if (p.author_id !== interaction.user.id && !perms.hasLevel(interaction.member, 'mod')) throw new UserError('polls.onlyAuthor');
      await pollSys.end(client, p.id);
      return reply.ok(interaction, 'polls.ended', {}, true);
    }
    const options = interaction.options.getString('options').split('|').map((o) => o.trim()).filter(Boolean).map((o) => o.slice(0, 80));
    if (options.length < 2 || options.length > 10) throw new UserError('polls.invalidOptions');
    const durStr = interaction.options.getString('duration');
    const dur = durStr ? parseDuration(durStr) : null;
    if (durStr && (!dur || dur < 60_000)) throw new UserError('errors.invalidDuration');
    const id = polls.create({ guildId: g, channelId: interaction.channelId, question: interaction.options.getString('question'), options, multiple: interaction.options.getBoolean('multiple'),
      anonymous: interaction.options.getBoolean('hidden'), roleId: interaction.options.getRole('role')?.id, endsAt: dur ? Date.now() + dur : null, authorId: interaction.user.id });
    const msg = await interaction.reply({ ...pollSys.render(g, polls.get(id)), withResponse: true });
    polls.setMessage(id, msg.resource?.message?.id || (await interaction.fetchReply()).id);
  },
};
