'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const bd = require('../../systems/birthdays');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

const MONTH_CHOICES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'].map((name, i) => ({ name: `${name} (${i + 1})`, value: i + 1 }));
const STAFF_SUBS = new Set(['set-user', 'remove-user', 'setup']);
const dateOptions = (s) => s
  .addIntegerOption((o) => o.setName('day').setDescription('اليوم (1-31)').setRequired(true).setMinValue(1).setMaxValue(31))
  .addIntegerOption((o) => o.setName('month').setDescription('الشهر').setRequired(true).addChoices(...MONTH_CHOICES))
  .addIntegerOption((o) => o.setName('year').setDescription('سنة الميلاد (اختياري، ما تظهر لأحد)').setMinValue(1900).setMaxValue(2100));

/** أعياد الميلاد: register your birthday, see upcoming ones; the bot congratulates + gives the 🎂 role and a coin gift. */
module.exports = {
  data: new SlashCommandBuilder().setName('birthday').setDescription('أعياد الميلاد 🎂: سجّل تاريخ ميلادك والبوت يهنّيك ويعطيك هدية')
    .addSubcommand((s) => dateOptions(s.setName('set').setDescription('سجّل أو غيّر تاريخ ميلادك')))
    .addSubcommand((s) => s.setName('remove').setDescription('احذف تاريخ ميلادك'))
    .addSubcommand((s) => s.setName('view').setDescription('شوف تاريخ ميلادك أو ميلاد عضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو (الافتراضي: أنت)')))
    .addSubcommand((s) => s.setName('list').setDescription('أقرب أعياد الميلاد القادمة، أو أعياد شهر معيّن')
      .addIntegerOption((o) => o.setName('month').setDescription('اعرض شهر معيّن بدل القادمة').addChoices(...MONTH_CHOICES)))
    .addSubcommand((s) => dateOptions(s.setName('set-user').setDescription('سجّل ميلاد عضو (للإدارة)')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))))
    .addSubcommand((s) => s.setName('remove-user').setDescription('احذف ميلاد عضو (للإدارة)')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('setup').setDescription('إعداد التهنئة: القناة والرتبة والهدية والمنطقة الزمنية (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة التهاني').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addRoleOption((o) => o.setName('role').setDescription('رتبة عيد الميلاد 24 ساعة (فارغ = إنشاء 🎂│عيد ميلاد)'))
      .addIntegerOption((o) => o.setName('coins').setDescription('هدية الكوينز (0 = بدون هدية)').setMinValue(0).setMaxValue(1000000))
      .addStringOption((o) => o.setName('timezone').setDescription('المنطقة الزمنية مثل Europe/Berlin أو Asia/Riyadh'))
      .addIntegerOption((o) => o.setName('hour').setDescription('ساعة التهنئة بتوقيت السيرفر (0-23)، الافتراضي 8').setMinValue(0).setMaxValue(23))
      .addBooleanOption((o) => o.setName('enabled').setDescription('تشغيل أو إيقاف التهاني'))),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (STAFF_SUBS.has(sub) && !bd.isStaff(interaction.member)) throw new UserError('birthday.staffOnly');
    const input = () => ({ day: interaction.options.getInteger('day'), month: interaction.options.getInteger('month'), year: interaction.options.getInteger('year') });

    if (sub === 'set') {
      const v = bd.setBirthday(g, interaction.user.id, input());
      return reply.embed(interaction, embeds.success(g, t(g, v.year ? 'birthday.setDoneYear' : 'birthday.setDone', { date: bd.dateText(g, v) })), true);
    }
    if (sub === 'set-user') {
      const user = interaction.options.getUser('user');
      if (user.bot) throw new UserError('birthday.botUser');
      const v = bd.setBirthday(g, user.id, input());
      return reply.embed(interaction, embeds.success(g, t(g, 'birthday.setUserDone', { user: `<@${user.id}>`, date: bd.dateText(g, v) })), true, { allowedMentions: { parse: [] } });
    }
    if (sub === 'remove') {
      if (!bd.removeBirthday(g, interaction.user.id)) throw new UserError('birthday.noneSelf');
      return reply.embed(interaction, embeds.success(g, t(g, 'birthday.removed')), true);
    }
    if (sub === 'remove-user') {
      const user = interaction.options.getUser('user');
      if (!bd.removeBirthday(g, user.id)) throw new UserError('birthday.noneUser', { user: `<@${user.id}>` });
      return reply.embed(interaction, embeds.success(g, t(g, 'birthday.removedUser', { user: `<@${user.id}>` })), true, { allowedMentions: { parse: [] } });
    }
    if (sub === 'view') {
      const user = interaction.options.getUser('user') || interaction.user;
      const row = require('../../db/repositories').birthdays.get(g, user.id);
      if (!row) throw new UserError(user.id === interaction.user.id ? 'birthday.noneSelf' : 'birthday.noneUser', { user: `<@${user.id}>` });
      const days = bd.daysUntil(row, bd.localParts(Date.now(), bd.tzOf(g)));
      const own = user.id === interaction.user.id;
      const key = own && row.year ? 'birthday.viewOwnYear' : 'birthday.view';
      return reply.embed(interaction, embeds.base(g).setColor(0xff69b4).setDescription(t(g, key, { user: `<@${user.id}>`, date: bd.dateText(g, row), when: bd.daysText(g, days), year: row.year || '' })), own, { allowedMentions: { parse: [] } });
    }
    if (sub === 'list') {
      const rows = require('../../db/repositories').birthdays.all(g);
      return reply.embed(interaction, bd.listEmbed(g, rows, { month: interaction.options.getInteger('month') }), false, { allowedMentions: { parse: [] } });
    }
    // setup
    await interaction.deferReply({ flags: reply.Ephemeral });
    const channel = interaction.options.getChannel('channel');
    const res = await bd.setup(interaction.guild, channel, {
      role: interaction.options.getRole('role'), coins: interaction.options.getInteger('coins'), timezone: interaction.options.getString('timezone'),
      hour: interaction.options.getInteger('hour'), enabled: interaction.options.getBoolean('enabled'),
    });
    const s = res.settings;
    return interaction.editReply({ embeds: [embeds.success(g, t(g, 'birthday.setupDone', { channel: `<#${channel.id}>`, role: `<@&${res.role.id}>`, coins: s.coins, tz: s.timezone, hour: s.hour }))] });
  },
};
