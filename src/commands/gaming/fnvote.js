'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const fn = require('../../systems/fnvote');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

const VOTE_CHOICES = [{ name: '🎯 Best Aim', value: 'aim' }, { name: '⚡ Best Edit', value: 'edit' }];
const ALL_CHOICES = [{ name: '🏆 All', value: 'all' }, ...VOTE_CHOICES];
const STAFF_SUBS = new Set(['setup', 'reset']);

/** Fortnite server voting: 🎯 Best Aim and ⚡ Best Edit, live leaderboard + champion roles. */
module.exports = {
  data: new SlashCommandBuilder().setName('fnvote').setDescription('تصويت فورت نايت: أفضل أيم 🎯 وأفضل إيديت ⚡ في السيرفر')
    .addSubcommand((s) => s.setName('vote').setDescription('صوّت لأفضل لاعب (صوت واحد لكل فئة، وتقدر تغيّره)')
      .addStringOption((o) => o.setName('category').setDescription('الفئة').setRequired(true).addChoices(...VOTE_CHOICES))
      .addUserOption((o) => o.setName('player').setDescription('اللاعب اللي تصوّت له').setRequired(true)))
    .addSubcommand((s) => s.setName('top').setDescription('ترتيب التصويت الحالي (أفضل 10)')
      .addStringOption((o) => o.setName('category').setDescription('الفئة (الافتراضي: الكل)').addChoices(...ALL_CHOICES)))
    .addSubcommand((s) => s.setName('status').setDescription('أصواتك وأصوات لاعب وترتيبه')
      .addUserOption((o) => o.setName('user').setDescription('اللاعب (الافتراضي: أنت)')))
    .addSubcommand((s) => s.setName('setup').setDescription('إعداد لوحة التصويت الحية ورتب الأبطال (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة لوحة المتصدرين').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addRoleOption((o) => o.setName('aim_role').setDescription('رتبة أفضل أيم (فارغ = إنشاء 🎯 Fortnite Best Aim)'))
      .addRoleOption((o) => o.setName('edit_role').setDescription('رتبة أفضل إيديت (فارغ = إنشاء ⚡ Fortnite Best Edit)')))
    .addSubcommand((s) => s.setName('reset').setDescription('صفّر الأصوات لجولة جديدة (للإدارة)')
      .addStringOption((o) => o.setName('category').setDescription('الفئة (الافتراضي: الكل)').addChoices(...ALL_CHOICES))),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (STAFF_SUBS.has(sub) && !fn.isStaff(interaction.member)) throw new UserError('fnvote.staffOnly');

    if (sub === 'vote') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const res = await fn.vote(interaction, { category: interaction.options.getString('category'), user: interaction.options.getUser('player') });
      const cat = fn.CATEGORIES[res.category];
      const vars = { emoji: cat.emoji, category: t(g, `fnvote.${res.category}Name`), player: `<@${res.target}>`, previous: res.previous ? `<@${res.previous}>` : '', votes: res.votes, rank: res.rank };
      const key = res.same ? 'fnvote.votedSame' : (res.changed ? 'fnvote.votedChanged' : 'fnvote.voted');
      return interaction.editReply({ embeds: [embeds.success(g, t(g, key, vars))] });
    }
    if (sub === 'top') {
      const ids = fn.categoriesOf(interaction.options.getString('category'));
      return reply.embed(interaction, fn.leaderboardEmbed(g, { categories: ids }));
    }
    if (sub === 'status') return reply.embed(interaction, fn.statusEmbed(g, interaction.options.getUser('user') || interaction.user));
    if (sub === 'setup') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const channel = interaction.options.getChannel('channel');
      const res = await fn.setup(interaction.guild, channel, { aimRole: interaction.options.getRole('aim_role'), editRole: interaction.options.getRole('edit_role') });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'fnvote.setupDone', { channel: `<#${channel.id}>`, aim: `<@&${res.roles.aim.id}>`, edit: `<@&${res.roles.edit.id}>` }))] });
    }
    // reset
    await interaction.deferReply({ flags: reply.Ephemeral });
    const res = await fn.reset(interaction.guild, interaction.options.getString('category'));
    return interaction.editReply({ embeds: [embeds.success(g, t(g, 'fnvote.resetDone', { n: res.deleted }))] });
  },
};
