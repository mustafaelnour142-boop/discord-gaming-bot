'use strict';
/**
 * Public legal pages (Privacy Policy + Terms of Service), served without login at
 * /privacy and /terms. Discord requires these URLs in the Developer Portal for
 * public bots, and bot-listing sites ask for them too. Arabic first (the bot's
 * primary language) with an English summary at the end of each page.
 * Keep the data list in sync with src/db/migrations when storage changes.
 */
const UPDATED = '2026-12-21';

function layout(title, body) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#05060d"><title>${title} · Management-Bot / NEXUS</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
body{margin:0;background:#05060d;color:#e5e7eb;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.9}
main{max-width:820px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:1.7rem;margin:.2em 0}h2{font-size:1.2rem;margin:1.6em 0 .4em;color:#c4b5fd}
p,li{color:#cbd5e1}.muted{color:#94a3b8;font-size:.92rem}
a{color:#67e8f9}nav{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:8px}
.en{direction:ltr;text-align:left;border-top:1px solid #1e293b;margin-top:40px;padding-top:8px}
code{background:#111827;padding:1px 6px;border-radius:6px}
</style></head><body><main>
<nav><a href="/">NEXUS — لوحة التحكم</a><a href="/privacy">سياسة الخصوصية</a><a href="/terms">شروط الاستخدام</a></nav>
${body}
<footer class="muted" style="border-top:1px solid #1e293b;margin-top:40px;padding-top:16px">
👨‍💻 المصمم والمطور <b>Mustafa Elnour</b> ·
<a href="https://www.instagram.com/eln0ur_" target="_blank" rel="noopener noreferrer">Instagram</a> ·
<a href="https://www.tiktok.com/@eln0ur_1" target="_blank" rel="noopener noreferrer">TikTok</a> ·
<a href="https://github.com/mustafaelnour142-boop" target="_blank" rel="noopener noreferrer">GitHub</a>
</footer>
</main></body></html>`;
}

function privacyPage() {
  return layout('سياسة الخصوصية', `
<h1>سياسة الخصوصية — Management-Bot</h1>
<p class="muted">آخر تحديث: ${UPDATED}</p>
<p>Management-Bot بوت ديسكورد للألعاب والمجتمعات، ولوحة تحكمه على الويب اسمها NEXUS. توضح هذه الصفحة البيانات التي يخزنها البوت ولماذا، وكيف تُحذف.</p>

<h2>البيانات التي نخزنها</h2>
<p>تُخزن البيانات لكل سيرفر (Guild) على حدة، وترتبط بمعرّفات ديسكورد (IDs) لا بكلمات مرور — البوت لا يطلب كلمة مرورك أبداً ولا يصل إلى حسابك الشخصي.</p>
<ul>
<li><b>إعدادات السيرفر:</b> القنوات والرتب المختارة، تفعيل الأنظمة، النصوص المخصصة، إعدادات الذكاء الاصطناعي.</li>
<li><b>نشاط الأعضاء وتقدمهم:</b> نقاط الخبرة (XP) والمستوى، عدد الرسائل ودقائق الصوت، آخر نشاط، حالة الغياب (AFK) إن ضبطتها، وسجل النشاط اليومي.</li>
<li><b>الاقتصاد داخل البوت:</b> العملات، المخزون والمشتريات من متجر السيرفر، حالة VIP. هذه عملات افتراضية داخل اللعبة فقط وليست مالاً حقيقياً.</li>
<li><b>الإشراف:</b> التحذيرات وحالات الإشراف (كتم/طرد/حظر) مع السبب والمنفّذ، والبلاغات، وحالات الإشراف بالذكاء الاصطناعي إن فعّلها السيرفر.</li>
<li><b>التذاكر:</b> نوع التذكرة وموضوعها وحالتها ومن استلمها، ونسخ المحادثة (transcripts) عند طلبها من الطاقم.</li>
<li><b>الحسابات المرتبطة اختيارياً:</b> أسماء/معرّفات حسابات الألعاب التي تربطها بنفسك (مثل Fortnite وeFootball) ورتبها، وإحصاءات اللعب المرتبطة بها.</li>
<li><b>المجتمع والفعاليات:</b> البطولات والمباريات، السحوبات والتصويتات، الكلانات، أعياد الميلاد إن أدخلتها (اليوم والشهر، والسنة اختيارية)، البثوث المتابَعة.</li>
<li><b>الذكاء الاصطناعي:</b> أسئلتك للبوت وإجاباته، وذاكرة سياق محدودة، وقاعدة معرفة السيرفر (قوانينه ومعلوماته) التي يبنيها الطاقم، وسجلات تدقيق لأدوات الذكاء الاصطناعي.</li>
<li><b>لوحة NEXUS:</b> جلسة تسجيل الدخول عبر ديسكورد (OAuth)، تفضيلاتك في اللوحة، وسجل إجراءات الإدارة في اللوحة، والنسخ الاحتياطية التي ينشئها طاقم السيرفر.</li>
</ul>
<p>لا يخزن البوت محتوى رسائل السيرفر بشكل عام؛ الاستثناءات هي ما يلزم لتشغيل ميزة طلبتها أو فعّلها الطاقم (مثل موضوع التذكرة، سؤالك للذكاء الاصطناعي، أو نسخة تذكرة يطلبها الطاقم).</p>

<h2>كيف نستخدم البيانات</h2>
<ul>
<li>تشغيل ميزات البوت داخل سيرفرك فقط (مستويات، اقتصاد، إشراف، تذاكر، بطولات، ذكاء اصطناعي).</li>
<li>لا نبيع البيانات ولا نستخدمها للإعلانات ولا نشاركها مع أطراف ثالثة للتسويق.</li>
</ul>

<h2>خدمات خارجية</h2>
<ul>
<li><b>Discord:</b> منصة التشغيل وتسجيل الدخول للوحة (OAuth)؛ تخضع بياناتك أيضاً لسياسة خصوصية Discord.</li>
<li><b>Google Gemini:</b> عند استخدام ميزات الذكاء الاصطناعي تُرسل أسئلتك وسياق السيرفر اللازم للإجابة إلى واجهة Gemini.</li>
<li><b>مصادر ألعاب وأخبار:</b> تُطلب بيانات عامة (أخبار، متجر Fortnite، بثوث YouTube/Twitch) دون بيانات شخصية عنك، عدا اسم حساب لعبة ربطته بنفسك عند طلب إحصاءاته.</li>
<li><b>الاستضافة وقاعدة البيانات:</b> يعمل البوت على Render وتُخزن قاعدة البيانات لدى Turso (libSQL).</li>
</ul>

<h2>الاحتفاظ والحذف</h2>
<ul>
<li>عند إزالة البوت من سيرفر، تُحذف بيانات ذلك السيرفر من قاعدة البيانات (الإعدادات، تقدم الأعضاء، الاقتصاد، الإشراف، التذاكر، ذاكرة الذكاء الاصطناعي، النسخ الاحتياطية).</li>
<li>يمكن لطاقم السيرفر حذف أو إعادة ضبط بيانات من لوحة NEXUS، ويمكنك طلب حذف بياناتك عبر طاقم سيرفرك أو مالك البوت.</li>
<li>قد تبقى نسخ تقنية مؤقتة في سجلات الخادم لفترة قصيرة لأغراض الأمان وتشخيص الأعطال.</li>
</ul>

<h2>الأمان</h2>
<p>لوحة NEXUS محمية بتسجيل دخول Discord وصلاحية إدارة السيرفر، مع مستويات صلاحية أدق للعمليات الحساسة وحماية CSRF وجلسات مشفرة. لا تشارك توكن البوت أو Client Secret مع أي شخص.</p>

<h2>التواصل</h2>
<p>لأسئلة الخصوصية أو طلب حذف بيانات، تواصل مع طاقم السيرفر الذي تستخدم فيه البوت أو مع مطوّر البوت <b>Mustafa Elnour</b> عبر <a href="https://www.instagram.com/eln0ur_" target="_blank" rel="noopener noreferrer">Instagram</a> أو <a href="https://www.tiktok.com/@eln0ur_1" target="_blank" rel="noopener noreferrer">TikTok</a> أو <a href="https://github.com/mustafaelnour142-boop">GitHub</a>.</p>

<section class="en" lang="en">
<h2>Privacy Policy — English summary</h2>
<p>Management-Bot stores per-server data keyed by Discord IDs: server settings; member XP/levels, message and voice counts; in-bot economy (virtual coins, inventory, VIP); moderation warnings/cases and reports; support tickets and transcripts; optionally linked game accounts (e.g. Fortnite, eFootball) and their stats; tournaments, giveaways, polls, clans, birthdays you enter; AI questions/answers, limited context memory and the server knowledge base; and Nexus dashboard sessions, preferences, audit logs and staff-made backups. It does not ask for your password and does not store general message content except what a feature you or server staff enabled requires (ticket subjects, AI questions, requested transcripts). Data is used only to run bot features in your server — never sold or used for advertising. AI features send your questions and needed server context to Google Gemini; hosting is on Render with the database on Turso. When the bot is removed from a server, that server's data is deleted from the database. For privacy questions or data-deletion requests, contact your server staff or the developer via GitHub.</p>
</section>`);
}

function termsPage() {
  return layout('شروط الاستخدام', `
<h1>شروط الاستخدام — Management-Bot</h1>
<p class="muted">آخر تحديث: ${UPDATED}</p>
<p>باستخدامك Management-Bot أو إضافته إلى سيرفرك فأنت توافق على هذه الشروط، إضافة إلى <a href="https://discord.com/terms">شروط خدمة Discord</a> وإرشادات مجتمعه.</p>

<h2>الخدمة</h2>
<ul>
<li>البوت يقدم ميزات ألعاب ومجتمع وإشراف وذكاء اصطناعي ولوحة تحكم NEXUS، كما هي متاحة، دون ضمان توفر دائم أو خلو من الأخطاء.</li>
<li>قد تتغير الميزات أو تتوقف أو تُحدّث في أي وقت، وقد تُفرض حدود استخدام (مثل حدود الذكاء الاصطناعي اليومية) لحماية الخدمة.</li>
</ul>

<h2>مسؤولياتك</h2>
<ul>
<li>إدارة سيرفرك وصلاحياته مسؤوليتك؛ راجع إعدادات البوت والرتب والقنوات بعد الإعداد.</li>
<li>ممنوع استخدام البوت للإزعاج (spam)، أو التحايل، أو انتحال الشخصية، أو انتهاك حقوق الآخرين، أو أي نشاط مخالف لشروط Discord أو القانون.</li>
<li>ممنوع محاولة الوصول غير المصرح به إلى لوحة NEXUS أو بيانات سيرفرات أخرى، أو إساءة استخدام واجهات البوت بما يضر بالخدمة أو بالآخرين.</li>
<li>المحتوى الذي تدخله (نصوص، إعدادات، أسئلة للذكاء الاصطناعي) مسؤوليتك، وإجابات الذكاء الاصطناعي قد تخطئ — تحقق منها قبل الاعتماد عليها.</li>
</ul>

<h2>العملات والمشتريات الافتراضية</h2>
<p>عملات البوت ومشتريات متجره وVIP عناصر افتراضية داخل السيرفر فقط، لا قيمة نقدية لها ولا تُستبدل بمال حقيقي، وقد تُعاد ضبطها من طاقم السيرفر.</p>

<h2>الإيقاف والإزالة</h2>
<ul>
<li>يمكنك إزالة البوت من سيرفرك في أي وقت؛ عندها تُحذف بيانات السيرفر كما في <a href="/privacy">سياسة الخصوصية</a>.</li>
<li>قد نقيّد أو نوقف استخدام سيرفر أو مستخدم يسيء استخدام الخدمة أو يخالف هذه الشروط.</li>
</ul>

<h2>حدود المسؤولية</h2>
<p>إلى الحد الذي يسمح به القانون، لا يتحمل مطوّر البوت مسؤولية أضرار ناتجة عن توقف الخدمة أو فقدان بيانات افتراضية أو قرارات إشراف اتخذها طاقم سيرفرك أو محتوى أنتجه الذكاء الاصطناعي.</p>

<h2>تغيير الشروط والتواصل</h2>
<p>قد تُحدّث هذه الشروط، ويُعد استمرار الاستخدام بعد التحديث موافقة عليها. للأسئلة تواصل مع طاقم سيرفرك أو مطوّر البوت <b>Mustafa Elnour</b> عبر <a href="https://www.instagram.com/eln0ur_" target="_blank" rel="noopener noreferrer">Instagram</a> أو <a href="https://www.tiktok.com/@eln0ur_1" target="_blank" rel="noopener noreferrer">TikTok</a> أو <a href="https://github.com/mustafaelnour142-boop">GitHub</a>.</p>

<section class="en" lang="en">
<h2>Terms of Service — English summary</h2>
<p>By using Management-Bot or adding it to your server you agree to these terms plus Discord's Terms of Service and Community Guidelines. The bot (games, community, moderation, AI features and the Nexus dashboard) is provided as available, without guarantees of uptime or error-free operation; features and usage limits may change. You are responsible for your server's configuration and for content you enter; AI answers can be wrong. Spam, abuse, impersonation, unauthorized access to Nexus or other servers' data, and any use violating Discord's terms or the law are prohibited. In-bot coins, shop items and VIP are virtual only, with no cash value. You may remove the bot at any time, which deletes your server's data as described in the Privacy Policy; abusive servers or users may be restricted. To the extent permitted by law, the developer is not liable for downtime, lost virtual data, your staff's moderation decisions, or AI-generated content. Terms may be updated; continued use means acceptance.</p>
</section>`);
}

module.exports = { privacyPage, termsPage, UPDATED };
