'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, AttachmentBuilder } = require('discord.js');
const settings = require('../../db/repositories/settings');
const defaults = require('../../config/defaults');
const reply = require('../../utils/reply');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');
const { isUrl } = require('../../utils/helpers');
const games = require('../../config/games');
const welcome = require('../../systems/welcome');

const CHANNEL_TYPES = Object.keys(defaults.channels);
const ROLE_TYPES = ['admin', 'mod', 'muted', 'vip', 'potw', 'inactive', 'eventPing', 'autoJoin', 'support', 'newsPing'];
const LIST_ROLES = ['admin', 'mod', 'autoJoin', 'support'];
const choicesOf = (arr, prefix) => arr.map((v) => ({ name: v, value: v, name_localizations: undefined })).map((c) => ({ name: `${prefix ? prefix(c.value) : c.value}`.slice(0, 100), value: c.value }));
const AR = { welcome: 'الترحيب', leave: 'المغادرة', logs: 'السجلات', modLogs: 'سجل العقوبات', reports: 'البلاغات', transcripts: 'نصوص التذاكر', news: 'الأخبار', updates: 'التحديثات', lfg: 'LFG', tournaments: 'البطولات', events: 'الفعاليات', levelUp: 'رسائل اللفل', giveaways: 'السحوبات', challengesReview: 'مراجعة التحديات', streams: 'تنبيهات البث' };

module.exports = {
  data: new SlashCommandBuilder().setName('config').setDescription('إعدادات البوت (لوحة تحكم بالأوامر)')
    .addSubcommand((s) => s.setName('view').setDescription('عرض الإعدادات الحالية (ملف JSON)'))
    .addSubcommand((s) => s.setName('channel').setDescription('تحديد قناة لنظام')
      .addStringOption((o) => o.setName('type').setDescription('النوع').setRequired(true).addChoices(...choicesOf(CHANNEL_TYPES, (v) => `${AR[v] || v} (${v})`)))
      .addChannelOption((o) => o.setName('channel').setDescription('القناة (اتركها فارغة للإلغاء)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) => s.setName('role').setDescription('تحديد رتبة لنظام (admin/mod/autoJoin/support تضيف أو تزيل)')
      .addStringOption((o) => o.setName('type').setDescription('النوع').setRequired(true).addChoices(...choicesOf(ROLE_TYPES)))
      .addRoleOption((o) => o.setName('role').setDescription('الرتبة (فارغ = إلغاء)')))
    .addSubcommand((s) => s.setName('category').setDescription('تحديد كاتيجوري')
      .addStringOption((o) => o.setName('type').setDescription('النوع').setRequired(true).addChoices({ name: 'التذاكر', value: 'tickets' }, { name: 'الكلانات', value: 'clans' }, { name: 'الرومات المؤقتة', value: 'tempVoice' }))
      .addChannelOption((o) => o.setName('category').setDescription('الكاتيجوري').setRequired(true).addChannelTypes(ChannelType.GuildCategory)))
    .addSubcommand((s) => s.setName('gamerole').setDescription('ربط رتبة بلعبة').addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices())).addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true)))
    .addSubcommand((s) => s.setName('welcome').setDescription('إعدادات الترحيب والمغادرة')
      .addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل الترحيب')).addBooleanOption((o) => o.setName('leave').setDescription('تفعيل رسالة المغادرة'))
      .addBooleanOption((o) => o.setName('dm').setDescription('إرسال ترحيب في الخاص')).addStringOption((o) => o.setName('image').setDescription('رابط صورة/GIF للترحيب ("none" للحذف)'))
      .addBooleanOption((o) => o.setName('card').setDescription('بطاقة ترحيب مصممة (صورة PNG بصورة العضو ورقمه)'))
      .addBooleanOption((o) => o.setName('test').setDescription('عرض معاينة')))
    .addSubcommand((s) => s.setName('theme').setDescription('الوضع الليلي أو النهاري لرسائل البوت').addStringOption((o) => o.setName('mode').setDescription('الوضع').setRequired(true).addChoices({ name: '🌙 ليلي', value: 'dark' }, { name: '☀️ نهاري', value: 'light' })))
    .addSubcommand((s) => s.setName('language').setDescription('لغة البوت').addStringOption((o) => o.setName('lang').setDescription('اللغة').setRequired(true).addChoices({ name: 'العربية', value: 'ar' }, { name: 'English', value: 'en' })))
    .addSubcommand((s) => s.setName('cooldown').setDescription('تخصيص وقت التهدئة لأمر').addStringOption((o) => o.setName('command').setDescription('الأمر').setRequired(true).setAutocomplete(true)).addIntegerOption((o) => o.setName('seconds').setDescription('بالثواني (0 = بدون)').setRequired(true).setMinValue(0).setMaxValue(86400)))
    .addSubcommand((s) => s.setName('permission').setDescription('تحديد مستوى الصلاحية لأمر').addStringOption((o) => o.setName('command').setDescription('الأمر').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('level').setDescription('المستوى').setRequired(true).addChoices({ name: 'الجميع', value: 'everyone' }, { name: 'مشرف', value: 'mod' }, { name: 'إداري', value: 'admin' }, { name: 'المالك', value: 'owner' }, { name: 'الافتراضي', value: 'default' })))
    .addSubcommand((s) => s.setName('command').setDescription('تفعيل/تعطيل أمر').addStringOption((o) => o.setName('command').setDescription('الأمر').setRequired(true).setAutocomplete(true)).addBooleanOption((o) => o.setName('enabled').setDescription('مفعّل؟').setRequired(true)))
    .addSubcommand((s) => s.setName('leveling').setDescription('إعدادات اللفلات').addBooleanOption((o) => o.setName('announce').setDescription('إعلان الترقية')).addBooleanOption((o) => o.setName('stack').setDescription('تجميع رتب اللفل'))
      .addChannelOption((o) => o.setName('no_xp_channel').setDescription('إضافة/إزالة قناة بدون XP').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('news').setDescription('إعدادات الأخبار والتحديثات').addBooleanOption((o) => o.setName('enabled').setDescription('مفعّل؟').setRequired(true)).addStringOption((o) => o.setName('game').setDescription('اللعبة (فارغ = كل الأخبار)').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('tempvoice').setDescription('إعداد الرومات المؤقتة').addChannelOption((o) => o.setName('hub').setDescription('روم "أنشئ رومك"').setRequired(true).addChannelTypes(ChannelType.GuildVoice))
      .addStringOption((o) => o.setName('name').setDescription('قالب الاسم مثل 🎮 روم {user}')).addIntegerOption((o) => o.setName('limit').setDescription('الحد الافتراضي').setMinValue(0).setMaxValue(99)))
    .addSubcommand((s) => s.setName('tickets').setDescription('إعدادات التذاكر').addIntegerOption((o) => o.setName('max_open').setDescription('أقصى عدد تذاكر مفتوحة للعضو').setMinValue(1).setMaxValue(5)))
    .addSubcommand((s) => s.setName('inactive').setDescription('عدد أيام اعتبار العضو غير نشط').addIntegerOption((o) => o.setName('days').setDescription('الأيام').setRequired(true).setMinValue(1).setMaxValue(365)))
    .addSubcommand((s) => s.setName('reset').setDescription('إعادة كل الإعدادات للافتراضي').addBooleanOption((o) => o.setName('confirm').setDescription('تأكيد').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin', cooldown: 2,
  async execute(interaction, client) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const s = settings.get(g);
    const cmdName = () => { const n = interaction.options.getString('command'); if (!client.commands.has(n)) throw new UserError('help.notFound'); return n; };

    switch (sub) {
      case 'view': {
        const file = new AttachmentBuilder(Buffer.from(JSON.stringify(s, null, 2)), { name: 'settings.json' });
        return interaction.reply({ content: t(g, 'config.viewHint'), files: [file], flags: reply.Ephemeral });
      }
      case 'channel': {
        const type = interaction.options.getString('type'); const ch = interaction.options.getChannel('channel');
        settings.set(g, `channels.${type}`, ch?.id || null);
        return reply.ok(interaction, 'config.saved', { key: type, value: ch ? `<#${ch.id}>` : '—' }, true);
      }
      case 'role': {
        const type = interaction.options.getString('type'); const role = interaction.options.getRole('role');
        if (LIST_ROLES.includes(type)) {
          const path = type === 'support' ? 'tickets.supportRoles' : `roles.${type}`;
          const list = new Set(type === 'support' ? s.tickets.supportRoles : s.roles[type]);
          if (!role) list.clear(); else if (list.has(role.id)) list.delete(role.id); else list.add(role.id);
          settings.set(g, path, [...list]);
          return reply.ok(interaction, 'config.saved', { key: type, value: [...list].map((r) => `<@&${r}>`).join(' ') || '—' }, true);
        }
        settings.set(g, type === 'newsPing' ? 'news.pingRole' : `roles.${type}`, role?.id || null);
        return reply.ok(interaction, 'config.saved', { key: type, value: role ? `<@&${role.id}>` : '—' }, true);
      }
      case 'category': {
        const c = interaction.options.getChannel('category'); settings.set(g, `categories.${interaction.options.getString('type')}`, c.id);
        return reply.ok(interaction, 'config.saved', { key: interaction.options.getString('type'), value: c.name }, true);
      }
      case 'gamerole': {
        const role = interaction.options.getRole('role'); settings.set(g, `gameRoles.${interaction.options.getString('game')}`, role.id);
        return reply.ok(interaction, 'config.saved', { key: interaction.options.getString('game'), value: `<@&${role.id}>` }, true);
      }
      case 'welcome': {
        const o = interaction.options;
        if (o.getBoolean('enabled') !== null) settings.set(g, 'welcome.enabled', o.getBoolean('enabled'));
        if (o.getBoolean('leave') !== null) settings.set(g, 'leave.enabled', o.getBoolean('leave'));
        if (o.getBoolean('dm') !== null) settings.set(g, 'welcome.dm', o.getBoolean('dm'));
        if (o.getBoolean('card') !== null) settings.set(g, 'welcome.card', o.getBoolean('card'));
        const img = o.getString('image');
        if (img) { if (img !== 'none' && !isUrl(img)) throw new UserError('errors.invalidUrl'); settings.set(g, 'welcome.image', img === 'none' ? null : img); }
        if (o.getBoolean('test')) { await welcome.onJoin(interaction.member); }
        return reply.ok(interaction, 'config.welcomeSaved', {}, true);
      }
      case 'theme': settings.set(g, 'theme', interaction.options.getString('mode')); return reply.ok(interaction, 'config.themeSaved', { mode: interaction.options.getString('mode') });
      case 'language': settings.set(g, 'language', interaction.options.getString('lang')); return reply.ok(interaction, 'config.languageSaved');
      case 'cooldown': { const n = cmdName(); settings.set(g, `cooldowns.${n}`, interaction.options.getInteger('seconds')); return reply.ok(interaction, 'config.saved', { key: `cooldown /${n}`, value: `${interaction.options.getInteger('seconds')}s` }, true); }
      case 'permission': {
        const n = cmdName(); const lvl = interaction.options.getString('level');
        if (['config', 'setup'].includes(n) && lvl === 'everyone') throw new UserError('config.cannotOpenAdmin');
        settings.set(g, `permissions.${n}`, lvl === 'default' ? undefined : lvl);
        return reply.ok(interaction, 'config.saved', { key: `permission /${n}`, value: lvl }, true);
      }
      case 'command': {
        const n = cmdName(); if (['config', 'help'].includes(n)) throw new UserError('config.cannotDisable');
        const list = new Set(s.disabledCommands); if (interaction.options.getBoolean('enabled')) list.delete(n); else list.add(n);
        settings.set(g, 'disabledCommands', [...list]);
        return reply.ok(interaction, 'config.saved', { key: `/${n}`, value: interaction.options.getBoolean('enabled') ? '✅' : '⛔' }, true);
      }
      case 'leveling': {
        const o = interaction.options;
        if (o.getBoolean('announce') !== null) settings.set(g, 'leveling.announce', o.getBoolean('announce'));
        if (o.getBoolean('stack') !== null) settings.set(g, 'leveling.stackRoles', o.getBoolean('stack'));
        const ch = o.getChannel('no_xp_channel');
        if (ch) { const l = new Set(s.leveling.noXpChannels); if (l.has(ch.id)) l.delete(ch.id); else l.add(ch.id); settings.set(g, 'leveling.noXpChannels', [...l]); }
        return reply.ok(interaction, 'config.saved', { key: 'leveling', value: '✅' }, true);
      }
      case 'news': {
        const game = interaction.options.getString('game'); const en = interaction.options.getBoolean('enabled');
        settings.set(g, game ? `news.games.${game}` : 'news.enabled', en);
        return reply.ok(interaction, 'config.saved', { key: `news${game ? '.' + game : ''}`, value: en ? '✅' : '⛔' }, true);
      }
      case 'tempvoice': {
        const hub = interaction.options.getChannel('hub'); settings.set(g, 'tempVoice.hubChannel', hub.id);
        if (interaction.options.getString('name')) settings.set(g, 'tempVoice.nameTemplate', interaction.options.getString('name'));
        if (interaction.options.getInteger('limit') !== null) settings.set(g, 'tempVoice.defaultLimit', interaction.options.getInteger('limit'));
        return reply.ok(interaction, 'config.saved', { key: 'tempvoice', value: `<#${hub.id}>` }, true);
      }
      case 'tickets': { settings.set(g, 'tickets.maxOpen', interaction.options.getInteger('max_open') ?? 1); return reply.ok(interaction, 'config.saved', { key: 'tickets.maxOpen', value: interaction.options.getInteger('max_open') ?? 1 }, true); }
      case 'inactive': { settings.set(g, 'inactive.days', interaction.options.getInteger('days')); return reply.ok(interaction, 'config.saved', { key: 'inactive.days', value: interaction.options.getInteger('days') }, true); }
      case 'reset': {
        if (!interaction.options.getBoolean('confirm')) throw new UserError('config.resetNotConfirmed');
        settings.reset(g); return reply.ok(interaction, 'config.resetDone');
      }
    }
  },
  async autocomplete(interaction, client) {
    const q = interaction.options.getFocused().toLowerCase();
    await interaction.respond([...client.commands.keys()].filter((n) => n.includes(q)).slice(0, 25).map((n) => ({ name: `/${n}`, value: n })));
  },
};
