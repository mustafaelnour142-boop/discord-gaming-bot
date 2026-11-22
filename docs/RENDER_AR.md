# ☁️ تشغيل البوت + لوحة التحكم مجاناً على Render (بدون بطاقة)

هذا الدليل ينقل البوت من الجهاز الحالي إلى **Render (خطة Free)** مع قاعدة بيانات خارجية مجانية **Turso**، بحيث:

- يعمل البوت **ولوحة التحكم** معاً في خدمة واحدة (`node src/render.js`).
- البيانات (المستويات، العملات، الإعدادات، النسخ الاحتياطية، جلسات اللوحة) محفوظة في Turso فلا تضيع عند إعادة التشغيل.
- البوت يمنع نفسه من "النوم" بـ ping ذاتي كل 10 دقائق، ومعه منبّه خارجي احتياطي.

> ⏱️ الوقت المتوقع: 30–45 دقيقة. البوت يتوقف 5–10 دقائق فقط أثناء النقل (الخطوة 5).

---

## 0) قبل أن تبدأ: الحقائق المهمة عن الخطط المجانية (موثّقة)

**Render Free** ([render.com/docs/free](https://render.com/docs/free)):
- لا يحتاج بطاقة ائتمان ([render.com/hosting/nodejs](https://render.com/hosting/nodejs)).
- الخدمة **تنام بعد 15 دقيقة** بدون أي طلب HTTP وارد (اتصال البوت بديسكورد صادر، فلا يُحسب)، وتستيقظ مع أول طلب خلال **دقيقة تقريباً** — لهذا يوجد الـ ping.
- **750 ساعة مجانية شهرياً** لكل Workspace = تكفي خدمة واحدة تعمل 24/7 (الشهر 744 ساعة كحد أقصى). ⚠️ لا تشغّل خدمة Free ثانية في نفس الحساب وإلا ستنفد الساعات وتُوقَف الخدمات حتى بداية الشهر.
- **القرص مؤقت**: أي ملف يُكتب يُمسح عند كل نشر/إعادة تشغيل/نوم — لذلك قاعدة SQLite المحلية لا تصلح هناك ونستخدم Turso.
- Render **قد يعيد تشغيل** الخدمة المجانية في أي وقت (البوت يعود خلال دقيقة تقريباً).
- 0.1 CPU و 512MB RAM. لا Shell ولا أقراص دائمة ولا مهام لمرة واحدة.
- **5GB نقل بيانات صادر شهرياً** (خطة Hobby) — تشمل ردود الموقع والطلبات التي يرسلها البوت. إذا انتهت بدون بطاقة تُوقف الخدمات حتى الشهر التالي ([outbound-bandwidth](https://render.com/docs/outbound-bandwidth)). كافية جداً لسيرفر صغير/متوسط.
- قد يوقف Render الخدمات المجانية التي تُنشئ حركة صادرة "عالية بشكل غير معتاد".
- قاعدة Render Postgres المجانية **تنتهي بعد 30 يوماً** — لذلك لا نستخدمها.

**Turso Free** ([turso.tech/pricing](https://turso.tech/pricing)):
- "Start free, no credit card required".
- 5GB تخزين، 500 مليون صف قراءة و**10 ملايين صف كتابة شهرياً**، و3GB مزامنة — أكثر من كافٍ (رسالة واحدة ≈ 3–6 صفوف كتابة).
- ⚠️ القواعد المجانية **تُؤرشف بعد 10 أيام بدون نشاط**. البوت يكتب "نبضة" كل 12 ساعة لمنع ذلك؛ ولو حصلت الأرشفة: من لوحة Turso أو `turso group unarchive <group>` ([المرجع](https://docs.turso.tech/cli/group/unarchive)).

**لماذا Turso وليس MongoDB Atlas؟** البوت مبني على SQL (SQLite) — Turso هو SQLite سحابي، فالكود نفسه يعمل بدون إعادة كتابة، والقراءات تتم من نسخة محلية سريعة (Embedded Replica) والكتابات تذهب إلى Turso فوراً. Atlas يتطلب إعادة كتابة كل طبقة البيانات.

---

## 1) ما الذي ستحتاجه (بالترتيب)

| # | الحساب / القيمة | من أين |
|---|---|---|
| 1 | حساب **GitHub** + مستودع (Repository) خاص | github.com |
| 2 | حساب **Turso** (سجّل بـ GitHub) + قاعدة بيانات | turso.tech |
| 3 | `TURSO_DATABASE_URL` و `TURSO_AUTH_TOKEN` | لوحة Turso |
| 4 | حساب **Render** (سجّل بـ GitHub) | render.com |
| 5 | `DISCORD_TOKEN` | Developer Portal → Bot (نفس التوكن الحالي) |
| 6 | `DISCORD_CLIENT_SECRET` | Developer Portal → OAuth2 |
| 7 | `FORTNITE_API_KEY` | dash.fortnite-api.com (نفس المفتاح الحالي) |
| 8 | حساب **UptimeRobot** أو **cron-job.org** (منبّه احتياطي) | uptimerobot.com / cron-job.org |

`CLIENT_ID` و `GUILD_ID` مكتوبة مسبقاً في `render.yaml`، و `SESSION_SECRET` يولّده Render تلقائياً.

---

## 2) رفع الكود إلى GitHub

المستودع جاهز محلياً (git) ولا يحتوي أي أسرار ولا `node_modules` ولا ملفات قاعدة بيانات.

1. ادخل [github.com/new](https://github.com/new) → الاسم `discord-gaming-bot` → اختر **Private** → **لا** تضف README/‏.gitignore → Create repository.
2. ارفع الكود (من مجلد المشروع):
   ```bash
   git remote add origin https://github.com/<اسمك>/discord-gaming-bot.git
   git push -u origin main
   ```
   (سيطلب GitHub اسم المستخدم و **Personal Access Token** بدل كلمة المرور.) أو اطلب من Grok Bot رفعه لك بعد موافقتك.

---

## 3) إنشاء قاعدة البيانات في Turso

1. ادخل [turso.tech](https://turso.tech) → **Sign up** → **Continue with GitHub** (بدون بطاقة).
2. من لوحة التحكم: **Create Database**
   - الاسم: `gaming-bot`
   - الموقع (Location / Group): **AWS US East (Virginia)** = `aws-us-east-1` ← يجب أن يطابق منطقة Render (Virginia) لأن كل كتابة رحلة شبكة.
3. افتح القاعدة وانسخ:
   - **URL** مثل `libsql://gaming-bot-<اسمك>.turso.io` ← هذا `TURSO_DATABASE_URL`
   - **Create Token** (صلاحية Read & Write، بدون انتهاء) ← هذا `TURSO_AUTH_TOKEN` (يظهر مرة واحدة، احفظه).

   أو بالـ CLI:
   ```bash
   turso db create gaming-bot --location aws-us-east-1
   turso db show gaming-bot --url
   turso db tokens create gaming-bot
   ```

> 🔒 لا تنشر التوكن في أي مكان عام ولا تضعه داخل المستودع.

---

## 4) (اختياري لكن مستحسن) تجربة الاتصال قبل النقل

على الجهاز الحالي (لا يكتب شيئاً):
```bash
cd discord-gaming-bot
TURSO_DATABASE_URL='libsql://...' TURSO_AUTH_TOKEN='...' npm run migrate:remote -- --dry-run
```
يعرض عدد الصفوف التي ستُنسخ.

---

## 5) النقل: إيقاف البوت المحلي ← نسخ البيانات ← تشغيل Render

> ⚠️ **يجب ألا يعمل البوت في مكانين معاً** (ردود مكررة وبيانات متضاربة). نفّذ الخطوات بالترتيب.

**5.1 أوقف البوت واللوحة على الجهاز الحالي:**
```bash
pm2 stop discord-gaming-bot discord-dashboard
```

**5.2 انسخ البيانات إلى Turso:**
```bash
TURSO_DATABASE_URL='libsql://...' TURSO_AUTH_TOKEN='...' npm run migrate:remote
```
السكربت يطبّق هيكل الجداول على Turso، ينسخ كل الجداول، ثم **يتحقق** من الأعداد من نسخة جديدة تماماً. لو كانت القاعدة البعيدة فيها بيانات يرفض إلا مع `--force` (يستبدلها). جلسات اللوحة لا تُنسخ (ستسجّل دخولك مرة أخرى فقط).

**5.3 أنشئ الخدمة على Render من الـ Blueprint:**
1. ادخل [render.com](https://render.com) → **Get Started** → **GitHub** (بدون بطاقة) واسمح لـ Render بالوصول إلى مستودع `discord-gaming-bot`.
2. **New → Blueprint** → اختر المستودع → Render يقرأ `render.yaml` ويعرض خدمة واحدة `discord-gaming-bot` (Free, Virginia).
3. سيطلب قيم الأسرار — الصقها:
   | المفتاح | القيمة |
   |---|---|
   | `DISCORD_TOKEN` | توكن البوت |
   | `DISCORD_CLIENT_SECRET` | Client Secret |
   | `FORTNITE_API_KEY` | مفتاح fortnite-api |
   | `TURSO_DATABASE_URL` | `libsql://...` |
   | `TURSO_AUTH_TOKEN` | توكن Turso |
   | `DASHBOARD_URL` | **اتركه فارغاً** (يُستخدم رابط Render تلقائياً). إن أجبرك على قيمة ضع `https://discord-gaming-bot.onrender.com` أو الرابط الذي سيظهر لك. |
4. **Apply / Deploy Blueprint**. أول بناء يأخذ 2–5 دقائق.
5. افتح **Logs** للخدمة وانتظر:
   - `libsql embedded replica connected to the remote database (Turso)`
   - `listening on http://0.0.0.0:10000`
   - `[keepalive] self-ping https://....onrender.com/health every 10 min`
   - رسالة جاهزية البوت (Ready).
6. افتح `https://<رابط-الخدمة>.onrender.com/health` ← يجب أن ترى `"ok":true` و `"ready":true` و `"remote":true`.

> لو تغيّرت قيمة سرية لاحقاً: Render → الخدمة → **Environment** → عدّل → Save (يعيد النشر تلقائياً). ملاحظة: Render لا يطلب قيم `sync: false` إلا عند الإنشاء الأول.

---

## 6) رابط تسجيل الدخول للوحة (OAuth2 Redirect)

1. [Developer Portal](https://discord.com/developers/applications) → تطبيق البوت → **OAuth2** → **Redirects** → **Add Redirect**:
   ```
   https://<رابط-الخدمة>.onrender.com/auth/callback
   ```
2. **Save Changes**.
3. افتح `https://<رابط-الخدمة>.onrender.com` → تسجيل الدخول بديسكورد → اختر السيرفر.

(يمكنك حذف رابط localhost القديم من Redirects بعد التأكد.)

---

## 7) المنبّه الخارجي الاحتياطي (يمنع النوم لو توقف الـ ping الذاتي)

الـ ping الذاتي يعمل فقط والخدمة مستيقظة؛ لو أعاد Render تشغيلها أو نامت لأي سبب، المنبّه الخارجي يوقظها.

**الخيار أ — UptimeRobot** (مجاني، بدون بطاقة، 50 مراقِب، كل 5 دقائق — [الأسعار](https://uptimerobot.com/pricing/)):
1. سجّل في [uptimerobot.com](https://uptimerobot.com) → **New monitor**.
2. النوع **HTTP(s)** — الرابط `https://<رابط-الخدمة>.onrender.com/health` — الفاصل **5 minutes** → Create.
3. (اختياري) فعّل تنبيه البريد ليصلك إشعار لو توقف البوت (`/health` يرجع 503 إذا انقطع البوت عن ديسكورد أكثر من 5 دقائق).

**الخيار ب — cron-job.org** (مجاني بالكامل، حتى مرة كل دقيقة — [cron-job.org](https://cron-job.org/en/)):
1. سجّل → **Create cronjob**.
2. URL: `https://<رابط-الخدمة>.onrender.com/health` — الجدول: **Every 10 minutes** → Create.

---

## 8) بعد التأكد أن كل شيء يعمل على Render

على الجهاز القديم احذف تطبيقات PM2 حتى لا تعود للعمل بعد إعادة تشغيل الجهاز:
```bash
pm2 delete discord-gaming-bot discord-dashboard && pm2 save
```
(أو اتركها **متوقفة** كخطة رجوع: `pm2 start discord-gaming-bot` — لكن بعد إيقاف خدمة Render أولاً، وبيانات Render الجديدة لن تكون في القاعدة المحلية.)

---

## 9) ملاحظات وحدود يجب معرفتها

- **إعادة التشغيل/النشر**: عند كل `git push` ينشر Render نسخة جديدة. أثناء النشر قد تعمل النسختان معاً لثوانٍ (zero-downtime) — تجنب النشر أثناء فعالية مهمة.
- **سرعة الكتابة**: القراءة محلية وفورية، والكتابة رحلة شبكة إلى Turso (أجزاء من الملي ثانية إلى بضع ملي ثوانٍ عند نفس المنطقة). لهذا يجب أن تكون Render و Turso في Virginia معاً.
- **النسخ الاحتياطية**: نسخ JSON لكل سيرفر تُحفظ داخل قاعدة البيانات (لا تضيع)، لكن لقطة ملف SQLite الكاملة غير متاحة على Render (Turso نفسه يحتفظ بالبيانات).
- **السجلات**: من Render → Logs (لا يوجد ملف logs دائم).
- **Message Content Intent**: ما زال يجب تفعيله من Developer Portal → Bot → Privileged Gateway Intents لتعمل فلاتر الكلمات/الروابط.
- **الأمان**: جلسات اللوحة مشفّرة (AES-256-GCM) ومعرّفاتها مُجزّأة (HMAC) بمفتاح `SESSION_SECRET`؛ الكوكي HttpOnly + Secure + SameSite=Lax؛ كل طلب تعديل محمي بـ CSRF.

## 10) حل المشاكل

| المشكلة | الحل |
|---|---|
| `/health` يرجع 503 | البوت غير متصل بديسكورد منذ أكثر من 5 دقائق — راجع Logs (توكن خاطئ؟ Intents؟). Render يعيد تشغيل الخدمة تلقائياً عند فشل الفحص. |
| `TURSO_DATABASE_URL is not set` أو تحذير "لا توجد قاعدة بيانات خارجية" | أضف المتغيرين في Environment ثم Save. |
| خطأ اتصال بـ Turso عند التشغيل | القاعدة مؤرشفة (10 أيام بلا نشاط) أو التوكن منتهي → Unarchive من لوحة Turso أو أنشئ توكن جديد. |
| `Invalid OAuth2 redirect_uri` | الرابط في Developer Portal لا يطابق `https://<الخدمة>.onrender.com/auth/callback` حرفياً. |
| الخدمة "Suspended" | نفدت الـ 750 ساعة أو الـ 5GB — تأكد أنه لا توجد خدمة Free أخرى في الحساب؛ تعود بداية الشهر. |
| أول فتح للموقع بطيء (دقيقة) | الخدمة كانت نائمة — تأكد أن المنبّه الخارجي يعمل. |

---

### للمطوّرين
- الدخول: `src/render.js` (بوت + لوحة + `/health` + keep-alive + heartbeat + إيقاف آمن عند SIGTERM).
- اختيار القاعدة: `DB_DRIVER=sqlite|libsql` (`src/db/driver.js`). المحلي الافتراضي يبقى SQLite.
- الاختبارات: `npm test` (SQLite)، و `SQLD_BIN=/path/to/sqld npm run test:libsql` (libsql محلي + Embedded Replica مقابل خادم libSQL محلي — بدون حساب Turso).
