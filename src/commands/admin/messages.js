'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const i18n = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** Fully customizable bot replies (feature 44): any locale key can be overridden per server. */
module.exports = {
  data: new SlashCommandBuilder().setName('messages').setDescription('تخصيص ردود ورسائل البوت بالكامل')
    .addSubcommand((s) => s.setName('set').setDescription('تغيير نص رسالة').addStringOption((o) => o.setName('key').setDescription('مفتاح الرسالة (ابحث مثل welcome)').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('text').setDescription('النص الجديد — يدعم {user} {server} {count}... و \\n لسطر جديد').setRequired(true).setMaxLength(2000)))
    .addSubcommand((s) => s.setName('reset').setDescription('إرجاع رسالة (أو الكل) للافتراضي').addStringOption((o) => o.setName('key').setDescription('المفتاح (فارغ = الكل)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('الرسائل المخصصة حالياً'))
    .addSubcommand((s) => s.setName('preview').setDescription('عرض النص الحالي لمفتاح').addStringOption((o) => o.setName('key').setDescription('المفتاح').setRequired(true).setAutocomplete(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin',
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const key = interaction.options.getString('key');
    if (key && !i18n.has(key)) throw new UserError('messages.unknownKey');
    if (sub === 'set') {
      const text = interaction.options.getString('text').replace(/\\n/g, '\n');
      settings.setMessage(g, key, text);
      return reply.embed(interaction, embeds.success(g, i18n.t(g, 'messages.saved', { key })).addFields({ name: i18n.t(g, 'messages.preview'), value: text.slice(0, 1024) }), true);
    }
    if (sub === 'reset') { settings.resetMessage(g, key || null); return reply.ok(interaction, 'messages.resetDone', { key: key || '*' }, true); }
    if (sub === 'preview') return reply.embed(interaction, embeds.info(g, i18n.t(g, key, {})).setTitle(key), true);
    const custom = settings.getMessages(g);
    const lines = Object.entries(custom).map(([k, v]) => `\`${k}\` → ${v.slice(0, 80)}`);
    return reply.embed(interaction, embeds.info(g, lines.join('\n').slice(0, 4000) || i18n.t(g, 'messages.none')).setTitle(i18n.t(g, 'messages.listTitle')), true);
  },
  async autocomplete(interaction) {
    const q = interaction.options.getFocused().toLowerCase();
    const keys = i18n.keys().filter((k) => k.toLowerCase().includes(q) && !k.startsWith('errors.')).slice(0, 25);
    await interaction.respond(keys.map((k) => ({ name: `${k} — ${String(i18n.t(null, k)).slice(0, 60)}`.slice(0, 100), value: k })));
  },
};
