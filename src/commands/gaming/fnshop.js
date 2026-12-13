'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const shopSys = require('../../systems/fnshop');
const weekly = require('../../systems/fnweekly');
const fortniteApi = require('../../systems/fortniteApi');
const settings = require('../../db/repositories/settings');
const repo = require('../../db/repositories');
const kalja = require('../../systems/kalja');

const STAFF = new Set(['setup', 'now', 'weekly-setup', 'weekly-run']);
/** Fortnite pack admin: item shop channel + manual post, weekly leaderboard config. */
module.exports = {
  data: new SlashCommandBuilder().setName('fnshop').setDescription('متجر فورت نايت 🛍️ والترتيب الأسبوعي 🏆 (إعدادات الإدارة)')
    .addSubcommand((s) => s.setName('setup').setDescription('حدّد قناة فورت نايت لمتجر العناصر والترتيب الأسبوعي والتذكيرات (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addRoleOption((o) => o.setName('ping_role').setDescription('رتبة تنعمل لها منشن مع المتجر'))
      .addBooleanOption((o) => o.setName('clear_ping').setDescription('أوقف المنشن'))
      .addBooleanOption((o) => o.setName('shop_enabled').setDescription('تشغيل أو إيقاف نشر المتجر اليومي')))
    .addSubcommand((s) => s.setName('now').setDescription('انشر متجر اليوم الحين (للإدارة)'))
    .addSubcommand((s) => s.setName('weekly-setup').setDescription('إعدادات الترتيب الأسبوعي: الساعة والمنطقة والجوائز (للإدارة)')
      .addBooleanOption((o) => o.setName('enabled').setDescription('تشغيل أو إيقاف'))
      .addIntegerOption((o) => o.setName('hour').setDescription('ساعة النشر يوم الأحد (0-23)').setMinValue(0).setMaxValue(23))
      .addStringOption((o) => o.setName('timezone').setDescription('المنطقة الزمنية مثل Europe/Berlin'))
      .addStringOption((o) => o.setName('rewards').setDescription('جوائز المراكز 1-5 مفصولة بفاصلة مثل 500,300,200,100,50')))
    .addSubcommand((s) => s.setName('weekly-run').setDescription('احسب ونشر الترتيب الأسبوعي الحين وأعطِ الجوائز (للإدارة)'))
    .addSubcommand((s) => s.setName('weekly-last').setDescription('آخر ترتيب أسبوعي تم نشره')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand(); const o = interaction.options;
    if (STAFF.has(sub) && !kalja.isAdmin(interaction.member)) throw new UserError('fnshop.staffOnly');
    if (sub === 'setup') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const channel = o.getChannel('channel');
      if (!channel?.isTextBased?.()) throw new UserError('fnshop.badChannel');
      const me = interaction.guild.members.me;
      const p = me && channel.permissionsFor?.(me);
      if (p && !p.has(['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'])) throw new UserError('fnshop.botCantPost', { channel: `<#${channel.id}>` });
      settings.set(g, 'fnpack.channelId', channel.id);
      if (o.getRole('ping_role')) settings.set(g, 'fnpack.shop.pingRoleId', o.getRole('ping_role').id); else if (o.getBoolean('clear_ping')) settings.set(g, 'fnpack.shop.pingRoleId', null);
      if (o.getBoolean('shop_enabled') !== null) settings.set(g, 'fnpack.shop.enabled', o.getBoolean('shop_enabled'));
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'fnshop.setupDone', { channel: `<#${channel.id}>` }))] });
    }
    if (sub === 'now') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      if (!settings.get(g).fnpack.channelId) throw new UserError('fnshop.notConfigured');
      const data = shopSys.parseShop(await fortniteApi.shop());
      if (!data) throw new UserError('fnshop.unavailable');
      const msg = await shopSys.postShop(interaction.guild, data, { force: true });
      if (!msg) throw new UserError('fnshop.postFailed');
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'fnshop.posted', { date: data.date }))] });
    }
    if (sub === 'weekly-setup') {
      const bd = require('../../systems/birthdays');
      const tz = o.getString('timezone');
      if (tz && !bd.isValidTimezone(tz)) throw new UserError('birthday.badTimezone', { tz });
      let rewards = null;
      if (o.getString('rewards')) {
        rewards = o.getString('rewards').split(/[,،\s]+/).filter(Boolean).slice(0, 5).map(Number);
        if (!rewards.length || rewards.some((n) => !Number.isInteger(n) || n < 0 || n > 100000)) throw new UserError('fnshop.badRewards');
      }
      if (o.getBoolean('enabled') !== null) settings.set(g, 'fnpack.weekly.enabled', o.getBoolean('enabled'));
      if (o.getInteger('hour') !== null) settings.set(g, 'fnpack.weekly.hour', o.getInteger('hour'));
      if (tz) settings.set(g, 'fnpack.weekly.timezone', tz);
      if (rewards) settings.set(g, 'fnpack.weekly.rewards', rewards);
      const w = settings.get(g).fnpack.weekly;
      return reply.ok(interaction, 'fnshop.weeklyDone', { hour: w.hour, tz: w.timezone, rewards: w.rewards.join(' / '), enabled: w.enabled ? '✅' : '⛔' }, true);
    }
    if (sub === 'weekly-run') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      if (!settings.get(g).fnpack.channelId) throw new UserError('fnshop.notConfigured');
      if (!require('../../config').fortniteApiKey) throw new UserError('fnshop.noKey');
      const r = await weekly.run(interaction.guild, { force: true });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'fnshop.weeklyRan', { n: r.top.length, paid: r.paid.length, baselines: r.baselines }))] });
    }
    const last = repo.fnpack.weekly.last(g);
    if (!last) throw new UserError('fnshop.noWeekly');
    const w = settings.get(g).fnpack.weekly;
    return reply.embed(interaction, weekly.weeklyEmbed(g, last.result.top, { rewards: w.rewards, baselines: last.result.baselines, total: last.result.total }), false, { allowedMentions: { parse: [] } });
  },
};
