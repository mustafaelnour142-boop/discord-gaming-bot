'use strict';
/**
 * System (module) registry — one place that maps a toggleable system to its
 * settings flag, the slash commands and button prefixes it owns.
 * Used by the interaction router (to block disabled systems), events, /setup panel and the web dashboard.
 */
const modules = [
  { id: 'welcome', path: 'welcome.enabled', emoji: '👋', name: 'رسائل الترحيب', desc: 'رسالة ترحيب للأعضاء الجدد + رتب تلقائية' },
  { id: 'leave', path: 'leave.enabled', emoji: '🚪', name: 'رسائل المغادرة', desc: 'رسالة عند خروج عضو' },
  { id: 'automod', path: 'automod.enabled', emoji: '🛡️', name: 'الفلتر التلقائي', desc: 'سبام، روابط، دعوات، كلمات ممنوعة' },
  { id: 'aimod', path: 'aimod.enabled', emoji: '🧠', name: 'الرقابة الذكية', desc: 'الذكاء يراقب السب ومخالفة القوانين في كل القنوات: يبلّغ الإدارة، ولو متأكد يحذف ويحذّر (بدون باند أو طرد)' },
  { id: 'logging', path: 'logging.enabled', emoji: '📜', name: 'السجلات', desc: 'تسجيل الرسائل والأعضاء والرقابة والصوت' },
  { id: 'leveling', path: 'leveling.enabled', emoji: '⭐', name: 'المستويات و XP', desc: 'XP على الرسائل والصوت ورتب المستويات', commands: ['rank'] },
  { id: 'economy', path: 'economy.enabled', emoji: '🪙', name: 'الاقتصاد والمتجر', desc: 'العملات، اليومية، المتجر، VIP', commands: ['balance', 'daily', 'pay', 'shop', 'inventory', 'vip'] },
  { id: 'news', path: 'news.enabled', emoji: '📰', name: 'الأخبار التلقائية', desc: 'نشر أخبار وتحديثات كل الألعاب: فورت نايت، GTA وفري فاير' },
  { id: 'streams', path: 'streams.enabled', emoji: '🔴', name: 'تنبيهات البث', desc: 'تنبيه عند بث مباشر أو فيديو جديد على YouTube و Twitch', commands: ['streams'] },
  { id: 'tickets', path: 'tickets.enabled', emoji: '🎫', name: 'التذاكر', desc: 'نظام الدعم بالتذاكر', commands: ['ticket'], components: ['ticket'] },
  { id: 'tempVoice', path: 'tempVoice.enabled', emoji: '🔊', name: 'الرومات المؤقتة', desc: 'إنشاء روم صوتي عند دخول روم الإنشاء', commands: ['tempvoice'] },
  { id: 'lfg', path: 'lfg.enabled', emoji: '🔎', name: 'البحث عن لاعبين', desc: 'LFG والسكواد', commands: ['lfg', 'squad'], components: ['lfg'] },
  { id: 'clans', path: 'clans.enabled', emoji: '🏰', name: 'الكلانات', desc: 'الفرق وحروب الكلانات', commands: ['clan', 'clanwar'], components: ['clan', 'cwar'] },
  { id: 'tournaments', path: 'tournaments.enabled', emoji: '🏆', name: 'البطولات', desc: 'بطولات إقصاء بشجرة تلقائية', commands: ['tournament'], components: ['tour'] },
  { id: 'matches', path: 'matches.enabled', emoji: '⚔️', name: 'تسجيل المباريات', desc: 'نتائج ومواجهات مباشرة', commands: ['match'], components: ['match'] },
  { id: 'challenges', path: 'challenges.enabled', emoji: '🎯', name: 'التحديات', desc: 'تحديات يومية وأسبوعية', commands: ['challenges'], components: ['chal'] },
  { id: 'potw', path: 'potw.enabled', emoji: '👑', name: 'لاعب الأسبوع', desc: 'ترشيح وتصويت أسبوعي', commands: ['potw'], components: ['potw'] },
  { id: 'giveaways', path: 'giveaways.enabled', emoji: '🎁', name: 'السحوبات', desc: 'سحوبات الجوائز', commands: ['giveaway'], components: ['gw'] },
  { id: 'polls', path: 'polls.enabled', emoji: '📊', name: 'الاقتراعات', desc: 'تصويتات متقدمة', commands: ['poll'], components: ['poll'] },
  { id: 'events', path: 'events.enabled', emoji: '📅', name: 'الفعاليات', desc: 'فعاليات مع تذكير وإشعارات', commands: ['event'], components: ['event'] },
  { id: 'reports', path: 'reports.enabled', emoji: '🚨', name: 'البلاغات', desc: 'الإبلاغ عن لاعبين', commands: ['report'], components: ['report'] },
  { id: 'afk', path: 'afk.enabled', emoji: '💤', name: 'AFK', desc: 'حالة البعد عن الجهاز', commands: ['afk'] },
  { id: 'autopin', path: 'autopin.enabled', emoji: '📌', name: 'التثبيت التلقائي', desc: 'تثبيت الرسائل المهمة تلقائياً' },
  { id: 'quests', path: 'quests.enabled', emoji: '🎯', name: 'المهام اليومية والأسبوعية', desc: 'مهام للأعضاء بمكافآت نقاط مع أشرطة تقدم', commands: ['quests'] },
  { id: 'minigames', path: 'minigames.enabled', emoji: '🎲', name: 'الألعاب الصغيرة', desc: 'تخمين رقم، أسئلة سريعة وعجلة حظ بالنقاط' },
  { id: 'raidGuard', path: 'raidGuard.enabled', emoji: '🚨', name: 'حماية ضد الريد', desc: 'قفل تلقائي عند موجة دخول أو حسابات جديدة مع تقرير للإدارة' },
  { id: 'weeklySummary', path: 'weeklySummary.enabled', emoji: '📊', name: 'الملخص الأسبوعي', desc: 'أنشط الأعضاء والرسائل والأعضاء الجدد كل أسبوع', commands: ['summary'] },
  { id: 'aiAdmin', path: 'aiAdmin.enabled', emoji: '🤖', name: 'مساعد الإدارة', desc: 'قناة خاصة بالإدارة وأوامر بالكلام الطبيعي لتنفيذ إجراءات الإشراف', commands: ['ai-admin'], components: ['aiadmin'] },
  { id: 'onboarding', path: 'onboarding.enabled', emoji: '🎨', name: 'أسئلة Anpassen', desc: 'أسئلة التخصيص التعريفية: البلد (كل الدول العربية + القارات)، الجنس، العمر، وأشهر 20 لغة — كل جواب يعطي رتبة' },
  { id: 'verification', path: 'verification.enabled', emoji: '✅', name: 'تحقق الأعضاء الجدد', desc: 'زر تحقق + موافقة إدارة اختيارية + رتبة بعد التحقق', commands: ['verify'], components: ['ori'] },
  { id: 'autoresponders', path: 'autoresponders.enabled', emoji: '💬', name: 'الردود التلقائية', desc: 'رد تلقائي على كلمات مفتاحية بقواعد من اللوحة', commands: ['autoresponder'] },
  { id: 'inviteTracker', path: 'inviteTracker.enabled', emoji: '📨', name: 'تتبع الدعوات', desc: 'من دعا من وعدد دعوات كل عضو', commands: ['invites'] },
  { id: 'counters', path: 'counters.enabled', emoji: '🔢', name: 'قنوات الإحصائيات', desc: 'قنوات أعضاء/بوتات/أونلاين تتحدث دوريًا', commands: ['counters'] },
  { id: 'sticky', path: 'sticky.enabled', emoji: '📌', name: 'الرسالة اللاصقة', desc: 'رسالة ثابتة أسفل قناة يعاد نشرها', commands: ['sticky'] },
  { id: 'achievements', path: 'achievements.enabled', emoji: '🏅', name: 'الإنجازات', desc: 'إنجازات محفوظة للعضو مع إعلان عند الفتح', commands: ['achievements'] },
  { id: 'starboard', path: 'starboard.enabled', emoji: '⭐', name: 'Starboard', desc: 'أفضل الرسائل بنجوم الأعضاء في قناة خاصة', commands: ['starboard'] },
  { id: 'autoReactions', path: 'autoReactions.enabled', emoji: '😀', name: 'التفاعلات التلقائية', desc: 'تفاعل إيموجي تلقائي على كلمات مفتاحية', commands: ['autoreact'] },
  { id: 'voiceAi', path: 'voiceAi.enabled', emoji: '🎙️', name: 'الصوت المباشر', desc: 'البوت يدخل الروم الصوتي ويتكلم مع الأعضاء بالعربي (Gemini Live)', commands: ['voice-ai'] },
  { id: 'directory', path: 'probot.directoryEnabled', emoji: '🌐', name: 'دليل السيرفرات', desc: 'إدراج السيرفر في الدليل العام + رفع وتصويت بمكافأة', commands: ['directory'] },
  { id: 'battles', path: 'probot.battlesEnabled', emoji: '⚔️', name: 'معارك البطاقات', desc: 'حزم بطاقات، معارك 1 ضد 1، وتصريح موسمي بمكافآت', commands: ['battle'] },
  { id: 'reputation', path: 'probot.repEnabled', emoji: '⭐', name: 'السمعة والهدايا', desc: 'نقاط سمعة بين الأعضاء، خلفيات، هدايا وأكواد استرداد', commands: ['rep', 'gift'] },
  { id: 'tags', path: 'probot.tagsEnabled', emoji: '🏷️', name: 'مكتبة الوسوم', desc: 'محتوى جاهز مصنف قابل للبحث', commands: ['tag'] },
  { id: 'fun', path: 'fun.enabled', emoji: '🎉', name: 'الترفيه', desc: 'نكت وتحديات وعشوائيات', commands: ['fun'] },
  { id: 'security', path: 'security.enabled', emoji: '🧱', name: 'الحماية Anti-Nuke', desc: 'مراقبة سجل التدقيق وعقوبة فورية على البان/الحذف الجماعي وإضافة بوتات ومنح Admin', commands: ['security'], components: ['sec'] },
  { id: 'joinGuard', path: 'joinGuard.enabled', emoji: '🚧', name: 'حارس الدخول', desc: 'فحص عمر الحساب والصورة وحجر الحسابات الجديدة المشبوهة' },
  { id: 'staff', path: 'staff.enabled', emoji: '🧑‍💼', name: 'إدارة الطاقم', desc: 'تعيين وترقية وتحذير وإنهاء خدمة الطاقم بسجل كامل', commands: ['staff'] },
  { id: 'applications', path: 'applications.enabled', emoji: '📝', name: 'نماذج التقديم', desc: 'تقديم للفريق بأسئلة قابلة للتخصيص وتقييم وقبول/رفض', commands: ['apply', 'applications'], components: ['app'] },
  { id: 'attendance', path: 'attendance.enabled', emoji: '🕐', name: 'حضور الطاقم', desc: 'تسجيل حضور وانصراف وشفتات الطاقم', commands: ['attendance'] },
  { id: 'reactionRoles', path: 'reactionRoles.enabled', emoji: '🎭', name: 'رولات بالتفاعل', desc: 'لوحات يختار منها الأعضاء رولاتهم بالتفاعل', commands: ['reactionroles'] },
  { id: 'adhkar', path: 'adhkar.enabled', emoji: '📿', name: 'الأذكار اليومية', desc: 'ذكر وآية كل يوم تلقائياً في قناة محددة', commands: ['adhkar'] },
  { id: 'analytics', path: 'analytics.enabled', emoji: '📈', name: 'تحليلات السيرفر', desc: 'درجة صحة السيرفر ونشاط الأعضاء', commands: ['analytics'] },
  { id: 'serverTemplates', path: 'serverTemplates.enabled', emoji: '🧩', name: 'قوالب السيرفر', desc: 'نسخ بنية السيرفر واستعادتها (إضافة فقط، بدون حذف)', commands: ['server-template'] },
  { id: 'guildSite', path: 'guildSite.enabled', emoji: '🌍', name: 'موقع السيرفر', desc: 'صفحة عامة للسيرفر على موقع البوت' },
  { id: 'roleRestore', path: 'roleRestore.enabled', emoji: '♻️', name: 'استعادة الرولات', desc: 'إرجاع رولات العضو عند عودته خلال المدة المحددة' },
  { id: 'embedBuilder', path: 'embedBuilder.enabled', emoji: '🖼️', name: 'باني الإمبد', desc: 'بناء وحفظ ونشر Embeds من اللوحة أو الأمر', commands: ['embed'] },
];

const byId = new Map(modules.map((m) => [m.id, m]));
const byCommand = new Map(); const byComponent = new Map();
for (const m of modules) {
  for (const c of m.commands || []) byCommand.set(c, m);
  for (const c of m.components || []) byComponent.set(c, m);
}

function getPath(obj, dotted) { return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }
/** A module is enabled unless its flag is explicitly false. */
function isEnabled(settingsObj, idOrModule) {
  const m = typeof idOrModule === 'string' ? byId.get(idOrModule) : idOrModule;
  return !m || getPath(settingsObj, m.path) !== false;
}

module.exports = { modules, byId, forCommand: (n) => byCommand.get(n), forComponent: (p) => byComponent.get(p), isEnabled, getPath };
