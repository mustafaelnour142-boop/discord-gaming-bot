'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const embeds = require('../../utils/embeds');
const { UserError } = require('../../utils/errors');
const reply = require('../../utils/reply');
const settings = require('../../db/repositories/settings');
const ai = require('../../systems/fnai');
const kalja = require('../../systems/kalja');

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const ok = (i, text) => reply.embed(i, embeds.success(i.guildId, text), true);

/** Staff settings of the AI Fortnite helper (members just mention the bot — no command). */
module.exports = {
  data: new SlashCommandBuilder().setName('fnai').setDescription('مساعد فورتنايت الذكي 🤖 (إعدادات الإدارة) — الأعضاء يمنشنون البوت ويسألون')
    .addSubcommand((s) => s.setName('status').setDescription('حالة المساعد: المفتاح والقنوات والاستخدام اليوم'))
    .addSubcommand((s) => s.setName('enable').setDescription('تشغيل أو إيقاف المساعد')
      .addBooleanOption((o) => o.setName('on').setDescription('تشغيل؟').setRequired(true)))
    .addSubcommand((s) => s.setName('channel-add').setDescription('اسمح للمساعد بالرد في قناة (أول قناة تحدد = يقتصر عليها فقط)')
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').setRequired(true).addChannelTypes(...TEXT)))
    .addSubcommand((s) => s.setName('channel-remove').setDescription('شيل قناة من القنوات المسموحة')
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').setRequired(true).addChannelTypes(...TEXT)))
    .addSubcommand((s) => s.setName('channel-all').setDescription('اسمح للمساعد بالرد في كل القنوات النصية (الافتراضي)'))
    .addSubcommand((s) => s.setName('limits').setDescription('الحدود: انتظار بين الأسئلة وحد يومي لكل عضو وللسيرفر')
      .addIntegerOption((o) => o.setName('cooldown').setDescription('ثواني الانتظار بين سؤالين (0-600)').setMinValue(0).setMaxValue(600))
      .addIntegerOption((o) => o.setName('user_daily').setDescription('أسئلة كل عضو باليوم (1-200)').setMinValue(1).setMaxValue(200))
      .addIntegerOption((o) => o.setName('guild_daily').setDescription('أسئلة السيرفر كله باليوم (10-2000)').setMinValue(10).setMaxValue(2000)))
    .addSubcommand((s) => s.setName('rules').setDescription('اكتب قوانين السيرفر عشان المساعد يجاوب عنها (بدون نص = مسح)')
      .addStringOption((o) => o.setName('text').setDescription('نص القوانين (حتى 1500 حرف)').setMaxLength(1500))),
  cooldown: 3,
  async execute(interaction) {
    const g = interaction.guildId; const o = interaction.options; const sub = o.getSubcommand();
    if (!kalja.isAdmin(interaction.member)) throw new UserError('fnshop.staffOnly');
    const cfg = () => settings.get(g).fnai;
    if (sub === 'status') {
      const c = cfg(); const u = ai.usageToday(g);
      const chans = c.channels.length ? c.channels.map((id) => '<#' + id + '>').join(' ') : 'كل القنوات النصية';
      const lines = [
        '**المفتاح GEMINI_API_KEY:** ' + (ai.isEnabled() ? '✅ موجود' : '❌ ناقص — بدونه المساعد مطفي'),
        '**النموذج:** ' + ai.modelName(),
        '**الحالة:** ' + (c.enabled ? '✅ شغّال' : '⛔ مطفي'),
        '**القنوات:** ' + chans,
        '**الحدود:** انتظار ' + c.cooldownSeconds + ' ث • ' + c.userDaily + ' سؤال/عضو باليوم • ' + c.guildDaily + ' للسيرفر',
        '**اليوم:** ' + u.guild + ' سؤال من ' + u.users + ' عضو',
        '**القوانين:** ' + (c.rulesText ? 'نص كتبته الإدارة ✅' : 'تنقرأ من قناة القوانين إن وُجدت'),
      ];
      return reply.embed(interaction, embeds.info(g, lines.join('\n'), '🤖 مساعد فورتنايت'), true);
    }
    if (sub === 'enable') { settings.set(g, 'fnai.enabled', o.getBoolean('on')); return ok(interaction, o.getBoolean('on') ? 'تم تشغيل المساعد 🤖' : 'تم إيقاف المساعد ⛔'); }
    if (sub === 'channel-add' || sub === 'channel-remove') {
      const ch = o.getChannel('channel'); const list = new Set(cfg().channels);
      if (sub === 'channel-add') list.add(ch.id); else list.delete(ch.id);
      settings.set(g, 'fnai.channels', [...list]);
      return ok(interaction, list.size ? 'المساعد يرد الحين في: ' + [...list].map((id) => '<#' + id + '>').join(' ') : 'القائمة فاضية، فالمساعد يرد في كل القنوات النصية.');
    }
    if (sub === 'channel-all') { settings.set(g, 'fnai.channels', []); return ok(interaction, 'المساعد يرد الحين في كل القنوات النصية ✅'); }
    if (sub === 'limits') {
      if (o.getInteger('cooldown') !== null) settings.set(g, 'fnai.cooldownSeconds', o.getInteger('cooldown'));
      if (o.getInteger('user_daily') !== null) settings.set(g, 'fnai.userDaily', o.getInteger('user_daily'));
      if (o.getInteger('guild_daily') !== null) settings.set(g, 'fnai.guildDaily', o.getInteger('guild_daily'));
      const c = cfg();
      return ok(interaction, 'الحدود: انتظار ' + c.cooldownSeconds + ' ث • ' + c.userDaily + ' سؤال/عضو باليوم • ' + c.guildDaily + ' للسيرفر');
    }
    if (sub === 'rules') {
      const text = (o.getString('text') || '').trim();
      settings.set(g, 'fnai.rulesText', text || null);
      require('../../systems/fnaiServer').invalidate(g);
      return ok(interaction, text ? 'حفظت القوانين، والمساعد بيجاوب منها ✅' : 'مسحت نص القوانين.');
    }
  },
};
