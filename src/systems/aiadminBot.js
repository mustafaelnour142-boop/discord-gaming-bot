'use strict';
/**
 * «مساعد الإدارة = البوت نفسه»: full-bot capabilities for the AI admin assistant.
 * Every action here reuses the bot's own systems/repositories (economy, giveaways,
 * events, challenges, clans, lfg, leveling, tickets, ori, streams, …) — no parallel
 * logic. Deterministic Arabic/English parsing; entity IDs are resolved locally from
 * mentions/names, never trusted from a model. Staff-only is enforced by aiadmin.handle
 * before this module runs; the dashboard switch aiAdmin.fullBot gates the whole module
 * server-side. Dangerous plans carry dangerous:true and go through the same
 * confirmation flow as ban/kick. Bulk DM is refused outright.
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');
const perms = require('../utils/permissions');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const server = require('./aiadminServer');

const norm = (s) => require('./ai/rag').normalizeText(String(s || '')).replace(/\s+/g, ' ').trim();
const numOf = (t) => { const m = /(\d{1,9})/.exec(String(t).replace(/<@[!&]?\d+>|<#\d+>/g, '')); return m ? Number(m[1]) : null; };
const quoted = (text) => {
  const m = /«([^»]{1,1900})»|"([^"]{1,1900})"/.exec(String(text || ''));
  if (m) return (m[1] || m[2]).trim();
  const c = /[:：]\s*(.{1,1900})$/.exec(String(text || ''));
  return c ? c[1].trim() : null;
};
const after = (text, re) => { const m = re.exec(String(text || '')); return m ? m[1].trim() : null; };
const BIG_COINS = 10_000; // grant/deduct above this needs confirmation
const plan = (action, description, extra = {}) => ({ kind: 'bot', action, description, ...extra });

const CAPABILITIES = [
  '🤖 **أنا البوت نفسه** — أي شيء يقدر البوت يعمله أقدر أعمله من هنا بالكلام الطبيعي (للإدارة فقط):',
  '• إشراف: باند/طرد/تايم آوت/فك تايم آوت/ميوت/فك ميوت/فك حظر/تحذير/مسح تحذيرات/حذف رسائل/قفل قناة/سلو مود/تثبيت وفك تثبيت/نيك نيم/نقل وفصل صوتي.',
  '• اقتصاد: «رصيد @فلان»، «اعطِ @فلان 500 عملة»، «اخصم من @فلان 200 عملة»، «المتجر»، «أضف للمتجر: اسم بسعر 100»، «امنح @فلان VIP ذهبي 30 يوم»، «اسحب VIP من @فلان».',
  '• فعاليات: «ابدأ سحب على جائزة كذا لمدة ساعتين»، «أنهِ السحب رقم 3»، «اعمل فعالية اسمها كذا بعد ساعتين»، «استطلاع/بطولة/تذكير/إعلان مجدول» كما قبل.',
  '• مهام وتحديات وكلانات وLFG ومباريات: «مهام @فلان»، «أضف تحدي يومي: عنوان مكافأة 100 هدف 5»، «قائمة الكلانات»، «ضم @فلان لكلان كذا»، «منشورات LFG»، «سجل مباريات @فلان».',
  '• مستويات: «اعطِ @فلان 500 XP»، «الصدارة»، «بروفايل @فلان»، «رتب المستويات».',
  '• أنظمة: تذاكر (إحصائيات/إغلاق/لوحة)، تحقق، ردود تلقائية، رسالة لاصقة، عدادات، ستار بورد، تفاعلات تلقائية، قالب سيرفر، ملخص أسبوعي، روم مؤقت، صوت مباشر (ادخل/اطلع/الحالة)، تنبيهات بث وأخبار، أعياد ميلاد، AFK، دعوات، إنجازات، بلاغات، ترفيه.',
  '• رسائل: «ابعت في قناة كذا: نص»، «ابعت DM لـ @فلان: نص» (لعضو واحد فقط — الإرسال الجماعي ممنوع).',
  'الأفعال الخطيرة (حذف/خصم كبير/حل كلان/قالب/إعداد سريع) تحتاج تأكيدًا. يمكن إيقاف «قدرات البوت الكاملة» من الداشبورد.',
].join('\n');

/** Pure-ish parse: returns a bot plan or null (null = not ours, other parsers/chat handle it). */
function parseBot(text, guild, ctx = {}) {
  const t = norm(text);
  const raw = String(text || '');
  const member = server.resolveMember(guild, raw, ctx.mentionedIds || []);
  const mentions = [...raw.matchAll(/<@!?(\d{17,20})>/g)].map((m) => guild.members?.cache?.get(m[1])).filter(Boolean);
  const channel = server.resolveTextChannel(guild, raw, ctx.mentionedChannelIds || []);
  const voiceCh = server.resolveChannel(guild, raw, ctx.mentionedChannelIds || [], [ChannelType.GuildVoice]);
  const role = server.resolveRoleAny(guild, raw, ctx.mentionedRoleIds || []);
  const n = numOf(t);
  const q = quoted(raw);
  const mid = member?.id || null;
  const mdesc = member ? '<@' + member.id + '>' : 'العضو';

  // Bulk DM: explicitly refused, never executed.
  if (/(ابعت|ارسل|ارسل|send).*(dm|خاص|رساله خاصه)/.test(t) && /(كل|جميع|الكل|all|everyone|جماعي)/.test(t)) {
    return plan('refuse_bulk_dm', 'رفض إرسال DM جماعي');
  }
  if (/(ايش|وش|شو|ماذا).*(تقدر|تستطيع|تعمل|تسوي)|قدراتك|capabilities|what can you do/.test(t)) {
    return plan('capabilities', 'عرض قدرات المساعد');
  }
  if (/^(بينق|ping|البينق)/.test(t)) return plan('ping', 'قياس زمن الاستجابة');

  // ---- moderation extras ----
  if (/(فك|الغي|الغاء|شيل).*(حظر|باند)|\bunban\b/.test(t)) {
    const id = (/\b(\d{17,20})\b/.exec(raw) || [])[1] || mid;
    return id ? plan('unban', 'فك حظر ' + id, { userId: id }) : plan('need', 'فك حظر', { ask: '⚠️ فك حظر مين؟ اكتب ID المستخدم المحظور.' });
  }
  if (/(فك|الغي|شيل).*(ميوت|كتم)|\bunmute\b/.test(t)) return plan('unmute', 'فك ميوت ' + mdesc, { memberId: mid });
  if (/(ميوت|اكتم|كتم).*(رتب|muted)|\bmute\b/.test(t) && !/تايم/.test(t)) {
    return plan('mute', 'ميوت (رتبة Muted) ' + mdesc, { memberId: mid, minutes: /(\d+)\s*(دقيق|ساع)/.test(t) ? require('./aiadmin').parseMinutes(t) : null });
  }
  if (/(فك|الغي|شيل).*(تايم ?اوت|timeout)/.test(t)) return plan('timeout_remove', 'فك تايم آوت ' + mdesc, { memberId: mid });
  if (/(مسح|احذف|امسح).*(تحذيرات|انذارات)/.test(t)) return plan('warn_clear', 'مسح تحذيرات ' + mdesc, { memberId: mid, dangerous: true });
  if (/(تحذيرات|انذارات|warns)/.test(t) && /(كم|قايمه|اعرض|شوف|عدد)/.test(t)) return plan('warn_list', 'تحذيرات ' + mdesc, { memberId: mid });
  if (/(سلو ?مود|slowmode|بطء|بطي).*(قناه|شات)?/.test(t) && /(حط|فعل|خلي|اضبط|set|ثوان|ثانيه|\d)/.test(t)) {
    return plan('slowmode', 'سلو مود ' + (n ?? 5) + ' ثانية', { channelId: channel?.id || null, seconds: Math.min(21600, n ?? 5) });
  }
  if (/(فك|الغي|شيل).*(تثبيت|بين|pin)/.test(t)) return plan('unpin', 'فك تثبيت آخر رسالة مثبتة', { channelId: channel?.id || null });
  if (/(ثبت|تثبيت|\bpin\b)/.test(t) && /(رساله|اخر|اخر|message)/.test(t)) return plan('pin', 'تثبيت آخر رسالة', { channelId: channel?.id || null });
  if (/(غير|بدل|حط).*(نيك|لقب|nickname|اسم العرض)/.test(t)) {
    const name = q || after(raw, /(?:إلى|الى|لـ|to)\s+(.{1,32})$/i);
    return plan('nickname', 'تغيير لقب ' + mdesc + ' إلى «' + (name || '') + '»', { memberId: mid, name });
  }
  if (/(شيل|امسح|الغي).*(نيك|لقب|nickname)/.test(t)) return plan('nickname', 'إزالة لقب ' + mdesc, { memberId: mid, name: null });

  // ---- voice moderation ----
  if (/(افصل|اطرد|اخرج).*(صوت|روم صوتي|فويس)|\bdisconnect\b/.test(t) && member) return plan('voice_disconnect', 'فصل ' + mdesc + ' من الصوت', { memberId: mid });
  if (/(انقل|حرك|move).*(كل|جميع)/.test(t) && /(روم|صوت|voice)/.test(t)) {
    return plan('voice_moveall', 'نقل كل أعضاء روم صوتي', { channelId: voiceCh?.id || null, dangerous: true });
  }
  if (/(انقل|حرك|\bmove\b)/.test(t) && member && voiceCh) return plan('voice_move', 'نقل ' + mdesc + ' إلى روم ' + voiceCh.name, { memberId: mid, channelId: voiceCh.id });
  if (/(اقفل|قفل|افتح|فك).*(روم صوتي|قناه صوتيه|فويس)/.test(t)) {
    return plan(/اقفل|قفل/.test(t) ? 'voice_lock' : 'voice_unlock', 'قفل/فتح روم صوتي', { channelId: voiceCh?.id || null });
  }
  if (/(حد|ليمت|limit).*(روم|صوتي|اعضاء)/.test(t) && n !== null) return plan('voice_limit', 'حد أعضاء روم صوتي: ' + n, { channelId: voiceCh?.id || null, amount: Math.min(99, n) });

  // ---- economy ----
  if (/(رصيد|فلوس|عملات|كوينز|balance)/.test(t) && /(كم|ايش|اعرض|شوف|رصيد)/.test(t) && !/(اعط|ادي|اخصم|اسحب|حول)/.test(t)) {
    return plan('balance', 'رصيد ' + mdesc, { memberId: mid });
  }
  if (/(اخصم|اسحب|انقص|خصم)/.test(t) && /(عمل|كوين|نقط|coins)/.test(t) && n) {
    return plan('coins_remove', 'خصم ' + n + ' عملة من ' + mdesc, { memberId: mid, amount: n, dangerous: n > BIG_COINS });
  }
  if (/(حول|تحويل|transfer)/.test(t) && n && mentions.length >= 2) {
    return plan('coins_transfer', 'تحويل ' + n + ' عملة من <@' + mentions[0].id + '> إلى <@' + mentions[1].id + '>',
      { memberId: mentions[0].id, memberId2: mentions[1].id, amount: n, dangerous: true });
  }
  if (/(المتجر|shop)/.test(t) && !/(اضف|ضيف|احذف|شيل|add|remove)/.test(t)) return plan('shop_list', 'عرض المتجر');
  if (/(اضف|ضيف|add).*(متجر|shop)/.test(t)) {
    const name = q || after(raw, /(?:للمتجر|متجر|shop)[:\s]+(.+?)(?:\s+بسعر|\s+سعره|\s+\d+\s*(?:عمل|كوين)|$)/i);
    return plan('shop_add', 'إضافة عنصر للمتجر: ' + (name || ''), { name, amount: n, roleId: role?.id || null });
  }
  if (/(احذف|شيل|ازل|remove).*(متجر|shop|عنصر)/.test(t) && n) return plan('shop_remove', 'حذف عنصر المتجر #' + n, { amount: n, dangerous: true });
  if (/(مخزون|انفنتوري|inventory|اغراض|اغراض)/.test(t)) return plan('inventory', 'مخزون ' + mdesc, { memberId: mid });
  if (/vip/i.test(t) && !/(صلاحيه|permission)/.test(t)) { // role-permission edits stay with the server parser
    const tier = /(ذهبي|gold)/i.test(t) ? 'gold' : /(الماسي|diamond)/i.test(t) ? 'diamond' : /(فضي|silver)/i.test(t) ? 'silver' : null;
    if (/(اسحب|شيل|الغي|revoke)/.test(t)) return plan('vip_revoke', 'سحب VIP من ' + mdesc, { memberId: mid, dangerous: true });
    if (/(امنح|اعط|ادي|grant)/.test(t)) return plan('vip_grant', 'منح VIP (' + (tier || 'silver') + ') لـ ' + mdesc, { memberId: mid, tier: tier || 'silver', amount: /(\d+)\s*(يوم|ايام|أيام)/.exec(t)?.[1] ? Number(/(\d+)\s*(يوم|ايام|أيام)/.exec(t)[1]) : 30 });
    if (/(حاله|حالة|status|عنده|معه)/.test(t)) return plan('vip_status', 'حالة VIP ' + mdesc, { memberId: mid });
    if (/(باقات|اسعار|اسعار|tiers|قايمه)/.test(t)) return plan('vip_tiers', 'باقات VIP');
  }
  if (/(استلم|اخذ|خذ).*(يومي|daily)/.test(t)) return plan('daily_claim', 'استلام المكافأة اليومية');
  if (/(استلم|اخذ|خذ).*(اسبوعي|اسبوعي|weekly)/.test(t)) return plan('weekly_claim', 'استلام المكافأة الأسبوعية');

  // ---- levels / profile / leaderboard ----
  if (/(xp|خبره|خبرة)/i.test(t) && /(اعط|ادي|ضيف|اخصم|اسحب|give)/.test(t) && n) {
    const neg = /(اخصم|اسحب)/.test(t);
    return plan('xp_give', (neg ? 'خصم ' : 'منح ') + n + ' XP ' + (neg ? 'من ' : 'لـ ') + mdesc,
      { memberId: mid, amount: neg ? -n : n, dangerous: Math.abs(n) > BIG_COINS });
  }
  if (/(صداره|leaderboard|ترتيب الاعضاء|top)/.test(t) && !/(دعوات|invites)/.test(t)) {
    const field = /(عمل|كوين|coins|فلوس)/.test(t) ? 'coins' : /(فوز|انتصار|wins)/.test(t) ? 'wins' : /(رسايل|messages)/.test(t) ? 'messages' : 'xp';
    return plan('leaderboard', 'لوحة الصدارة (' + field + ')', { field });
  }
  if (/(بروفايل|profile|ملف العضو)/.test(t)) return plan('profile', 'بروفايل ' + mdesc, { memberId: mid });
  if (/(رتب المستويات|level roles)/.test(t)) return plan('level_roles', 'رتب المستويات');
  if (/(مستوي|level|رانك|rank)/.test(t) && member && /(كم|ايش|اعرض|شوف)/.test(t)) return plan('profile', 'مستوى ' + mdesc, { memberId: mid });

  // ---- giveaways ----
  if (/(سحب|سحوبات|قيف ?اواي|giveaway)/.test(t)) {
    if (/(اعاده|اعادة|reroll)/.test(t)) return plan('gw_reroll', 'إعادة سحب #' + (n || 'الأخير'), { amount: n });
    if (/(انه|انه|اقفل|end)/.test(t)) return plan('gw_end', 'إنهاء سحب #' + (n || 'الأخير'), { amount: n, dangerous: true });
    if (/(قايمه|نشط|اعرض|list)/.test(t)) return plan('gw_list', 'السحوبات النشطة');
    if (/(ابدا|ابدا|اعمل|انشي|start)/.test(t)) {
      const prize = q || after(raw, /(?:على|جائزة|جائزه|prize)[:\s]+(.+?)(?:\s+لمدة|\s+لمده|\s+في قناة|\s+في قناه|$)/i);
      return plan('gw_start', 'بدء سحب على «' + (prize || '') + '»', { name: prize, channelId: channel?.id || null, minutes: require('./aiadmin').parseMinutes(t), amount: /(\d+)\s*(فائز|فائزين|winners)/.exec(t)?.[1] ? Number(/(\d+)\s*(فائز|فائزين|winners)/.exec(t)[1]) : 1 });
    }
  }

  // ---- events ----
  if (/(فعاليه|فعاليات|event)/.test(t)) {
    if (/(قايمه|اعرض|list|القادمه|القادمة)/.test(t)) return plan('event_list', 'الفعاليات');
    if (/(افتح|open)/.test(t)) return plan('event_open', 'فتح فعالية #' + (n || ''), { amount: n, name: q });
    if (/(اقفل|اغلق|اغلق|close)/.test(t)) return plan('event_close', 'إغلاق فعالية #' + (n || ''), { amount: n, name: q });
    if (/(اعمل|انشي|اضف|create)/.test(t)) {
      const name = q || after(raw, /(?:اسمها|اسمه|name)[:\s]+(.+?)(?:\s+بعد|\s+الساعه|\s+الساعة|\s+في قناة|\s+في قناه|$)/i);
      return plan('event_create', 'إنشاء فعالية «' + (name || '') + '»', { name, channelId: channel?.id || null, minutes: require('./aiadmin').parseMinutes(t) });
    }
  }

  // ---- quests / challenges ----
  if (/(مهام|quests)/.test(t)) {
    if (/(استلم|اجمع|claim)/.test(t)) return plan('quests_claim', 'استلام مكافآت مهام ' + mdesc, { memberId: mid });
    return plan('quests_view', 'مهام ' + mdesc, { memberId: mid });
  }
  if (/(تحدي|تحديات|challenge)/.test(t) && !/(نكت|ترفيه)/.test(t)) {
    if (/(اضف|ضيف|انشي|اعمل|add)/.test(t)) {
      const title = q || after(raw, /(?:تحدي|challenge)(?:\s+(?:يومي|اسبوعي|أسبوعي))?[:\s]+(.+?)(?:\s+مكافأ|\s+مكافا|\s+هدف|$)/i);
      const reward = /مكافا[ةه]?\s*(\d+)/.exec(t)?.[1];
      const target = /هدف\s*(\d+)/.exec(t)?.[1];
      return plan('challenge_add', 'إضافة تحدي «' + (title || '') + '»',
        { name: title, amount: reward ? Number(reward) : 100, target: target ? Number(target) : 1, period: /اسبوعي|اسبوعي|weekly/.test(t) ? 'weekly' : 'daily' });
    }
    if (/(احذف|شيل|remove)/.test(t) && n) return plan('challenge_remove', 'حذف تحدي مخصص #' + n, { amount: n, dangerous: true });
    if (/(قايمه|اعرض|list|مخصص)/.test(t)) return plan('challenge_list', 'التحديات المخصصة');
  }

  // ---- clans ----
  if (/(كلان|clan)/.test(t)) {
    if (/(حل|احذف|disband)/.test(t)) return plan('clan_disband', 'حل كلان', { name: q || after(raw, /(?:كلان|clan)[:\s]+(.+)$/i), dangerous: true });
    if (/(ضم|اضف|add)/.test(t) && member) return plan('clan_add', 'ضم ' + mdesc + ' إلى كلان', { memberId: mid, name: q || after(raw, /(?:لكلان|الى كلان|إلى كلان|كلان)[:\s]+(.+)$/i) });
    if (/(اطرد|شيل|اخرج|remove)/.test(t) && member) return plan('clan_remove', 'إخراج ' + mdesc + ' من كلانه', { memberId: mid });
    if (/(رقي|رقّي|promote)/.test(t) && member) return plan('clan_promote', 'ترقية ' + mdesc + ' في كلانه', { memberId: mid });
    if (/(نزل|نزّل|demote)/.test(t) && member) return plan('clan_demote', 'تنزيل ' + mdesc + ' في كلانه', { memberId: mid });
    if (/(انشي|اعمل|create)/.test(t)) {
      const name = q || after(raw, /(?:اسمه|اسمها|name)[:\s]+(.+?)(?:\s+تاق|\s+tag|$)/i);
      const tag = after(raw, /(?:تاق|tag)[:\s]+(\S{2,5})/i);
      const game = /fortnite|فورت/.test(t) ? 'fortnite' : /free ?fire|فري ?فاير/.test(t) ? 'freefire' : /gta/.test(t) ? 'gta' : 'fortnite';
      return plan('clan_create', 'إنشاء كلان «' + (name || '') + '» [' + (tag || '') + ']', { name, tag, game });
    }
    if (/(قايمه|ترتيب|list|اعرض)/.test(t)) return plan('clan_list', 'قايمه الكلانات');
    if (/(معلومات|info)/.test(t)) return plan('clan_info', 'معلومات كلان', { name: q || after(raw, /(?:كلان|clan)[:\s]+(.+)$/i), memberId: mid });
  }

  // ---- LFG / matches ----
  if (/(lfg|ابحث عن فريق|بحث عن فريق|منشورات الفريق)/i.test(t)) {
    if (/(اقفل|اغلق|close)/.test(t)) return plan('lfg_close', 'إغلاق منشور LFG #' + (n || ''), { amount: n });
    if (/(انشي|اعمل|create|ابحث)/.test(t) && /(فريق|lfg)/i.test(t) && !/(قايمه|اعرض)/.test(t)) {
      const game = /fortnite|فورت/.test(t) ? 'fortnite' : /free ?fire|فري ?فاير/.test(t) ? 'freefire' : /gta/.test(t) ? 'gta' : 'fortnite';
      return plan('lfg_create', 'إنشاء منشور LFG (' + game + ')', { game, amount: /(\d+)\s*(لاعب|players|slots)/.exec(t)?.[1] ? Number(/(\d+)\s*(لاعب|players|slots)/.exec(t)[1]) : 4 });
    }
    return plan('lfg_list', 'منشورات LFG المفتوحة');
  }
  if (/(مباريات|مباراه|مباراة|match)/.test(t)) {
    if (/(سجل|سجّل|record)/.test(t) && mentions.length >= 2) {
      const sc = /(\d{1,3})\s*[-:]\s*(\d{1,3})/.exec(t);
      return plan('match_record', 'تسجيل مباراة <@' + mentions[0].id + '> ضد <@' + mentions[1].id + '>',
        { memberId: mentions[0].id, memberId2: mentions[1].id, amount: sc ? Number(sc[1]) : 0, target: sc ? Number(sc[2]) : 0, dangerous: true });
    }
    return plan('match_history', 'سجل مباريات ' + mdesc, { memberId: mid });
  }
  return parseBotMore(text, guild, ctx, { t, raw, member, mentions, channel, voiceCh, role, n, q, mid, mdesc });
}

function parseBotMore(text, guild, ctx, x) {
  const { t, raw, member, channel, role, n, q, mid, mdesc } = x;

  // ---- tickets ----
  if (/(تذكره|تذكرة|تذاكر|ticket)/.test(t)) {
    if (/(لوحه|لوحة|panel)/.test(t)) return plan('ticket_panel', 'نشر لوحة التذاكر', { channelId: channel?.id || null });
    if (/(اقفل|اغلق|اغلق|close)/.test(t)) return plan('ticket_close', 'إغلاق تذاكر ' + mdesc, { memberId: mid, amount: n, dangerous: true });
    if (/(احصاييات|stats)/.test(t)) return plan('ticket_stats', 'إحصائيات التذاكر'); // «كم تذكرة مفتوحة؟» stays with the info tools
  }

  // ---- verification ----
  if (/(تحقق|verification|verify)/.test(t)) {
    if (/(لوحه|لوحة|panel)/.test(t)) return plan('verify_panel', 'نشر لوحة التحقق', { channelId: channel?.id || null });
    if (/(وافق|اعتمد|approve|وثق|وثّق)/.test(t) && member) return plan('verify_approve', 'اعتماد تحقق ' + mdesc, { memberId: mid });
    if (/(اعداد|اعداد|setup|فعل|فعّل)/.test(t)) return plan('verify_setup', 'إعداد التحقق', { roleId: role?.id || null, channelId: channel?.id || null });
    if (/(حاله|حالة|معلق|pending)/.test(t)) return plan('verify_status', 'حالة تحقق ' + mdesc, { memberId: mid });
  }

  // ---- autoresponders / autoreact / sticky / counters / starboard ----
  if (/(ردود (?:ال)?تلقاييه|autoresponder|رد تلقايي)/.test(t)) {
    if (/(اضف|ضيف|add)/.test(t)) {
      const parts = q ? q.split(/\s*(?:=>|->|:)\s*/) : [];
      return plan('autoresp_add', 'إضافة رد تلقايي', { name: parts[0] || null, text: parts[1] || null });
    }
    if (/(احذف|شيل|remove)/.test(t) && n) return plan('autoresp_remove', 'حذف رد تلقايي #' + n, { amount: n, dangerous: true });
    return plan('autoresp_list', 'الردود التلقائية');
  }
  if (/(تفاعلات (?:ال)?تلقاييه|تفاعل تلقايي|autoreact)/.test(t)) {
    if (/(اضف|ضيف|add)/.test(t)) {
      const parts = q ? q.split(/\s*(?:=>|->|:)\s*/) : [];
      return plan('autoreact_add', 'إضافة تفاعل تلقائي', { name: parts[0] || null, text: parts[1] || null });
    }
    if (/(احذف|شيل|remove)/.test(t) && n) return plan('autoreact_remove', 'حذف تفاعل تلقايي #' + n, { amount: n, dangerous: true });
    return plan('autoreact_list', 'التفاعلات التلقائية');
  }
  if (/(لاصقه|لاصقة|sticky)/.test(t)) {
    if (/(شيل|احذف|الغي|remove)/.test(t)) return plan('sticky_remove', 'إزالة الرسالة اللاصقة');
    return plan('sticky_set', 'تعيين رسالة لاصقة', { channelId: channel?.id || null, text: q || after(raw, /(?:لاصقة|لاصقه|sticky)[:\s]+(.+)$/i) });
  }
  if (/(قنوات العدادات|العدادات|counters|قنوات احصاييات)/.test(t)) {
    if (/(اوقف|اوقف|عطل|off)/.test(t)) return plan('counters_off', 'إيقاف العدادات');
    return plan('counters_setup', 'إعداد قنوات العدادات');
  }
  if (/(ستار ?بورد|starboard|افضل الرسايل|افضل الرسايل)/.test(t)) {
    return plan('starboard_setup', 'إعداد الستار بورد', { channelId: channel?.id || null, amount: n });
  }
  if (/(تثبيت تلقايي|autopin)/.test(t)) {
    if (/(احذف|شيل|remove)/.test(t) && n) return plan('autopin_remove', 'حذف قاعدة تثبيت تلقايي #' + n, { amount: n, dangerous: true });
    return plan('autopin_list', 'قواعد التثبيت التلقائي');
  }

  // ---- setup template / quick / summary ----
  if (/(قوالب|قالب سيرفر|templates)/.test(t) && /(اعرض|قايمه|ايش|list)/.test(t)) return plan('template_list', 'قوالب السيرفر');
  if (/(طبق|طبّق|استخدم|apply).*(قالب|template)/.test(t)) {
    const type = /(قيمنق|gaming|العاب|العاب)/.test(t) ? 'gaming' : /(مجتمع|community)/.test(t) ? 'community'
      : /(دراسه|دراسة|study)/.test(t) ? 'study' : /(انمي|انمي|anime)/.test(t) ? 'anime' : /(دعم|support)/.test(t) ? 'support' : null;
    return plan('template_apply', 'تطبيق قالب سيرفر (' + (type || '?') + ') — يضيف فقط ولا يحذف', { name: type, dangerous: true });
  }
  if (/(اعداد سريع|اعداد سريع|setup quick|جهز السيرفر|تجهيز سريع)/.test(t)) {
    return plan('setup_quick', 'الإعداد السريع (إنشاء قنوات/رتب البوت)', { dangerous: true });
  }
  if (/(ملخص (?:ال)?اسبوعي|weekly summary)/.test(t)) {
    if (/(اعداد|اعداد|setup|جدول)/.test(t)) return plan('summary_setup', 'إعداد الملخص الأسبوعي', { channelId: channel?.id || null });
    return plan('summary_now', 'نشر الملخص الأسبوعي الآن', { channelId: channel?.id || null });
  }

  // ---- temp voice / voice-ai ----
  if (/(روم موقت|رومي الموقت|temp ?voice)/.test(t)) {
    if (/(اقفل|قفل)/.test(t)) return plan('tempvoice_lock', 'قفل الروم المؤقت');
    if (/(افتح|فك)/.test(t)) return plan('tempvoice_unlock', 'فتح الروم المؤقت');
    if (/(حد|ليمت|limit)/.test(t) && n !== null) return plan('tempvoice_limit', 'حد الروم المؤقت: ' + n, { amount: Math.min(99, n) });
    if (/(اسم|سمي|rename)/.test(t)) return plan('tempvoice_rename', 'تسمية الروم المؤقت', { name: q || after(raw, /(?:إلى|الى|to)[:\s]+(.+)$/i) });
    if (/(اسمح|permit)/.test(t) && member) return plan('tempvoice_permit', 'السماح لـ ' + mdesc + ' بدخول الروم المؤقت', { memberId: mid });
    if (/(اطرد|kick)/.test(t) && member) return plan('tempvoice_kick', 'طرد ' + mdesc + ' من الروم المؤقت', { memberId: mid });
    if (/(امتلاك|claim|خد الروم|خذ الروم)/.test(t)) return plan('tempvoice_claim', 'امتلاك الروم المؤقت');
  }
  if (/(صوت مباشر|الصوت المباشر|voice ?ai|تكلم صوتي|ادخل الروم وتكلم|اخرج من الروم)/.test(t)) {
    if (/(اخرج|اطلع|leave|وقف)/.test(t)) return plan('voiceai_leave', 'إخراج الصوت المباشر من الروم');
    if (/(حاله|حالة|status)/.test(t)) return plan('voiceai_status', 'حالة الصوت المباشر');
    if (/(ادخل|join|ابدا|ابدا)/.test(t)) return plan('voiceai_join', 'دخول الصوت المباشر لرومك');
  }

  // ---- streams / news ----
  if (/(بث|ستريم|streams|تنبيهات البث|صانع محتوي|صناع المحتوي)/.test(t)) {
    if (/(اضف|تابع|add|follow)/.test(t)) {
      const platform = /twitch|تويتش/.test(t) ? 'twitch' : /kick|كيك/.test(t) ? 'kick' : /reddit|ريديت/.test(t) ? 'reddit' : 'youtube';
      const input = q || (raw.match(/https?:\/\/\S+/) || [])[0] || after(raw, /(?:تابع|اضف|add)[:\s]+(?:قناة\s+)?(\S+)$/i);
      return plan('streams_add', 'متابعة صانع محتوى (' + platform + ')', { platform, name: input });
    }
    if (/(احذف|شيل|الغي متابعه|remove)/.test(t)) return plan('streams_remove', 'إلغاء متابعة صانع محتوى #' + (n || ''), { amount: n, name: q, dangerous: true });
    if (/(اعداد|اعداد|setup|قناه التنبيهات|قناة التنبيهات)/.test(t)) return plan('streams_setup', 'إعداد قناة تنبيهات البث', { channelId: channel?.id || null });
    if (/(قايمه|اعرض|list|مين نتابع)/.test(t)) return plan('streams_list', 'صناع المحتوى المتابَعون');
  }
  if (/(اخبار|اخبار|news)/.test(t) && /(اخر|اخر|جديد|latest|افحص|check|اعرض|جيب)/.test(t)) {
    const game = /fortnite|فورت/.test(t) ? 'fortnite' : /free ?fire|فري ?فاير/.test(t) ? 'freefire' : /gta/.test(t) ? 'gta' : 'fortnite';
    return plan('news_latest', 'آخر أخبار ' + game, { game });
  }

  // ---- birthdays / afk / invites / achievements / reports ----
  if (/(عيد ميلاد|اعياد (?:ال)?ميلاد|birthday)/.test(t)) {
    if (/(قايمه|اعرض|list|القادمه|القادمة)/.test(t)) return plan('birthday_list', 'أعياد الميلاد');
    if (/(احذف|شيل|remove)/.test(t) && member) return plan('birthday_remove', 'حذف عيد ميلاد ' + mdesc, { memberId: mid });
    if (/(حط|سجل|سجّل|set)/.test(t) && member) {
      const d = /(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?/.exec(t);
      return plan('birthday_set', 'تسجيل عيد ميلاد ' + mdesc, { memberId: mid, amount: d ? Number(d[1]) : null, target: d ? Number(d[2]) : null, year: d?.[3] ? Number(d[3]) : null });
    }
    if (/(اعداد|اعداد|setup|قناه|قناة)/.test(t)) return plan('birthday_setup', 'إعداد قناة أعياد الميلاد', { channelId: channel?.id || null });
    return plan('birthday_view', 'عيد ميلاد ' + mdesc, { memberId: mid });
  }
  if (/\bafk\b|بعيد عن الكيبورد/.test(t)) {
    if (/(قايمه|مين|اعرض|list)/.test(t)) return plan('afk_list', 'الأعضاء AFK');
    if (/(شيل|الغي|رجعت|clear)/.test(t)) return plan('afk_clear', 'إلغاء AFK');
    return plan('afk_set', 'تعيين AFK', { text: q || after(raw, /afk[:\s]+(.+)$/i) || '—' });
  }
  if (/(دعوات|invites)/.test(t)) {
    if (/(صداره|صدارة|top|ترتيب|اكثر|اكثر)/.test(t)) return plan('invites_top', 'صدارة الدعوات');
    return plan('invites_view', 'دعوات ' + mdesc, { memberId: mid });
  }
  if (/(انجازات|انجازات|achievements)/.test(t)) {
    if (/(زامن|sync|حدث|حدّث)/.test(t)) return plan('achievements_sync', 'مزامنة إنجازات ' + mdesc, { memberId: mid });
    return plan('achievements_view', 'إنجازات ' + mdesc, { memberId: mid });
  }
  if (/(بلاغات|reports)/.test(t)) {
    if (/(اقفل|اغلق|حل|resolve|close)/.test(t) && n) return plan('report_close', 'إغلاق بلاغ #' + n, { amount: n, dangerous: true });
    return plan('reports_list', 'البلاغات المعلقة');
  }

  // ---- fun ----
  if (/(نكته|نكتة|joke)/.test(t)) return plan('fun_joke', 'نكتة');
  if (/(ملك ولا كتابه|ملك او كتابة|coin ?flip|رمي عمله|رمي عملة)/.test(t)) return plan('fun_coin', 'ملك أو كتابة');
  if (/(عجله الحظ|عجلة الحظ|wheel)/.test(t)) return plan('fun_wheel', 'عجلة الحظ');
  if (/(قيمني|قيم|rate)/.test(t) && member) return plan('fun_rate', 'تقييم ' + mdesc, { memberId: mid });

  // ---- send message / DM (single member only) ----
  if (/(ابعت|ارسل|ارسل|send)/.test(t) && /(dm|خاص|رساله خاصه|رسالة خاصة)/.test(t)) {
    const body = q || after(raw, /[:：]\s*(.+)$/);
    return plan('dm_member', 'إرسال DM إلى ' + mdesc + ': «' + String(body || '').slice(0, 120) + '»',
      { memberId: mid, text: body, dangerous: true });
  }
  if (/(ابعت|ارسل|ارسل|انشر|send)/.test(t) && channel) {
    const body = q || after(raw, /[:：]\s*(.+)$/);
    if (body) return plan('send_message', 'إرسال رسالة في #' + channel.name + ': «' + body.slice(0, 120) + '»',
      { channelId: channel.id, text: body, dangerous: true });
  }
  if (/(استطلاع|poll)/.test(t) && /(انه|انه|اقفل|end)/.test(t)) return plan('poll_end', 'إنهاء استطلاع #' + (n || ''), { amount: n, dangerous: true });
  return null;
}

const needMember = '⚠️ ما لقيت العضو المقصود. منشنه في الأمر عشان أكون متأكد.';
const needChannel = '⚠️ ما لقيت القناة المقصودة. منشنها بـ # أو اكتب اسمها بالضبط.';

/** Execute a validated bot plan. ctx: { guild, channel, invoker }. Returns Arabic result text. */
async function executeBot(plan, ctx) {
  const { guild, channel, invoker } = ctx;
  const g = guild.id;
  const client = guild.client || { guilds: { cache: new Map([[g, guild]]) }, user: guild.members?.me?.user };
  const member = plan.memberId ? guild.members.cache.get(plan.memberId)
    || await guild.members.fetch?.(plan.memberId).catch(() => null) : null;
  const member2 = plan.memberId2 ? guild.members.cache.get(plan.memberId2) : null;
  const targetCh = plan.channelId ? guild.channels.cache.get(plan.channelId) : null;
  const s = settings.get(g);
  const reason = 'مساعد الإدارة (طلب <@' + invoker.id + '>)';
  try {
    switch (plan.action) {
      case 'refuse_bulk_dm': return '⛔ إرسال DM جماعي ممنوع (سبام ومخالفة لقواعد Discord). أقدر أبعت لعضو واحد محدد، أو أنشر إعلانًا في قناة.';
      case 'capabilities': return CAPABILITIES;
      case 'need': return plan.ask;
      case 'ping': return '🏓 موجود وشغال. زمن استجابة البوابة: ' + Math.max(0, Math.round(client.ws?.ping || 0)) + 'ms.';
      case 'unban': {
        const ban = await guild.bans.fetch(plan.userId).catch(() => null);
        if (!ban) return '⚠️ المستخدم ده مش محظور أصلًا (أو ID غلط).';
        await guild.members.unban(plan.userId, reason);
        repo.moderation.addCase(g, 'unban', plan.userId, invoker.id, reason);
        return '✅ فكيت حظر ' + (ban.user?.tag || plan.userId) + '.';
      }
      case 'mute': case 'unmute': {
        if (!member) return needMember;
        const key = perms.canModerate(invoker, member, guild.members.me);
        if (key) return '⛔ ما أقدر أنفذ على هذا العضو (رتبته أعلى منك أو من البوت).';
        const role = await require('./moderation').ensureMutedRole(guild);
        if (plan.action === 'unmute') {
          await member.roles.remove(role, reason);
          if (member.voice?.channel) await member.voice.setMute(false).catch(() => {});
          repo.moderation.cancelActions(g, member.id, 'unmute');
          repo.moderation.addCase(g, 'unmute', member.id, invoker.id, reason);
          return '🔊 فكيت ميوت <@' + member.id + '>.';
        }
        await member.roles.add(role, reason);
        if (member.voice?.channel) await member.voice.setMute(true, reason).catch(() => {});
        repo.moderation.addCase(g, 'mute', member.id, invoker.id, reason, plan.minutes ? plan.minutes * 60_000 : null);
        repo.moderation.cancelActions(g, member.id, 'unmute');
        if (plan.minutes) repo.moderation.schedule(g, member.id, 'unmute', Date.now() + plan.minutes * 60_000);
        return '🔇 ميوت <@' + member.id + '>' + (plan.minutes ? ' لمدة ' + plan.minutes + ' دقيقة.' : ' (بدون مدة).');
      }
      case 'timeout_remove': {
        if (!member) return needMember;
        await member.timeout(null, reason);
        repo.moderation.addCase(g, 'untimeout', member.id, invoker.id, reason);
        return '✅ فكيت التايم آوت عن <@' + member.id + '>.';
      }
      case 'warn_list': {
        if (!member) return needMember;
        const rows = repo.moderation.listWarns(g, member.id);
        return rows.length ? '⚠️ تحذيرات <@' + member.id + '> (' + rows.length + '):\n'
          + rows.slice(0, 10).map((r) => '`#' + r.id + '` ' + String(r.reason).slice(0, 100)).join('\n')
          : '✅ <@' + member.id + '> ما عنده تحذيرات.';
      }
      case 'warn_clear': {
        if (!member) return needMember;
        const n = repo.moderation.clearWarns(g, member.id);
        repo.moderation.addCase(g, 'warn_clear', member.id, invoker.id, reason);
        return '🧹 مسحت ' + n + ' تحذير من <@' + member.id + '>.';
      }
      case 'slowmode': {
        const ch = targetCh || channel;
        if (!ch?.setRateLimitPerUser) return needChannel;
        await ch.setRateLimitPerUser(plan.seconds, reason);
        return '🐢 سلو مود #' + ch.name + ': ' + plan.seconds + ' ثانية' + (plan.seconds ? '.' : ' (اتقفل).');
      }
      case 'pin': case 'unpin': {
        const ch = targetCh || channel;
        if (!ch?.messages?.fetch) return needChannel;
        if (plan.action === 'pin') {
          const msgs = await ch.messages.fetch({ limit: 5 });
          const msg = [...msgs.values()].find((m) => !m.author?.bot) || [...msgs.values()][0];
          if (!msg) return '⚠️ ما في رسالة أثبتها في #' + ch.name + '.';
          await msg.pin(reason);
          return '📌 ثبتّ آخر رسالة في #' + ch.name + '.';
        }
        const pinned = await ch.messages.fetchPinned();
        const msg = [...pinned.values()][0];
        if (!msg) return '⚠️ ما في رسائل مثبتة في #' + ch.name + '.';
        await msg.unpin(reason);
        return '📌 فكيت تثبيت أحدث رسالة مثبتة في #' + ch.name + '.';
      }
      case 'nickname': {
        if (!member) return needMember;
        if (plan.name !== null && !plan.name) return '⚠️ اللقب الجديد إيش؟ اكتبه بين «» أو بعد «إلى».';
        if (!member.manageable && member.id !== guild.ownerId) return '⛔ ما أقدر أغير لقب هذا العضو (رتبته أعلى من البوت).';
        await member.setNickname(plan.name ? plan.name.slice(0, 32) : null, reason);
        return plan.name ? '✏️ لقب <@' + member.id + '> بقى «' + plan.name.slice(0, 32) + '».' : '✏️ شلت لقب <@' + member.id + '>.';
      }
      case 'voice_disconnect': {
        if (!member?.voice?.channel) return '⚠️ العضو مش في روم صوتي.';
        await member.voice.setChannel(null, reason);
        return '🔌 فصلت <@' + member.id + '> من الصوت.';
      }
      case 'voice_move': {
        if (!member?.voice?.channel) return '⚠️ العضو مش في روم صوتي.';
        if (!targetCh) return needChannel;
        await member.voice.setChannel(targetCh, reason);
        return '🔊 نقلت <@' + member.id + '> إلى ' + targetCh.name + '.';
      }
      case 'voice_moveall': {
        const from = invoker.voice?.channel;
        if (!from) return '⚠️ ادخل الروم الصوتي المصدر الأول، واذكر روم الوجهة.';
        if (!targetCh || targetCh.id === from.id) return '⚠️ اذكر روم وجهة مختلف عن رومك الحالي.';
        let n = 0;
        for (const m of from.members.values()) { await m.voice.setChannel(targetCh, reason).then(() => n++).catch(() => {}); }
        return '🔊 نقلت ' + n + ' عضو إلى ' + targetCh.name + '.';
      }
      case 'voice_lock': case 'voice_unlock': {
        const ch = targetCh || invoker.voice?.channel;
        if (!ch?.permissionOverwrites) return '⚠️ اذكر الروم الصوتي أو ادخله.';
        await ch.permissionOverwrites.edit(guild.roles.everyone, { Connect: plan.action === 'voice_lock' ? false : null });
        return (plan.action === 'voice_lock' ? '🔒 قفلت روم ' : '🔓 فتحت روم ') + ch.name + '.';
      }
      case 'voice_limit': {
        const ch = targetCh || invoker.voice?.channel;
        if (!ch?.setUserLimit) return '⚠️ اذكر الروم الصوتي أو ادخله.';
        await ch.setUserLimit(plan.amount, reason);
        return '👥 حد أعضاء ' + ch.name + ': ' + (plan.amount || '∞') + '.';
      }
      // ---- economy ----
      case 'balance': {
        const who = member || invoker;
        const row = repo.members.get(g, who.id);
        return '🪙 رصيد <@' + who.id + '>: **' + row.coins + '** عملة (مستوى ' + row.level + '، XP ' + row.xp + ').';
      }
      case 'coins_remove': {
        if (!member) return needMember;
        const bal = repo.members.addCoins(g, member.id, -plan.amount);
        return '🪙 خصمت ' + plan.amount + ' عملة من <@' + member.id + '> — رصيده الآن ' + bal + '.';
      }
      case 'coins_transfer': {
        if (!member || !member2) return needMember;
        require('./economy').transfer(g, member.id, member2.id, plan.amount);
        return '🪙 حولت ' + plan.amount + ' عملة من <@' + member.id + '> إلى <@' + member2.id + '>.';
      }
      case 'shop_list': {
        const items = repo.economy.listItems(g);
        return items.length ? '🛒 **المتجر**:\n' + items.slice(0, 20).map((i) => '`#' + i.id + '` **' + i.name + '** — ' + i.price + ' عملة (' + i.type + ')').join('\n')
          : '🛒 المتجر فاضي. أضف عنصرًا: «أضف للمتجر: اسم بسعر 100».';
      }
      case 'shop_add': {
        if (!plan.name || !plan.amount) return '⚠️ صيغة الإضافة: «أضف للمتجر: اسم العنصر بسعر 100» (واذكر رتبة لو العنصر رتبة).';
        const id = repo.economy.addItem(g, { name: plan.name.slice(0, 100), type: plan.roleId ? 'role' : 'custom', price: plan.amount, roleId: plan.roleId });
        return '🛒 أضفت للمتجر `#' + id + '` **' + plan.name + '** بسعر ' + plan.amount + ' عملة.';
      }
      case 'shop_remove': {
        if (!repo.economy.removeItem(g, plan.amount)) return '⚠️ ما لقيت عنصر متجر #' + plan.amount + '.';
        return '🛒 حذفت عنصر المتجر #' + plan.amount + '.';
      }
      case 'inventory': {
        const who = member || invoker;
        const rows = repo.economy.inventory(g, who.id);
        return rows.length ? '🎒 مخزون <@' + who.id + '>:\n' + rows.slice(0, 20).map((r) => '• ' + (r.name || '#' + r.item_id)).join('\n')
          : '🎒 مخزون <@' + who.id + '> فاضي.';
      }
      case 'vip_status': {
        const who = member || invoker;
        const row = repo.members.get(g, who.id);
        return row.vip_tier ? '💎 <@' + who.id + '> VIP **' + row.vip_tier + '**' + (row.vip_expires ? ' حتى <t:' + Math.floor(row.vip_expires / 1000) + ':D>' : ' (دائم)') + '.'
          : '💎 <@' + who.id + '> ما عنده VIP.';
      }
      case 'vip_tiers': {
        const tiers = require('./rates').vipTiers(g);
        return '💎 **باقات VIP**:\n' + Object.entries(tiers).map(([k, v]) => v.emoji + ' **' + k + '** — ' + v.price + ' عملة / ' + v.days + ' يوم').join('\n');
      }
      case 'vip_grant': {
        if (!member) return needMember;
        await require('./economy').grantVip(member, plan.tier, plan.amount, 'granted');
        return '💎 منحت <@' + member.id + '> VIP **' + plan.tier + '** لمدة ' + plan.amount + ' يوم.';
      }
      case 'vip_revoke': {
        if (!member) return needMember;
        repo.members.update(g, member.id, { vip_tier: null, vip_expires: null, vip_source: null });
        if (s.roles.vip) await member.roles.remove(s.roles.vip).catch(() => {});
        return '💎 سحبت VIP من <@' + member.id + '>.';
      }
      case 'daily_claim': {
        const r = require('./economy').claimDaily(g, invoker.id);
        return '🎁 استلمت اليومي: +' + r.amount + ' عملة (سلسلة ' + r.streak + ' يوم) — رصيدك ' + r.balance + '.';
      }
      case 'weekly_claim': {
        const r = require('./economy').claimWeekly(g, invoker.id);
        return '🎁 استلمت الأسبوعي: +' + r.amount + ' عملة — رصيدك ' + r.balance + '.';
      }
      // ---- levels ----
      case 'xp_give': {
        if (!member) return needMember;
        const leveling = require('./leveling');
        const row = repo.members.get(g, member.id);
        const xp = Math.max(0, row.xp + plan.amount);
        const { level } = leveling.levelFromXp(xp);
        repo.members.update(g, member.id, { xp, level });
        if (level > row.level) await leveling.onLevelUp(member, level, channel, row.level).catch((e) => logger.warn('[aiadminBot] levelup', e.message));
        else await leveling.syncLevelRoles(member, level).catch(() => {});
        return '⚡ ' + (plan.amount >= 0 ? 'منحت' : 'خصمت') + ' ' + Math.abs(plan.amount) + ' XP ' + (plan.amount >= 0 ? 'لـ' : 'من') + ' <@' + member.id + '> — مستواه الآن ' + level + ' (' + xp + ' XP).';
      }
      case 'leaderboard': {
        const rows = repo.members.top(g, plan.field, 10);
        const label = { xp: 'XP', coins: 'عملة', wins: 'فوز', messages: 'رسالة' }[plan.field];
        return rows.length ? '🏆 **الصدارة (' + label + ')**:\n' + rows.map((r, i) => (i + 1) + '. <@' + r.user_id + '> — ' + r[plan.field]).join('\n')
          : '🏆 ما في بيانات صدارة بعد.';
      }
      case 'profile': {
        const who = member || invoker;
        const row = repo.members.get(g, who.id);
        const clan = repo.clans.memberClan(g, who.id);
        return '👤 **<@' + who.id + '>** — مستوى ' + row.level + ' (' + row.xp + ' XP) • 🪙 ' + row.coins
          + ' • 🏆 ' + row.wins + 'W/' + row.losses + 'L • 💬 ' + row.messages + ' رسالة'
          + (row.vip_tier ? ' • 💎 VIP ' + row.vip_tier : '') + (clan ? ' • 🛡️ [' + clan.tag + '] ' + clan.name : '')
          + ' • ترتيب XP: #' + repo.members.rankOf(g, who.id, 'xp') + '.';
      }
      case 'level_roles': {
        const rows = repo.economy.levelRoles(g);
        return rows.length ? '🎖️ **رتب المستويات**:\n' + rows.map((r) => 'مستوى ' + r.level + ' → <@&' + r.role_id + '>').join('\n')
          : '🎖️ ما في رتب مستويات مضبوطة (من /levels role-add أو الداشبورد).';
      }
      default: return executeBotMore(plan, ctx, { member, member2, targetCh, client, s, reason });
    }
  } catch (e) {
    logger.warn('[aiadminBot] ' + plan.action + ' failed: ' + e.message);
    return '😅 فشل التنفيذ: ' + String(e.message).slice(0, 160);
  }
}

async function executeBotMore(plan, ctx, x) {
  const { guild, channel, invoker } = ctx;
  const { member, targetCh, client, s, reason } = x;
  const g = guild.id;
  switch (plan.action) {
    case 'gw_list': {
      const rows = repo.giveaways.active(g);
      return rows.length ? '🎁 **السحوبات النشطة**:\n' + rows.map((r) => '`#' + r.id + '` **' + r.prize + '** — ينتهي <t:' + Math.floor(r.ends_at / 1000) + ':R> في <#' + r.channel_id + '>').join('\n')
        : '🎁 ما في سحوبات نشطة.';
    }
    case 'gw_start': {
      if (!plan.name) return '⚠️ الجائزة إيش؟ مثال: «ابدأ سحب على نيترو لمدة ساعتين».';
      const ch = targetCh || guild.channels.cache.get(s.channels.giveaways) || channel;
      const dur = Math.max(1, plan.minutes || 60) * 60_000;
      const id = repo.giveaways.create({ guildId: g, channelId: ch.id, prize: plan.name.slice(0, 200), winners: Math.min(20, plan.amount || 1), endsAt: Date.now() + dur, hostId: invoker.id });
      const msg = await ch.send(require('./giveaways').render(g, repo.giveaways.get(id)));
      repo.giveaways.setMessage(id, msg.id);
      return '🎁 بدأت سحب `#' + id + '` على **' + plan.name + '** في <#' + ch.id + '> لمدة ' + (plan.minutes || 60) + ' دقيقة.';
    }
    case 'gw_end': case 'gw_reroll': {
      const gw = plan.amount ? repo.giveaways.get(plan.amount) : repo.giveaways.recent(g, 1)[0];
      if (!gw || gw.guild_id !== g) return '⚠️ ما لقيت السحب المقصود.';
      if (plan.action === 'gw_reroll' && !gw.ended) return '⚠️ السحب #' + gw.id + ' لسه ما انتهى.';
      await require('./giveaways').end(client, gw.id, plan.action === 'gw_reroll');
      return '🎁 ' + (plan.action === 'gw_reroll' ? 'أعدت سحب' : 'أنهيت') + ' السحب #' + gw.id + ' (' + gw.prize + ').';
    }
    case 'event_list': {
      const rows = repo.events.list(g);
      return rows.length ? '📅 **الفعاليات**:\n' + rows.map((e) => '`#' + e.id + '` **' + e.name + '** — ' + e.status + ' • <t:' + Math.floor(e.starts_at / 1000) + ':R>').join('\n')
        : '📅 ما في فعاليات قادمة.';
    }
    case 'event_create': {
      if (!plan.name) return '⚠️ اسم الفعالية إيش؟ مثال: «اعمل فعالية اسمها بطولة الليلة بعد ساعتين».';
      const ch = targetCh || guild.channels.cache.get(s.channels.events) || channel;
      const startsAt = Date.now() + Math.max(1, plan.minutes || 60) * 60_000;
      const id = repo.events.create({ guildId: g, name: plan.name.slice(0, 100), game: null, description: null, channelId: ch.id, startsAt, endsAt: null, createdBy: invoker.id });
      const msg = await ch.send(require('./events').render(g, repo.events.get(id)));
      repo.events.setMessage(id, msg.id);
      return '📅 أنشأت فعالية `#' + id + '` **' + plan.name + '** في <#' + ch.id + '> تبدأ <t:' + Math.floor(startsAt / 1000) + ':R>.';
    }
    case 'event_open': case 'event_close': {
      const ev = plan.amount ? repo.events.get(plan.amount)
        : plan.name ? repo.events.search(g, plan.name).map((r) => repo.events.get(r.id))[0] : repo.events.list(g)[0];
      if (!ev || ev.guild_id !== g) return '⚠️ ما لقيت الفعالية المقصودة.';
      await require('./events').setStatus(client, ev, plan.action === 'event_open' ? 'open' : 'closed');
      return '📅 ' + (plan.action === 'event_open' ? 'فتحت' : 'أغلقت') + ' فعالية **' + ev.name + '**.';
    }
    case 'quests_view': {
      const who = member || invoker;
      const chal = require('./challenges');
      const lines = (period) => chal.status(g, who.id, period).map((c) => (c.status === 'claimed' ? '✅' : c.done ? '🎁' : '⏳')
        + ' **' + c.title + '** — 🪙 ' + c.reward + (c.kind === 'manual' ? '' : ' (' + Math.min(c.progress, c.target) + '/' + c.target + ')')).join('\n');
      return '🎯 **مهام <@' + who.id + '>**\nيومية:\n' + lines('daily') + '\nأسبوعية:\n' + lines('weekly');
    }
    case 'quests_claim': {
      const who = member || invoker;
      const { claimed, coins } = require('./challenges').claimAll(g, who.id);
      return claimed.length ? '🎁 استلم <@' + who.id + '> مكافآت ' + claimed.length + ' مهمة: +' + coins + ' عملة.'
        : '🎯 ما في مكافآت مهام جاهزة لـ <@' + who.id + '>.';
    }
    case 'challenge_add': {
      if (!plan.name) return '⚠️ عنوان التحدي إيش؟ مثال: «أضف تحدي يومي: العب 3 مباريات مكافأة 100 هدف 3».';
      const id = repo.challenges.addCustom(g, { game: null, period: plan.period, title: plan.name.slice(0, 120), kind: 'messages', target: plan.target, reward: plan.amount });
      return '🎯 أضفت تحدي ' + (plan.period === 'weekly' ? 'أسبوعي' : 'يومي') + ' `#' + id + '` **' + plan.name + '** (هدف ' + plan.target + '، مكافأة ' + plan.amount + '). ملاحظة: نوعه الافتراضي «رسائل» — عدّله من /challenges لو تبغى نوعًا ثانيًا.';
    }
    case 'challenge_list': {
      const rows = [...repo.challenges.listCustom(g, 'daily'), ...repo.challenges.listCustom(g, 'weekly')];
      return rows.length ? '🎯 **التحديات المخصصة**:\n' + rows.map((r) => '`#' + r.id + '` [' + r.period + '] **' + r.title + '** — هدف ' + r.target + ' • 🪙 ' + r.reward).join('\n')
        : '🎯 ما في تحديات مخصصة.';
    }
    case 'challenge_remove': {
      if (!repo.challenges.removeCustom(g, plan.amount)) return '⚠️ ما لقيت تحدي مخصص #' + plan.amount + '.';
      return '🎯 حذفت التحدي المخصص #' + plan.amount + '.';
    }
    case 'clan_list': {
      const rows = repo.clans.list(g);
      return rows.length ? '🛡️ **الكلانات**:\n' + rows.slice(0, 20).map((c, i) => (i + 1) + '. [' + c.tag + '] **' + c.name + '** — ' + c.members + ' عضو • ' + c.points + ' نقطة').join('\n')
        : '🛡️ ما في كلانات بعد.';
    }
    case 'clan_info': {
      const clan = plan.name ? repo.clans.byName(g, plan.name.trim()) : member ? repo.clans.memberClan(g, member.id) : null;
      if (!clan) return '⚠️ ما لقيت الكلان المقصود.';
      const list = repo.clans.members(clan.id);
      return '🛡️ [' + clan.tag + '] **' + clan.name + '** — ' + clan.points + ' نقطة • ' + clan.wins + 'W/' + clan.losses + 'L • أعضاء (' + list.length + '): '
        + list.map((m) => '<@' + m.user_id + '>').join(' ');
    }
    case 'clan_add': {
      if (!member) return needMember;
      const clan = plan.name ? repo.clans.byName(g, plan.name.trim()) : null;
      if (!clan) return '⚠️ أي كلان؟ اكتب اسمه بعد «لكلان».';
      if (repo.clans.memberClan(g, member.id)) return '⚠️ <@' + member.id + '> في كلان أصلًا.';
      await require('./clans').addMember(guild, clan, member.id);
      return '🛡️ ضميت <@' + member.id + '> إلى [' + clan.tag + '] ' + clan.name + '.';
    }
    case 'clan_remove': case 'clan_promote': case 'clan_demote': {
      if (!member) return needMember;
      const clan = repo.clans.memberClan(g, member.id);
      if (!clan) return '⚠️ <@' + member.id + '> مش في كلان.';
      if (plan.action === 'clan_remove') {
        if (clan.member_role === 'leader') return '⛔ قائد الكلان ما ينطرد — حل الكلان أو انقل القيادة أولًا.';
        await require('./clans').removeMember(guild, clan, member.id);
        return '🛡️ أخرجت <@' + member.id + '> من [' + clan.tag + '] ' + clan.name + '.';
      }
      repo.clans.setMemberRole(clan.id, member.id, plan.action === 'clan_promote' ? 'officer' : 'member');
      return '🛡️ ' + (plan.action === 'clan_promote' ? 'رقيت' : 'نزلت') + ' <@' + member.id + '> في [' + clan.tag + '] ' + clan.name + '.';
    }
    case 'clan_disband': {
      const clan = plan.name ? repo.clans.byName(g, plan.name.trim()) : null;
      if (!clan) return '⚠️ أي كلان أحل؟ اكتب اسمه بالضبط.';
      await require('./clans').disband(guild, clan);
      return '🛡️ حللت كلان [' + clan.tag + '] ' + clan.name + ' (انحذفت رتبته وقنواته).';
    }
    case 'clan_create': {
      if (!plan.name || !plan.tag) return '⚠️ صيغة الإنشاء: «انشئ كلان اسمه الاسم تاق ABC لعبة fortnite» (أنت القائد).';
      const fake = { guildId: g, guild, user: invoker.user, member: invoker, client };
      const c = await require('./clans').create(fake, { name: plan.name.slice(0, 32), tag: plan.tag.toUpperCase(), game: plan.game, description: null });
      return '🛡️ أنشأت كلان [' + c.tag + '] **' + c.name + '** وقناته <#' + c.text_channel_id + '>.';
    }
    case 'lfg_list': {
      const rows = repo.lfg.open(g);
      return rows.length ? '🔎 **منشورات LFG المفتوحة**:\n' + rows.slice(0, 15).map((r) => '`#' + r.id + '` ' + r.game + ' — <@' + r.author_id + '> (' + r.members.length + '/' + r.slots + ')').join('\n')
        : '🔎 ما في منشورات LFG مفتوحة.';
    }
    case 'lfg_create': {
      const fake = { guildId: g, guild, user: invoker.user, member: invoker, channel, client };
      const { post, channel: ch } = await require('./lfg').create(fake, { game: plan.game, mode: null, rank: null, slots: Math.min(10, Math.max(2, plan.amount || 4)), members: [invoker.id], note: null, mic: false, startAt: null, ping: false });
      return '🔎 أنشأت منشور LFG `#' + post.id + '` (' + plan.game + ') في <#' + ch.id + '>.';
    }
    case 'lfg_close': {
      const post = plan.amount ? repo.lfg.get(plan.amount) : repo.lfg.open(g)[0];
      if (!post || post.guild_id !== g) return '⚠️ ما لقيت منشور LFG المقصود.';
      await require('./lfg').close(guild, post);
      return '🔎 أغلقت منشور LFG #' + post.id + '.';
    }
    case 'match_history': {
      const who = member || invoker;
      const rows = repo.matches.history(g, who.id, null, 10);
      return rows.length ? '⚔️ **سجل مباريات <@' + who.id + '>**:\n' + rows.map((m) => '<@' + m.p1 + '> **' + m.score1 + '-' + m.score2 + '** <@' + m.p2 + '> (' + m.game + ')').join('\n')
        : '⚔️ ما في مباريات مسجلة لـ <@' + who.id + '>.';
    }
    case 'match_record': {
      const m2 = x.member2;
      if (!member || !m2) return needMember;
      const winner = plan.amount === plan.target ? null : plan.amount > plan.target ? member.id : m2.id;
      const id = repo.matches.create({ guildId: g, game: 'fortnite', type: 'casual', p1: member.id, p2: m2.id, score1: plan.amount, score2: plan.target, winner, status: 'confirmed', createdBy: invoker.id });
      repo.members.recordResult(g, member.id, winner === member.id ? 'win' : winner ? 'loss' : 'draw');
      repo.members.recordResult(g, m2.id, winner === m2.id ? 'win' : winner ? 'loss' : 'draw');
      return '⚔️ سجلت مباراة `#' + id + '`: <@' + member.id + '> **' + plan.amount + '-' + plan.target + '** <@' + m2.id + '> (مؤكدة إداريًا).';
    }
    case 'ticket_stats': {
      await require('./tickets').reconcileOpenTickets(guild).catch(() => {});
      const st = repo.tickets.stats(g);
      return '🎫 التذاكر: **' + (st.open || 0) + '** مفتوحة من أصل ' + (st.total || 0) + '.';
    }
    case 'ticket_panel': {
      const ch = targetCh || channel;
      await ch.send(require('./tickets').panel(g));
      return '🎫 نشرت لوحة التذاكر في <#' + ch.id + '>.';
    }
    case 'ticket_close': {
      if (member) {
        await require('./tickets').reconcileOpenTickets(guild, { userId: member.id }).catch(() => {});
        const n = await require('./tickets').closeUserTickets(guild, member.id, invoker.id);
        return '🎫 أغلقت ' + n + ' تذكرة مفتوحة لـ <@' + member.id + '>.';
      }
      if (plan.amount) {
        const row = repo.tickets.get(plan.amount);
        if (!row || row.guild_id !== g) return '⚠️ ما لقيت تذكرة #' + plan.amount + '.';
        repo.tickets.close(row.id, invoker.id);
        const ch = row.channel_id && guild.channels.cache.get(row.channel_id);
        if (ch) await ch.permissionOverwrites.edit(row.user_id, { SendMessages: false }).catch(() => {});
        return '🎫 أغلقت التذكرة #' + row.id + '.';
      }
      return '⚠️ أغلق تذاكر مين؟ منشن العضو أو اكتب رقم التذكرة.';
    }
    case 'verify_panel': {
      if (s.verification?.enabled === false || !s.verification?.roleId) return '⚠️ التحقق مش مضبوط — قل «إعداد التحقق برتبة @كذا» أولًا.';
      const ch = targetCh || channel;
      await ch.send(require('./ori').verifyPanel(g));
      return '✅ نشرت لوحة التحقق في <#' + ch.id + '>.';
    }
    case 'verify_setup': {
      const role = plan.roleId && guild.roles.cache.get(plan.roleId);
      if (!role || role.managed || role.id === g) return '⚠️ اذكر رتبة التحقق (منشنها).';
      settings.set(g, 'verification.roleId', role.id);
      settings.set(g, 'verification.enabled', true);
      if (targetCh) settings.set(g, 'verification.channelId', targetCh.id);
      return '✅ ضبطت التحقق: الرتبة <@&' + role.id + '>' + (targetCh ? ' والقناة <#' + targetCh.id + '>' : '') + '.';
    }
    case 'verify_approve': {
      if (!member) return needMember;
      const r = await require('./ori').grantVerified(member);
      if (!r.ok) return '⚠️ ما قدرت أوثق <@' + member.id + '> (' + r.reason + ') — تأكد من إعداد التحقق وصلاحيات البوت.';
      const req = repo.ori.verifyPending(g, member.id);
      if (req) repo.ori.verifyDecide(req.id, 'approved', invoker.id);
      return '✅ وثقت <@' + member.id + '> وأعطيته رتبة التحقق.';
    }
    case 'verify_status': {
      const who = member || invoker;
      const req = repo.ori.verifyPending(g, who.id);
      const has = s.verification?.roleId && who.roles?.cache?.has?.(s.verification.roleId);
      return '✅ حالة تحقق <@' + who.id + '>: ' + (has ? 'موثق (معه الرتبة)' : req ? 'طلب معلق #' + req.id : 'مش موثق وما في طلب معلق') + '.';
    }
    case 'autoresp_list': case 'autoreact_list': {
      const rules = plan.action === 'autoresp_list' ? (s.autoresponders?.rules || []) : (s.autoReactions?.rules || []);
      return rules.length ? '🤖 **' + (plan.action === 'autoresp_list' ? 'الردود التلقائية' : 'التفاعلات التلقائية') + '**:\n'
        + rules.map((r, i) => (i + 1) + '. **' + r.keyword + '** → ' + String(r.response || r.emoji).slice(0, 80)).join('\n')
        : '🤖 ما في قواعد بعد.';
    }
    case 'autoresp_add': case 'autoreact_add': {
      if (!plan.name || !plan.text) return '⚠️ الصيغة: «أضف رد تلقايي: «الكلمة => الرد»».';
      const key = plan.action === 'autoresp_add' ? 'autoresponders' : 'autoReactions';
      const rules = [...(s[key]?.rules || [])];
      if (rules.length >= 50) return '⚠️ وصلت حد 50 قاعدة.';
      rules.push(plan.action === 'autoresp_add' ? { keyword: plan.name.slice(0, 100), response: plan.text.slice(0, 1000), exact: false }
        : { keyword: plan.name.slice(0, 100), emoji: plan.text.slice(0, 64) });
      settings.set(g, key + '.rules', rules);
      settings.set(g, key + '.enabled', true);
      return '🤖 أضفت القاعدة رقم ' + rules.length + ': **' + plan.name + '** → ' + plan.text.slice(0, 80);
    }
    case 'autoresp_remove': case 'autoreact_remove': {
      const key = plan.action === 'autoresp_remove' ? 'autoresponders' : 'autoReactions';
      const rules = [...(s[key]?.rules || [])];
      if (!rules[plan.amount - 1]) return '⚠️ ما لقيت قاعدة #' + plan.amount + '.';
      rules.splice(plan.amount - 1, 1);
      settings.set(g, key + '.rules', rules);
      return '🤖 حذفت القاعدة #' + plan.amount + '.';
    }
    case 'sticky_set': {
      if (!plan.text) return '⚠️ نص الرسالة اللاصقة إيش؟ اكتبه بين «».';
      const ch = targetCh || channel;
      settings.set(g, 'sticky.channelId', ch.id);
      settings.set(g, 'sticky.text', plan.text.slice(0, 1900));
      settings.set(g, 'sticky.enabled', true);
      settings.set(g, 'sticky.messageId', null);
      await require('./ori').repostSticky(ch);
      return '📌 حطيت رسالة لاصقة في <#' + ch.id + '>.';
    }
    case 'sticky_remove': {
      settings.set(g, 'sticky.text', null);
      settings.set(g, 'sticky.channelId', null);
      settings.set(g, 'sticky.messageId', null);
      return '📌 شلت الرسالة اللاصقة.';
    }
    case 'counters_setup': {
      await require('./ori').setupCounters(guild);
      return '📊 جهزت قنوات العدادات (أعضاء/بوتات/أونلاين).';
    }
    case 'counters_off': settings.set(g, 'counters.enabled', false); return '📊 أوقفت تحديث العدادات.';
    case 'starboard_setup': {
      const ch = targetCh || channel;
      settings.set(g, 'starboard.channelId', ch.id);
      settings.set(g, 'starboard.enabled', true);
      if (plan.amount) settings.set(g, 'starboard.threshold', Math.min(100, plan.amount));
      return '⭐ ضبطت الستار بورد على <#' + ch.id + '> (الحد ' + settings.get(g).starboard.threshold + ' نجمة).';
    }
    case 'autopin_list': {
      const rows = repo.autopin.list(g);
      return rows.length ? '📌 **قواعد التثبيت التلقائي**:\n' + rows.map((r) => '`#' + r.id + '` ' + r.type + ': ' + String(r.value).slice(0, 80) + ' في <#' + r.channel_id + '>').join('\n')
        : '📌 ما في قواعد تثبيت تلقائي.';
    }
    case 'autopin_remove': {
      if (!repo.autopin.remove(g, plan.amount)) return '⚠️ ما لقيت قاعدة تثبيت #' + plan.amount + '.';
      return '📌 حذفت قاعدة التثبيت التلقائي #' + plan.amount + '.';
    }
    default: return executeBotMore2(plan, ctx, x);
  }
}

async function executeBotMore2(plan, ctx, x) {
  const { guild, channel, invoker } = ctx;
  const { member, targetCh, client, s, reason } = x;
  const g = guild.id;
  switch (plan.action) {
    case 'template_list': {
      return '🧩 **قوالب السيرفر** (تضيف فقط، لا تحذف):\n'
        + require('./templates').list().map((tpl) => tpl.emoji + ' **' + tpl.name + '** (`' + tpl.id + '`) — ' + tpl.desc).join('\n');
    }
    case 'template_apply': {
      if (!plan.name) return '⚠️ أي قالب؟ قيمنق/مجتمع/دراسة/أنمي/دعم.';
      const p = require('./templates').plan(guild, plan.name);
      const res = await require('./templates').apply(guild, plan.name, guild.members.me?.id);
      return '🧩 طبقت قالب **' + p.tpl.name + '**: أنشأت ' + (res?.created?.length ?? p.create.length) + ' عنصر وتخطيت الموجود. ما انحذف شيء.';
    }
    case 'setup_quick': {
      const cmd = require('../commands/admin/setup');
      if (typeof cmd.quick !== 'function') return '⚠️ الإعداد السريع متاح من /setup quick فقط حاليًا.';
      const created = await cmd.quick({ guild, guildId: g, client, user: invoker.user, member: invoker });
      return '🧩 خلص الإعداد السريع. أنشأت: ' + created.join(' ').slice(0, 1500);
    }
    case 'summary_now': {
      const ch = targetCh || channel;
      const ok = await require('./weeklySummary').post(guild, ch.id);
      return ok ? '📊 نشرت الملخص الأسبوعي في <#' + ch.id + '>.' : '⚠️ ما قدرت أنشر الملخص الأسبوعي (تأكد من صلاحيات القناة).';
    }
    case 'summary_setup': {
      const ch = targetCh || channel;
      settings.set(g, 'weeklySummary.channelId', ch.id);
      settings.set(g, 'weeklySummary.enabled', true);
      return '📊 ضبطت الملخص الأسبوعي على <#' + ch.id + '> (اليوم/الساعة من الداشبورد أو /summary setup).';
    }
    case 'tempvoice_lock': case 'tempvoice_unlock': case 'tempvoice_limit':
    case 'tempvoice_rename': case 'tempvoice_permit': case 'tempvoice_kick': case 'tempvoice_claim': {
      const ch = invoker.voice?.channel;
      const row = ch && repo.tempVoice.get(ch.id);
      if (!row) return '⚠️ ادخل رومك المؤقت الأول.';
      if (plan.action === 'tempvoice_claim') {
        if (ch.members?.has?.(row.owner_id)) return '⚠️ صاحب الروم لسه موجود.';
        repo.tempVoice.setOwner(ch.id, invoker.id);
        await ch.permissionOverwrites.edit(invoker.id, { ManageChannels: true, MoveMembers: true, Connect: true });
        return '🔊 بقيت صاحب الروم المؤقت ' + ch.name + '.';
      }
      if (row.owner_id !== invoker.id && !perms.hasLevel(invoker, 'admin')) return '⛔ الروم ده مش رومك (صاحبه <@' + row.owner_id + '>).';
      if (plan.action === 'tempvoice_lock') await ch.permissionOverwrites.edit(guild.roles.everyone, { Connect: false });
      if (plan.action === 'tempvoice_unlock') await ch.permissionOverwrites.edit(guild.roles.everyone, { Connect: null });
      if (plan.action === 'tempvoice_limit') await ch.setUserLimit(plan.amount);
      if (plan.action === 'tempvoice_rename') { if (!plan.name) return '⚠️ الاسم الجديد إيش؟'; await ch.setName(plan.name.slice(0, 90)); }
      if (plan.action === 'tempvoice_permit') { if (!member) return needMember; await ch.permissionOverwrites.edit(member.id, { Connect: true, ViewChannel: true }); }
      if (plan.action === 'tempvoice_kick') {
        if (!member) return needMember;
        const m = ch.members?.get?.(member.id);
        if (m) await m.voice.disconnect().catch(() => {});
        await ch.permissionOverwrites.edit(member.id, { Connect: false });
      }
      return '🔊 تم تحديث الروم المؤقت ' + ch.name + '.';
    }
    case 'voiceai_status': {
      const va = require('./voiceAi');
      const cfg = va.cfgFor(g);
      return '🎙️ الصوت المباشر: ' + (va.hasSession(g) ? 'شغال' : 'واقف') + ' • استخدام اليوم ' + Math.round(va.usedToday(g))
        + '/' + (cfg.dailyMinutes || '∞') + ' دقيقة • الجلسة ' + cfg.sessionMinutes + ' دقيقة.';
    }
    case 'voiceai_leave': {
      return require('./voiceAi').stopSession(g, 'aiadmin') ? '🎙️ خرجت من الروم الصوتي.' : '🎙️ الصوت المباشر مش شغال أصلًا.';
    }
    case 'voiceai_join': {
      const va = require('./voiceAi');
      const cfg = va.cfgFor(g);
      if (!cfg.enabled) return '⚠️ الصوت المباشر معطل من الداشبورد.';
      if (!require('./ai/gemini').hasKey()) return '⚠️ مفتاح Gemini مش مضبوط للصوت المباشر.';
      const ch = invoker.voice?.channel;
      if (!ch) return '⚠️ ادخل روم صوتي الأول وأنا أدخل وراك.';
      if (cfg.allowedChannels.length && !cfg.allowedChannels.includes(ch.id)) return '⛔ الروم ده مش من الرومات المسموحة للصوت المباشر.';
      if (va.hasSession(g)) return '🎙️ الصوت المباشر شغال أصلًا.';
      if (!va.canStart(g, cfg.dailyMinutes)) return '⚠️ خلص حد الصوت المباشر اليومي.';
      await va.startSession({ guild, channel: ch, textChannel: channel, cfg, invokerId: invoker.id });
      return '🎙️ دخلت ' + ch.name + ' وبدأت الكلام.';
    }
    case 'streams_list': {
      const rows = repo.streams.list(g);
      return rows.length ? '📡 **صناع المحتوى المتابَعون**:\n' + rows.map((r) => '`#' + r.id + '` [' + r.platform + '] **' + (r.name || r.channel_id) + '**').join('\n')
        + (s.channels.streams ? '\nقناة التنبيهات: <#' + s.channels.streams + '>' : '\n⚠️ قناة التنبيهات مش مضبوطة.')
        : '📡 ما في صناع محتوى متابَعين.';
    }
    case 'streams_setup': {
      const ch = targetCh || channel;
      settings.set(g, 'channels.streams', ch.id);
      settings.set(g, 'streams.enabled', true);
      return '📡 ضبطت قناة تنبيهات البث على <#' + ch.id + '>.';
    }
    case 'streams_remove': {
      let id = plan.amount;
      if (!id && plan.name) id = repo.streams.search(g, plan.name)[0]?.id;
      if (!id || !repo.streams.remove(g, id)) return '⚠️ ما لقيت صانع المحتوى المقصود (اكتب رقمه من القايمه).';
      return '📡 ألغيت متابعة صانع المحتوى #' + id + '.';
    }
    case 'streams_add': {
      if (!plan.name) return '⚠️ مين أتابع؟ اكتب رابط/اسم القناة بين «».';
      if (repo.streams.count(g) >= 25) return '⚠️ وصلت حد 25 صانع محتوى.';
      const streams = require('./streams');
      let channelId; let name;
      if (plan.platform === 'youtube') {
        const parsed = streams.parseYouTubeInput(plan.name);
        if (!parsed) return '⚠️ رابط/اسم قناة YouTube مش مفهوم.';
        channelId = parsed.channelId || await streams.resolveHandle(parsed.handle).catch(() => null);
        if (!channelId) return '⚠️ ما قدرت أوصل لقناة YouTube دي.';
        const feed = await streams.fetchYouTube(channelId).catch(() => null);
        if (!feed) return '⚠️ ما قدرت أقرأ قناة YouTube دي.';
        name = feed.title;
      } else if (plan.platform === 'reddit') {
        channelId = streams.parseRedditInput(plan.name);
        if (!channelId) return '⚠️ اسم Reddit مش مفهوم (r/اسم أو u/اسم).';
        const feed = await streams.fetchReddit(channelId).catch(() => null);
        if (!feed) return '⚠️ ما قدرت أقرأ Reddit ده.';
        name = feed.title;
      } else if (plan.platform === 'kick') {
        if (!streams.kickEnabled()) return '⚠️ تنبيهات Kick مش مفعلة على الخادم.';
        const slug = streams.parseKickInput(plan.name);
        const ch = slug && await streams.kickChannel(slug).catch(() => null);
        if (!ch) return '⚠️ ما لقيت قناة Kick دي.';
        channelId = ch.slug; name = ch.name;
      } else {
        if (!streams.twitchEnabled()) return '⚠️ تنبيهات Twitch مش مفعلة على الخادم (مفاتيح Helix).';
        const login = streams.parseTwitchInput(plan.name);
        const user = login && await streams.twitchUser(login).catch(() => null);
        if (!user) return '⚠️ ما لقيت قناة Twitch دي.';
        channelId = user.login; name = user.display_name;
      }
      const id = repo.streams.add(g, { platform: plan.platform, channelId, name, addedBy: invoker.id });
      return '📡 بقيت أتابع **' + name + '** (' + plan.platform + ') `#' + id + '`' + (s.channels.streams ? '.' : ' — ⚠️ اضبط قناة التنبيهات عشان توصلك التنبيهات.');
    }
    case 'news_latest': {
      const items = await require('./news').fetchItems(plan.game).catch(() => []);
      return items.length ? '📰 **آخر أخبار ' + plan.game + '**:\n' + items.slice(0, 5).map((i) => '• [' + String(i.title).slice(0, 100) + '](' + i.url + ')').join('\n')
        : '📰 ما لقيت أخبار جديدة لـ ' + plan.game + ' حاليًا.';
    }
    case 'birthday_list': {
      const rows = repo.birthdays.all(g);
      return rows.length ? '🎂 **أعياد الميلاد**:\n' + rows.slice(0, 25).map((r) => '<@' + r.user_id + '> — ' + r.day + '/' + r.month).join('\n')
        : '🎂 ما في أعياد ميلاد مسجلة.';
    }
    case 'birthday_view': {
      const who = member || invoker;
      const row = repo.birthdays.get(g, who.id);
      return row ? '🎂 عيد ميلاد <@' + who.id + '>: ' + row.day + '/' + row.month + (row.year ? '/' + row.year : '') + '.'
        : '🎂 <@' + who.id + '> ما سجل عيد ميلاده.';
    }
    case 'birthday_set': {
      if (!member) return needMember;
      if (!plan.amount || !plan.target) return '⚠️ التاريخ إيش؟ مثال: «سجل عيد ميلاد @فلان 16/11».';
      const v = require('./birthdays').setBirthday(g, member.id, { day: plan.amount, month: plan.target, year: plan.year });
      return '🎂 سجلت عيد ميلاد <@' + member.id + '>: ' + v.day + '/' + v.month + '.';
    }
    case 'birthday_remove': {
      if (!member) return needMember;
      return require('./birthdays').removeBirthday(g, member.id) ? '🎂 حذفت عيد ميلاد <@' + member.id + '>.' : '🎂 <@' + member.id + '> ما عنده عيد ميلاد مسجل.';
    }
    case 'birthday_setup': {
      const ch = targetCh || channel;
      await require('./birthdays').setup(guild, ch, {});
      return '🎂 ضبطت قناة أعياد الميلاد على <#' + ch.id + '>.';
    }
    case 'afk_set': {
      repo.members.update(g, invoker.id, { afk_reason: String(plan.text).slice(0, 200), afk_since: Date.now() });
      if (invoker.manageable && !invoker.displayName.startsWith('[AFK]')) await invoker.setNickname(('[AFK] ' + invoker.displayName).slice(0, 32)).catch(() => {});
      return '💤 حطيتك AFK: ' + plan.text;
    }
    case 'afk_clear': {
      repo.members.update(g, invoker.id, { afk_reason: null, afk_since: null });
      if (invoker.manageable && invoker.displayName.startsWith('[AFK]')) await invoker.setNickname(invoker.displayName.replace(/^\[AFK\]\s*/, '').slice(0, 32) || null).catch(() => {});
      return '👋 شلت AFK عنك.';
    }
    case 'afk_list': {
      const ids = [...guild.members.cache.keys()];
      const rows = repo.members.afkUsers(g, ids);
      return rows.length ? '💤 **AFK الآن**:\n' + rows.map((r) => '<@' + r.user_id + '> — ' + (r.afk_reason || '—')).join('\n') : '💤 ما في حد AFK.';
    }
    case 'invites_view': {
      const who = member || invoker;
      const st = repo.ori.inviteStats(g, who.id);
      const by = repo.ori.invitedBy(g, who.id);
      return '✉️ دعوات <@' + who.id + '>: **' + (st?.active || 0) + '** نشطة من أصل ' + (st?.total || 0)
        + (by?.inviter_id ? ' • دعاه <@' + by.inviter_id + '>' : '') + '.';
    }
    case 'invites_top': {
      const rows = repo.ori.inviteTop(g, 10);
      return rows.length ? '✉️ **صدارة الدعوات**:\n' + rows.map((r, i) => (i + 1) + '. <@' + r.inviter_id + '> — ' + (r.active || 0) + ' نشطة (' + r.total + ' إجمالًا)').join('\n')
        : '✉️ ما في بيانات دعوات بعد.';
    }
    case 'achievements_view': {
      const who = member || invoker;
      const ori = require('./ori');
      const unlocked = new Set(repo.ori.achList(g, who.id).map((r) => r.achievement_id));
      const earned = new Set(ori.earnedIds(repo.members.get(g, who.id)));
      return '🏅 **إنجازات <@' + who.id + '>**:\n' + ori.ACHIEVEMENTS.map((a) => (unlocked.has(a.id) || earned.has(a.id) ? '✅' : '🔒') + ' ' + a.icon + ' ' + a.ar).join('\n');
    }
    case 'achievements_sync': {
      const who = member || invoker;
      await require('./ori').syncAchievements(guild, who.id, { announce: false });
      return '🏅 زامنت إنجازات <@' + who.id + '>.';
    }
    case 'reports_list': {
      const rows = repo.moderation.listReports(g);
      return rows.length ? '🚨 **البلاغات المعلقة**:\n' + rows.map((r) => '`#' + r.id + '` <@' + r.target_id + '> ← <@' + r.reporter_id + '> — ' + String(r.reason).slice(0, 80)).join('\n')
        : '🚨 ما في بلاغات معلقة.';
    }
    case 'report_close': {
      const row = repo.moderation.getReport(plan.amount);
      if (!row || row.guild_id !== g) return '⚠️ ما لقيت بلاغ #' + plan.amount + '.';
      repo.moderation.updateReport(row.id, { status: 'closed', handled_by: invoker.id, handled_at: Date.now() });
      return '🚨 أغلقت البلاغ #' + row.id + '.';
    }
    case 'fun_joke': {
      const fun = require('../data/fun');
      const { pick } = require('../utils/helpers');
      return '😂 ' + pick(fun.jokes.fortnite);
    }
    case 'fun_coin': return '🪙 ' + (Math.random() < 0.5 ? 'ملك' : 'كتابة') + '!';
    case 'fun_wheel': {
      const r = require('./minigames').playWheel(g, invoker.id);
      return r.ok ? '🎡 العجلة وقفت على **' + r.segment.label + '** (' + (r.segment.coins >= 0 ? '+' : '') + r.segment.coins + ' عملة) — رصيدك ' + r.balance + '.'
        : '🎡 ' + (r.reason === 'coins' ? 'رصيدك ما يكفي للفة (20 عملة).' : 'استنى شوية قبل اللفة الجاية.');
    }
    case 'fun_rate': return '😄 تقييم <@' + (member || invoker).id + '>: **' + Math.floor(Math.random() * 101) + '/100**';
    case 'dm_member': {
      if (!member) return needMember;
      if (!plan.text) return '⚠️ نص الرسالة إيش؟ اكتبه بعد «:» أو بين «».';
      await member.user.send({ content: String(plan.text).slice(0, 1900), allowedMentions: { parse: [] } });
      return '✉️ بعت DM إلى <@' + member.id + '>.';
    }
    case 'send_message': {
      if (!targetCh?.send) return needChannel;
      await targetCh.send({ content: String(plan.text).slice(0, 1900), allowedMentions: { parse: [] } });
      return '✉️ نشرت الرسالة في <#' + targetCh.id + '>.';
    }
    case 'poll_end': {
      const poll = plan.amount ? repo.polls.get(plan.amount) : repo.polls.recent(g, 1)[0];
      if (!poll || poll.guild_id !== g) return '⚠️ ما لقيت الاستطلاع المقصود.';
      await require('./polls').end(client, poll.id);
      return '📊 أنهيت الاستطلاع #' + poll.id + ' (' + poll.question + ').';
    }
    default: return '⚠️ إجراء غير معروف.';
  }
}

/** Dashboard gate: aiAdmin.fullBot === false disables the full-bot module server-side. */
function fullBotEnabled(guildId, settingsObj) {
  const s = settingsObj || settings.get(guildId);
  return s?.aiAdmin?.fullBot !== false;
}
const FULL_BOT_OFF = '⛔ «قدرات البوت الكاملة» مقفولة من الداشبورد (صفحة مساعد الإدارة). أوامر الإشراف الأساسية لسه شغالة.';

module.exports = { parseBot, executeBot, fullBotEnabled, FULL_BOT_OFF, CAPABILITIES, BIG_COINS };
