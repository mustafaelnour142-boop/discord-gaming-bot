'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');

/** Spam / links / banned-words filter configuration (feature 13). */
module.exports = {
  data: new SlashCommandBuilder().setName('filter').setDescription('فلتر السبام والروابط والكلمات الممنوعة')
    .addSubcommandGroup((gr) => gr.setName('words').setDescription('الكلمات الممنوعة')
      .addSubcommand((s) => s.setName('add').setDescription('إضافة كلمة/كلمات (افصل بفاصلة)').addStringOption((o) => o.setName('words').setDescription('الكلمات').setRequired(true)))
      .addSubcommand((s) => s.setName('remove').setDescription('حذف كلمة').addStringOption((o) => o.setName('word').setDescription('الكلمة').setRequired(true)))
      .addSubcommand((s) => s.setName('list').setDescription('عرض الكلمات')))
    .addSubcommandGroup((gr) => gr.setName('domains').setDescription('النطاقات المسموحة للروابط')
      .addSubcommand((s) => s.setName('allow').setDescription('السماح بنطاق مثل youtube.com').addStringOption((o) => o.setName('domain').setDescription('النطاق').setRequired(true)))
      .addSubcommand((s) => s.setName('disallow').setDescription('إزالة نطاق').addStringOption((o) => o.setName('domain').setDescription('النطاق').setRequired(true))))
    .addSubcommand((s) => s.setName('settings').setDescription('إعدادات الفلتر')
      .addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل الفلتر بالكامل'))
      .addBooleanOption((o) => o.setName('links').setDescription('منع الروابط'))
      .addBooleanOption((o) => o.setName('invites').setDescription('منع دعوات ديسكورد'))
      .addBooleanOption((o) => o.setName('spam').setDescription('منع السبام'))
      .addIntegerOption((o) => o.setName('spam_messages').setDescription('عدد الرسائل').setMinValue(3).setMaxValue(20))
      .addIntegerOption((o) => o.setName('spam_seconds').setDescription('خلال كم ثانية').setMinValue(2).setMaxValue(60))
      .addIntegerOption((o) => o.setName('max_mentions').setDescription('أقصى منشن في رسالة').setMinValue(0).setMaxValue(50))
      .addIntegerOption((o) => o.setName('timeout_after').setDescription('تايم أوت تلقائي بعد كم تحذير (0=إيقاف)').setMinValue(0).setMaxValue(20))
      .addIntegerOption((o) => o.setName('timeout_minutes').setDescription('مدة التايم أوت بالدقائق').setMinValue(1).setMaxValue(10080))
      .addRoleOption((o) => o.setName('bypass_role').setDescription('رتبة مستثناة (إضافة/إزالة)')))
    .addSubcommand((s) => s.setName('status').setDescription('حالة الفلتر'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin',
  async execute(interaction) {
    const g = interaction.guildId;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    const a = settings.get(g).automod;
    if (group === 'words') {
      const words = new Set(a.bannedWords);
      if (sub === 'add') { for (const w of interaction.options.getString('words').split(/[,،]/).map((x) => x.trim()).filter(Boolean)) words.add(w); }
      if (sub === 'remove') words.delete(interaction.options.getString('word').trim());
      if (sub !== 'list') settings.set(g, 'automod.bannedWords', [...words]);
      return reply.embed(interaction, embeds.info(g, [...words].map((w) => `||${w}||`).join(', ').slice(0, 4000) || '—').setTitle(t(g, 'filter.wordsTitle', { n: words.size })), true);
    }
    if (group === 'domains') {
      const d = new Set(a.allowedDomains); const dom = interaction.options.getString('domain').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
      if (sub === 'allow') d.add(dom); else d.delete(dom);
      settings.set(g, 'automod.allowedDomains', [...d]);
      return reply.ok(interaction, 'filter.domainsSaved', { list: [...d].join(', ') }, true);
    }
    if (sub === 'settings') {
      const o = interaction.options;
      const map = { enabled: 'enabled', links: 'antiLinks', invites: 'antiInvites', spam: 'antiSpam' };
      for (const [opt, key] of Object.entries(map)) if (o.getBoolean(opt) !== null) settings.set(g, `automod.${key}`, o.getBoolean(opt));
      const ints = { spam_messages: 'spamMessages', spam_seconds: 'spamSeconds', max_mentions: 'maxMentions', timeout_after: 'timeoutAfterWarns', timeout_minutes: 'timeoutMinutes' };
      for (const [opt, key] of Object.entries(ints)) if (o.getInteger(opt) !== null) settings.set(g, `automod.${key}`, o.getInteger(opt));
      const role = o.getRole('bypass_role');
      if (role) { const l = new Set(a.bypassRoles); if (l.has(role.id)) l.delete(role.id); else l.add(role.id); settings.set(g, 'automod.bypassRoles', [...l]); }
    }
    const s = settings.get(g).automod;
    const on = (v) => (v ? '🟢' : '🔴');
    return reply.embed(interaction, embeds.base(g).setTitle(t(g, 'filter.statusTitle')).setDescription([
      `${on(s.enabled)} ${t(g, 'filter.enabled')}`, `${on(s.antiLinks)} ${t(g, 'filter.links')}`, `${on(s.antiInvites)} ${t(g, 'filter.invites')}`,
      `${on(s.antiSpam)} ${t(g, 'filter.spam', { n: s.spamMessages, s: s.spamSeconds })}`, `🔢 ${t(g, 'filter.mentions', { n: s.maxMentions })}`,
      `⏳ ${t(g, 'filter.escalation', { n: s.timeoutAfterWarns, m: s.timeoutMinutes })}`, `🚫 ${t(g, 'filter.words', { n: s.bannedWords.length })}`,
      `✅ ${s.allowedDomains.join(', ')}`, `🛡️ ${s.bypassRoles.map((r) => `<@&${r}>`).join(' ') || '—'}`,
    ].join('\n')), true);
  },
};
