'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const ef = require('../../systems/efootball');
const { efootball: repo } = require('../../db/repositories');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const games = require('../../config/games');

const STAFF_SUBS = new Set(['setup', 'remove', 'unlink', 'relink']);

/** eFootball server ranking: link account → submit screenshot → staff review → leaderboard + King role. */
module.exports = {
  data: new SlashCommandBuilder().setName('efootball').setDescription('تصنيف eFootball للسيرفر: ربط حسابك، إرسال صورة الديفيجن، والمتصدرين')
    .addSubcommand((s) => s.setName('link').setDescription('اربط اسمك ومعرّفك (ID) في eFootball بحسابك (مرة واحدة)')
      .addStringOption((o) => o.setName('name').setDescription('اسمك داخل اللعبة').setRequired(true).setMinLength(2).setMaxLength(40))
      .addStringOption((o) => o.setName('id').setDescription('معرّف eFootball (User ID)').setRequired(true).setMinLength(6).setMaxLength(30)))
    .addSubcommand((s) => s.setName('submit').setDescription('أرسل صورة ديفيجنك ونقاطك للمراجعة')
      .addIntegerOption((o) => o.setName('division').setDescription('الديفيجن (1 = الأفضل … 10)').setRequired(true).setMinValue(1).setMaxValue(10))
      .addIntegerOption((o) => o.setName('points').setDescription('نقاطك في الديفيجن').setRequired(true).setMinValue(0).setMaxValue(1000000))
      .addAttachmentOption((o) => o.setName('screenshot').setDescription('لقطة شاشة تُظهر اسمك ومعرّفك والديفيجن والنقاط').setRequired(true)))
    .addSubcommand((s) => s.setName('top').setDescription('أفضل 10 لاعبين في السيرفر'))
    .addSubcommand((s) => s.setName('rank').setDescription('تصنيفك أو تصنيف لاعب').addUserOption((o) => o.setName('user').setDescription('اللاعب')))
    .addSubcommand((s) => s.setName('setup').setDescription('إعداد التصنيف (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة لوحة المتصدرين').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('review').setDescription('قناة مراجعة الطاقم').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addRoleOption((o) => o.setName('role').setDescription('رتبة الملك للمتصدر (فارغ = إنشاء 👑 eFootball King)'))
      .addRoleOption((o) => o.setName('staff_role').setDescription('رتبة طاقم إضافية تقدر تقبل/ترفض')))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف لاعب من التصنيف (للإدارة)').addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true)))
    .addSubcommand((s) => s.setName('unlink').setDescription('فك ربط حساب eFootball عن لاعب (للإدارة)').addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true)))
    .addSubcommand((s) => s.setName('relink').setDescription('ربط/تغيير حساب eFootball للاعب (للإدارة)')
      .addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true))
      .addStringOption((o) => o.setName('name').setDescription('الاسم داخل اللعبة').setRequired(true).setMinLength(2).setMaxLength(40))
      .addStringOption((o) => o.setName('id').setDescription('معرّف eFootball').setRequired(true).setMinLength(6).setMaxLength(30))),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (STAFF_SUBS.has(sub) && !ef.isStaff(interaction.member)) throw new UserError('efootball.staffOnly');
    const gameColor = games.get('efootball').color;

    if (sub === 'link') {
      const link = ef.linkAccount(g, interaction.user.id, interaction.options.getString('name'), interaction.options.getString('id'));
      return reply.ok(interaction, 'efootball.linked', { name: link.name, id: link.id }, true);
    }
    if (sub === 'submit') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const id = await ef.submit(interaction, { division: interaction.options.getInteger('division'), points: interaction.options.getInteger('points'), attachment: interaction.options.getAttachment('screenshot') });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'efootball.submitted', { id }))] });
    }
    if (sub === 'top') return reply.embed(interaction, ef.leaderboardEmbed(g, repo.ranks(g), { limit: 10 }));
    if (sub === 'rank') {
      const user = interaction.options.getUser('user') || interaction.user;
      const row = repo.getRank(g, user.id);
      const link = repo.getLink(g, user.id);
      if (!row) throw new UserError(user.id === interaction.user.id ? 'efootball.noRankSelf' : 'efootball.noRankOther', { user: `<@${user.id}>` });
      const all = repo.ranks(g);
      const pos = ef.positionOf(all, user.id);
      const e = embeds.base(g).setColor(gameColor).setTitle(t(g, 'efootball.rankTitle', { user: user.username })).setThumbnail(user.displayAvatarURL({ size: 128 }))
        .addFields(
          { name: t(g, 'efootball.position'), value: `**#${pos}** / ${all.length}`, inline: true },
          { name: t(g, 'efootball.division'), value: t(g, 'efootball.divisionN', { n: row.division }), inline: true },
          { name: t(g, 'efootball.points'), value: row.points.toLocaleString('en-US'), inline: true },
          { name: t(g, 'efootball.verified'), value: `<t:${Math.floor(row.approved_at / 1000)}:D>`, inline: true },
        );
      if (link) e.addFields({ name: t(g, 'efootball.linkedIdentity'), value: `👤 ${link.ingame_name} • 🆔 \`${link.ingame_id}\``, inline: true });
      if (pos === 1) e.setDescription(t(g, 'efootball.kingLine'));
      return reply.embed(interaction, e);
    }
    if (sub === 'setup') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const { role, king } = await ef.setup(interaction.guild, {
        leaderboardChannel: interaction.options.getChannel('channel'), reviewChannel: interaction.options.getChannel('review'),
        kingRole: interaction.options.getRole('role'), staffRole: interaction.options.getRole('staff_role'),
      });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'efootball.setupDone', {
        board: `<#${interaction.options.getChannel('channel').id}>`, review: `<#${interaction.options.getChannel('review').id}>`, role: `<@&${role.id}>`,
        warn: king.problem ? `\n⚠️ ${t(g, `levels.problemShort.${king.problem}`)}` : '' }))] });
    }
    if (sub === 'remove') {
      const user = interaction.options.getUser('user');
      if (!repo.removeRank(g, user.id)) throw new UserError('efootball.noRankOther', { user: `<@${user.id}>` });
      await interaction.deferReply({ flags: reply.Ephemeral });
      await ef.afterChange(interaction.guild);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'efootball.removed', { user: `<@${user.id}>` }))] });
    }
    if (sub === 'unlink') {
      const user = interaction.options.getUser('user');
      if (!repo.removeLink(g, user.id)) throw new UserError('efootball.notLinked', { user: `<@${user.id}>` });
      return reply.ok(interaction, 'efootball.unlinked', { user: `<@${user.id}>` }, true);
    }
    // relink
    const user = interaction.options.getUser('user');
    const link = ef.linkAccount(g, user.id, interaction.options.getString('name'), interaction.options.getString('id'), { by: interaction.user.id, force: true });
    return reply.ok(interaction, 'efootball.relinked', { user: `<@${user.id}>`, name: link.name, id: link.id }, true);
  },
};
