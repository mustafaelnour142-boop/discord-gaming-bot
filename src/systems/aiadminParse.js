'use strict';
/** Pure parsing tables/helpers extracted from aiadminServer.js (no guild/DB access). */
const { PermissionFlagsBits } = require('discord.js');
const norm = (s) => require('./ai/rag').normalizeText(String(s || '')).replace(/\s+/g, ' ').trim();

const SETTING_TOGGLES = [
  { re: /ترحيب ذكي/, path: 'aiAdmin.smartWelcome', label: 'الترحيب الذكي' },
  { re: /صحه السيرفر|تحليل السيرفر الاسبوعي/, path: 'aiAdmin.health.enabled', label: 'تقرير صحة السيرفر الأسبوعي' },
  { re: /جدوله بالكلام|الجدوله/, path: 'aiAdmin.tools.scheduling', label: 'الجدولة بالكلام' },
  { re: /ترحيب/, path: 'welcome.enabled', label: 'الترحيب' },
  { re: /اوتومود|automod|حمايه تلقائيه/, path: 'automod.enabled', label: 'الحماية التلقائية (automod)' },
  { re: /رقابه ذكيه|مراقبه الشتائم|منع السب/, path: 'aimod.enabled', label: 'الرقابة الذكية' },
  { re: /مستويات|ليفل|leveling/, path: 'leveling.enabled', label: 'المستويات' },
  { re: /اقتصاد|متجر/, path: 'economy.enabled', label: 'الاقتصاد' },
  { re: /تذاكر/, path: 'tickets.enabled', label: 'التذاكر' },
  { re: /تقرير صباحي|التقرير اليومي/, path: 'aiAdmin.report.enabled', label: 'التقرير الصباحي للإدارة' },
  { re: /تنبيهات الخطر|تنبيهات فوريه/, path: 'aiAdmin.alerts.enabled', label: 'تنبيهات الخطر الفورية' },
  { re: /مساعد الاداره/, path: 'aiAdmin.enabled', label: 'مساعد الإدارة' },
  { re: /سجلات|لوق|logging/, path: 'logging.enabled', label: 'السجلات' },
];

const PERM_NAMES = [
  { re: /ادمن|administrator|اداره كامله/, flag: PermissionFlagsBits.Administrator, label: 'Administrator' },
  { re: /اداره السيرفر|manage server|manage guild/, flag: PermissionFlagsBits.ManageGuild, label: 'Manage Server' },
  { re: /اداره القنوات|manage channels/, flag: PermissionFlagsBits.ManageChannels, label: 'Manage Channels' },
  { re: /اداره الرتب|manage roles/, flag: PermissionFlagsBits.ManageRoles, label: 'Manage Roles' },
  { re: /اداره الرسائل|حذف الرسائل|manage messages/, flag: PermissionFlagsBits.ManageMessages, label: 'Manage Messages' },
  { re: /باند|حظر|ban/, flag: PermissionFlagsBits.BanMembers, label: 'Ban Members' },
  { re: /طرد|كيك|kick/, flag: PermissionFlagsBits.KickMembers, label: 'Kick Members' },
  { re: /تايم ?اوت|ميوت|moderate|timeout/, flag: PermissionFlagsBits.ModerateMembers, label: 'Timeout Members' },
  { re: /منشن الكل|mention everyone/, flag: PermissionFlagsBits.MentionEveryone, label: 'Mention Everyone' },
  { re: /كتابه|ارسال|send/, flag: PermissionFlagsBits.SendMessages, label: 'Send Messages' },
  { re: /مشاهده|رويه|view/, flag: PermissionFlagsBits.ViewChannel, label: 'View Channel' },
  { re: /كلام في الصوت|تحدث|speak/, flag: PermissionFlagsBits.Speak, label: 'Speak' },
  { re: /اتصال بالصوت|دخول الصوت|connect/, flag: PermissionFlagsBits.Connect, label: 'Connect' },
];

const COLORS = { احمر: '#e74c3c', أخضر: '#2ecc71', اخضر: '#2ecc71', ازرق: '#3498db', أزرق: '#3498db',
  اصفر: '#f1c40f', أصفر: '#f1c40f', بنفسجي: '#9b59b6', وردي: '#e91e63', برتقالي: '#e67e22',
  ابيض: '#ffffff', أبيض: '#ffffff', اسود: '#000000', أسود: '#000000', ذهبي: '#d4af37', سماوي: '#00bcd4' };

/** Name the admin gave: quoted «X»/"X" first, else after a keyword, else tail of the sentence. */
function extractName(text, keywords) {
  const raw = String(text || '');
  const quoted = /[«"]([^»"]{1,80})[»"]/.exec(raw);
  if (quoted) return quoted[1].trim();
  for (const kw of keywords) {
    const m = new RegExp(kw + '\\s+(?:اسمها|اسمه|باسم|name)?\\s*[:：]?\\s*(.+)$', 'i').exec(raw);
    if (m) {
      const name = m[1].replace(/^(اسمها|اسمه|باسم)\s+/i, '').replace(/[.!؟?]+$/, '').trim();
      if (name && name.length <= 80) return name;
    }
  }
  return null;
}
function extractAfterTo(text) {
  const m = /(?:الى|إلى|لـ|to)\s+[«"]?([^»"\n]{1,80})[»"]?\s*[.!؟?]?$/i.exec(String(text || '').trim());
  return m ? m[1].trim() : null;
}


/** «بعد ساعة» / «بعد 30 دقيقة» / «20:00» / date -> epoch ms, or null. */
function parseWhen(text) {
  const t = norm(text);
  const num = (re) => { const m = re.exec(t); return m ? Number(m[1]) : null; };
  let v = num(/بعد\s+(\d+)\s*(دقيق|دقائق|min)/); if (v) return Date.now() + v * 60_000;
  v = num(/بعد\s+(\d+)\s*(ساع|hour)/); if (v) return Date.now() + v * 3600_000;
  v = num(/بعد\s+(\d+)\s*(يوم|ايام|day)/); if (v) return Date.now() + v * 864e5;
  if (/بعد\s+ساعتين/.test(t)) return Date.now() + 2 * 3600_000;
  if (/بعد\s+ساعه/.test(t)) return Date.now() + 3600_000;
  if (/بعد\s+نص\s+ساعه/.test(t)) return Date.now() + 1800_000;
  if (/بكره|غدا|tomorrow/.test(t)) {
    const tm = /(\d{1,2}):(\d{2})/.exec(String(text));
    const d = new Date(Date.now() + 864e5);
    d.setHours(tm ? Number(tm[1]) : 20, tm ? Number(tm[2]) : 0, 0, 0);
    return d.getTime();
  }
  const tm = /(\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}:\d{2})?|\d{1,2}:\d{2})/.exec(String(text));
  return tm ? require('../utils/time').parseDateTime(tm[1]) : null;
}

/** Does this text plausibly ask about / order a server thing? (model-parse gate) */
function looksServerish(text) {
  return /(قناه|رتب|رول|اعضاء|رسائل|رسايل|اعدادات|تذاكر|بطولات|كاتيجوري|صلاحي|موضوع|سيرفر)/.test(norm(text)) || /فئ/.test(String(text));
}


module.exports = { SETTING_TOGGLES, PERM_NAMES, COLORS, extractName, extractAfterTo, parseWhen, looksServerish };
