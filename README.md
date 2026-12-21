# 🥷 NEXORA — بوت ألعاب وإدارة عربي متكامل

NEXORA — بوت ألعاب وإدارة عربي متكامل: Fortnite وeFootball وFC وGTA، اقتصاد ومستويات، بطولات، تذاكر دعم، إشراف تلقائي، ذكاء اصطناعي ولوحة تحكم. من تطوير Mustafa Elnour

**الألعاب المدعومة:** 🪂 Fortnite · ⚽ eFootball · 🥅 EA SPORTS FC · 🚗 GTA 6 / GTA Online · 🛹 skate. · 🔥 Free Fire

**👨‍💻 المصمم والمطوّر:** Mustafa Elnour — [GitHub](https://github.com/mustafaelnour142-boop) · [Instagram](https://www.instagram.com/eln0ur_) · [TikTok](https://www.tiktok.com/@eln0ur_1)

### ⚡ قدرات البوت باختصار
- رتب لكل لعبة ورتب رانك، وربط حسابك في اللعبة (`/link`).
- البحث عن لاعبين (LFG) والسكواد لكل الألعاب.
- أخبار وتحديثات تلقائية لكل لعبة (Fortnite عبر fortnite-api.com، والباقي عبر Google News RSS).
- بطولات، كلانات، تسجيل مباريات، تحديات يومية وأسبوعية لكل لعبة.
- مستويات XP، اقتصاد ومتجر وVIP، إشراف وفلتر تلقائي وتذاكر وسجلات.
- ترفيه: نكت وتحديات لكل لعبة، وين ننزل (Fortnite / Free Fire)، تشكيلات وفرق (eFootball / FC)، مهمات GTA، تريكات skate.
- `/games list` و `/games info` لمعلومات كل لعبة وميزاتها، ولوحة تحكم ويب.
- 🔴 تنبيهات البث المباشر والفيديوهات الجديدة (YouTube مجاناً، Twitch اختياري) عبر `/streams`.
- 🖼️ بطاقة ترحيب مصممة (PNG) بصورة العضو واسمه ورقمه واسم السيرفر.
- 🎁 رتب مكافآت تلقائية حسب المستوى مع احترام ترتيب الرتب.
- ⚽👑 تصنيف eFootball بصور الديفيجن مع مراجعة الطاقم ومنع تزوير الحسابات (`/efootball`).
- 🏆 بطولات إقصاء بتصنيف (Seeding) أو قرعة، BYE تلقائي، وشجرة مصورة.

بوت متكامل بالعربية (مع بنية جاهزة لإضافة الإنجليزية) لإدارة سيرفر ألعاب: إدارة ورقابة، تذاكر، مستويات واقتصاد، كلانات وبطولات، LFG، أخبار تلقائية، وأكثر من 45 ميزة — كلها **أوامر سلاش** (Slash Commands).

- **التقنيات:** Node.js 24، discord.js v14، SQLite عبر better-sqlite3 (طبقة بيانات قابلة للاستبدال بـ MongoDB).
- **عدد الأوامر:** 49 أمراً رئيسياً تحتوي 182 أمراً فرعياً (أقل بكثير من حد ديسكورد 100 أمر).
- **24/7:** ملفات جاهزة لـ PM2 و Docker / docker-compose.

---

## 1) إنشاء البوت في Discord Developer Portal

1. ادخل إلى https://discord.com/developers/applications واضغط **New Application** واختر اسماً.
2. من صفحة **General Information** انسخ **Application ID** ← هذا هو `CLIENT_ID`.
3. من قسم **Bot**:
   - اضغط **Reset Token** وانسخ التوكن ← هذا هو `DISCORD_TOKEN` (لا تشاركه مع أحد أبداً).
   - فعّل الـ **Privileged Gateway Intents** التالية:
     | Intent | لماذا؟ | إلزامي؟ |
     |---|---|---|
     | **Server Members Intent** | رسائل الترحيب، سجل الدخول/الخروج، الرتب، كشف غير النشطين | ✅ نعم |
     | **Message Content Intent** | فلتر السبام والروابط والكلمات، AFK، التثبيت التلقائي بالكلمات، XP | ✅ نعم |
     | **Presence Intent** | فقط لعرض عدد المتصلين في `/stats server` | اختياري (فعّله ثم ضع `ENABLE_PRESENCE=true`) |
   > إذا نسيت تفعيل Intent، البوت لن يتوقف: يكتشف ذلك تلقائياً عند التشغيل ويعمل بوضع محدود مع تحذير في السجل. بعد التفعيل نفّذ `pm2 restart discord-gaming-bot`.
4. فعّل **Developer Mode** في ديسكورد (الإعدادات ← Advanced)، ثم كليك يمين على سيرفرك ← **Copy Server ID** ← هذا هو `GUILD_ID`.

## 2) رابط دعوة البوت

بعد ضبط `.env` شغّل:
```bash
npm run invite
```
سيطبع رابطاً بالصلاحيات المطلوبة بالضبط. أو استخدم هذا الرابط مع استبدال `CLIENT_ID`:

```
https://discord.com/oauth2/authorize?client_id=CLIENT_ID&permissions=1374816824534&integration_type=0&scope=bot+applications.commands
```

الصلاحيات المضمنة: عرض القنوات، إرسال الرسائل (وفي الثريدات)، Embed، إرفاق ملفات، قراءة السجل، تفاعلات، إيموجي خارجي، إدارة الرسائل، إدارة القنوات، إدارة الرتب، إدارة الألقاب، طرد، حظر، تايم أوت، اتصال وتحدث صوتي، نقل الأعضاء، كتم صوتي، منشن everyone، عرض سجل التدقيق.

> 💡 بديل أسهل: `permissions=8` (Administrator) — لكن الصلاحيات المحددة أعلاه أكثر أماناً.
>
> ⚠️ **مهم:** اسحب رتبة البوت في إعدادات السيرفر **فوق** كل الرتب التي سيعطيها أو يديرها (رتب الألعاب، المستويات، VIP، Muted…) وإلا ستفشل الأوامر برسالة واضحة.

## 3) التثبيت والإعداد

```bash
# 1. فك الضغط وادخل للمجلد
cd discord-gaming-bot

# 2. ثبّت الحزم
npm install

# 3. أنشئ ملف الإعدادات
cp .env.example .env
#    ثم عدّل .env وضع DISCORD_TOKEN و CLIENT_ID و GUILD_ID

# 4. سجّل أوامر السلاش في سيرفرك (فوري)
npm run deploy
#    أو عالمياً لكل السيرفرات (قد يستغرق حتى ساعة):  npm run deploy:global
#    لحذف الأوامر:  node scripts/deploy-commands.js --clear

# 5. شغّل البوت
npm start          # أو npm run dev للتطوير (إعادة تشغيل تلقائية)
```

### متغيرات البيئة (`.env`)
| المتغير | الوصف |
|---|---|
| `DISCORD_TOKEN` | **مطلوب** — توكن البوت |
| `CLIENT_ID` | **مطلوب** — Application ID |
| `GUILD_ID` | **مطلوب لـ `npm run deploy`** — ID سيرفرك |
| `FORTNITE_API_KEY` | اختياري — مفتاح مجاني من https://dash.fortnite-api.com لتفعيل `/stats fortnite` والتحقق من الحسابات |
| `EFOOTBALL_RSS_URL` / `FORTNITE_RSS_URL` / `FC_RSS_URL` / `GTA_RSS_URL` / `SKATE_RSS_URL` / `FREEFIRE_RSS_URL` | اختياري — استبدال مصادر RSS الافتراضية للأخبار |
| `NEWS_POLL_MINUTES` | كل كم دقيقة يفحص الأخبار (افتراضي 15) |
| `OWNER_IDS` | IDs مالكي البوت (صلاحية كاملة) مفصولة بفاصلة |
| `DEFAULT_LANGUAGE` | `ar` (افتراضي) أو `en` |
| `ENABLE_PRESENCE` | `true` لتفعيل Presence Intent |
| `DATABASE_PATH` / `BACKUP_DIR` | مسار قاعدة البيانات والنسخ الاحتياطية |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` |
| `TZ` | المنطقة الزمنية لتفسير الأوقات في الأوامر (مثل `Asia/Riyadh`) |

### الإعداد داخل ديسكورد (أول مرة)
1. اكتب **`/setup quick`** ← ينشئ تلقائياً: قنوات السجلات والترحيب والأخبار و LFG والبطولات، رتب الألعاب و Muted، تصنيف التذاكر، وروم الصوت المؤقت.
2. **`/setup panel`** ← لوحة تحكم تفاعلية بأزرار لتفعيل/تعطيل الأنظمة.
3. **`/setup gameroles`** ← رسالة أزرار ليختار الأعضاء ألعابهم (Fortnite / eFootball / EA FC / GTA / skate. / Free Fire).
4. **`/setup tickets`** ← لوحة فتح التذاكر.
5. عدّل أي شيء لاحقاً عبر **`/config`** و **`/messages`**.

## 4) التشغيل 24/7

> ☁️ **بدون جهاز وبدون بطاقة؟** شغّل البوت + اللوحة مجاناً على **Render** مع قاعدة **Turso** — الدليل الكامل خطوة بخطوة: [`docs/RENDER_AR.md`](docs/RENDER_AR.md).

### الخيار أ: PM2 (موصى به على VPS)
```bash
npm install -g pm2
pm2 start ecosystem.config.js   # يشغّل البوت + لوحة التحكم (+ النفق إن وُجد)
pm2 save
pm2 startup        # نفّذ الأمر الذي يطبعه ليعمل البوت تلقائياً بعد إعادة تشغيل السيرفر
pm2 logs discord-gaming-bot   # عرض السجلات
pm2 restart discord-gaming-bot
```

### الخيار ب: Docker
```bash
cp .env.example .env   # وعدّله
docker compose run --rm deploy     # تسجيل الأوامر (مرة واحدة أو بعد إضافة أوامر)
docker compose up -d --build       # تشغيل دائم (restart: unless-stopped)
docker compose logs -f bot
```
قاعدة البيانات والنسخ الاحتياطية محفوظة في `./data` و `./backups` على الجهاز المضيف.

### الخيار ج: VPS من الصفر (Ubuntu)
```bash
sudo apt update && sudo apt install -y curl git build-essential
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
# ارفع المشروع (scp أو git clone) ثم:
cd discord-gaming-bot && npm install && cp .env.example .env && nano .env
npm run deploy
sudo npm install -g pm2 && pm2 start ecosystem.config.js && pm2 save && pm2 startup
```
> أي VPS بـ 1GB RAM يكفي. استضافات مجانية مثل Railway / Render تعمل أيضاً عبر Dockerfile (تأكد من وجود قرص دائم لملف قاعدة البيانات).

## 5) قائمة الأوامر حسب الفئة

الأرقام بين القوسين = رقم الميزة من القائمة الأصلية (45 ميزة).

### 📌 عام
| الأمر | الوصف |
|---|---|
| `/help` | قائمة الأوامر بقائمة منسدلة حسب الفئة، تعرض فقط ما تملك صلاحيته (6) |
| `/info server · user · bot · avatar · role` | معلومات السيرفر/العضو/البوت (5) |
| `/ping` | سرعة الاستجابة |

### 🛡️ الإدارة والرقابة
| الأمر | الوصف |
|---|---|
| `/kick` · `/ban` (مع مدة اختيارية) · `/unban` · `/timeout set/remove` | طرد وحظر (مؤقت أو دائم) وتايم أوت مع احترام تسلسل الرتب (1) |
| `/mute add/remove` | ميوت كتابي وصوتي برتبة Muted مع مدة (8) |
| `/warn add/list/remove/clear` | تحذيرات مع سجل وعقوبة تلقائية عند الوصول لحد معين (9) |
| `/purge` | حذف جماعي مع فلاتر (عضو، بوتات، روابط، صور، نص) (10) |
| `/voice lock/unlock/limit/move/moveall/disconnect/rename` | إدارة القنوات الصوتية (14) |

### ⚙️ الإعدادات ولوحة التحكم
| الأمر | الوصف |
|---|---|
| `/setup quick/panel/gameroles/tickets` | تجهيز سريع، لوحة تحكم، رتب الألعاب، لوحة التذاكر (41، 3، 11) |
| `/config view/channel/role/category/gamerole/welcome/theme/language/cooldown/permission/command/leveling/news/tempvoice/tickets/inactive/reset` | كل الإعدادات: القنوات، الترحيب (2)، الثيم فاتح/داكن (42)، صلاحيات الرتب والأوامر وتعطيلها (43، 7)، الكولداون… (41) |
| `/messages set/reset/list/preview` | تخصيص أي رد أو رسالة للبوت بالكامل مع متغيرات (44) |
| `/filter words/domains/settings/status` | فلتر السبام والروابط والكلمات الممنوعة (يدعم تطبيع الحروف العربية) (13) |
| `/backup create/list/restore` | نسخ احتياطي واستعادة (40) |
| `/autopin keyword/role/reactions/pin/list/remove` | تثبيت الرسائل المهمة تلقائياً (32) |
| `/ticket panel/add/remove/rename/categories/stats` | نظام التذاكر مع أقسام وسجل HTML (11) |
| `/levels role-add/role-remove/roles/reward-mode/role-sync/give-xp/give-coins` | رتب مكافآت المستويات: تُعطى تلقائياً عند الترقية، مع خيار إزالة المكافآت السابقة (`reward-mode`)، وفحص ترتيب الرتب وصلاحية Manage Roles؛ ومنح XP/عملات (16، 19) |
| `/inactive list/mark` | كشف غير النشطين ورتبة تلقائية (29) |

### 🎮 الألعاب
| الأمر | الوصف |
|---|---|
| `/efootball link/submit/top/rank/setup/remove/unlink/relink` | تصنيف eFootball للسيرفر: ربط الاسم والـID (معرّف واحد = حساب واحد)، إرسال صورة الديفيجن والنقاط للمراجعة (قبول ✅ / رفض ❌ / 🎥 طلب إثبات)، لوحة متصدرين تتحدث تلقائياً، ولقب 👑 eFootball King للأول |
| `/fnvote vote/top/status/setup/player add·remove·list/reset` | تصويت فورت نايت (بدون كتابة أوامر: لوحة مثبّتة برسالتين 🎯/⚡ وزر لكل لاعب، قائمة منسدلة لو أكثر من 25، اللاعبين = رتبة Fortnite + قائمة الإدارة `/fnvote player`، والأرقام تتحدث حيّة): 🎯 أفضل أيم و ⚡ أفضل إيديت (صوت واحد لكل فئة وتقدر تغيّره، بدون تصويت لنفسك أو لبوت)، لوحة متصدرين حية مثبّتة، ورتب الأبطال `🎯 Fortnite Best Aim` / `⚡ Fortnite Best Edit` للأول بفارق صوت |
| `/birthday set/remove/view/list/set-user/remove-user/setup` | أعياد الميلاد 🎂: كل عضو يسجّل يوم وشهر ميلاده (السنة اختيارية وما تظهر لأحد)، والبوت ينشر تهنئة بالعربي في قناة التهاني، ويعطي رتبة `🎂│عيد ميلاد` لمدة 24 ساعة وهدية كوينز (مرة في السنة). المنطقة الزمنية الافتراضية Europe/Berlin وقابلة للتعديل |
| `/fnshop setup/now/weekly-setup/weekly-run/weekly-last` | حزمة فورت نايت (إدارة): قناة واحدة لمتجر العناصر اليومي (صورة شبكة + قوائم الأقسام بعد تجديد 00:00 UTC بدقائق، منشن رتبة اختياري)، والترتيب الأسبوعي كل أحد (أفضل 5 حسب فوز/كيلز الحسابات المربوطة بـ `/link` بفرق لقطات الأسبوع، جوائز كوينز قابلة للتعديل، أول لقطة baseline) |
| `/wishlist add/remove/list` | قائمة أمنيات فورت نايت 🛍️ (حتى 25 عنصر، بحث تلقائي بالاسم الإنجليزي) وخاص تلقائي لما العنصر ينزل المتجر (مرة لكل ظهور) |
| `/killrace create/submit/confirm/cancel/list` | سباق كيلز بين فريقين 🔫: أزرار انضمام، كل فريق يسجّل كيلزه مع سكرين شوت، الإدارة تؤكد والبوت يعلن الفائز ويصرف الكوينز (تعادل = نصف الجائزة) |
| `/map add/search/list/remove` | مكتبة أكواد خرائط كرييتف 🗺️ (الكود 12 رقم، الاسم، النوع aim/boxfight/1v1/zonewars/edit/deathrun/parkour/fun/other) |
| `/season show/set/clear` | عدّاد نهاية السيزون ⏳: إيبك ما تنشر API للتاريخ فالإدارة تحدده بـ `/season set`، وتذكير قبل 7 أيام + نسخة اللعبة الحالية |
| `/freegames now/setup/sources/stores/check/status` | الألعاب المجانية 🎮: فحص كل 30 دقيقة لـ Epic Games Store (API رسمي) و GamerPower (Steam / GOG / Ubisoft / كونسول)، ونشر Embed عربي بصورة وتاريخ الانتهاء وزر رابط مع منع التكرار ومنشن رتبة اختياري (PS Plus غير مدعوم: ما فيه مصدر موثوق) |
| `/games list/info` | الألعاب المدعومة وتفاصيل كل لعبة: الناشر، المنصات، الأوضاع، الرانكات، وميزاتها في البوت |
| `/lfg create/list/close` | البحث عن لاعبين مع أزرار انضمام وانتهاء تلقائي (4) |
| `/squad find/available/unavailable` | إيجاد سكواد/خصم حسب اللعبة والوقت والرتبة (25) |
| `/clan create/invite/kick/leave/promote/demote/transfer/edit/info/list/disband` | نظام الكلانات (15) |
| `/clanwar challenge/result/history` | حروب الكلانات (35) |
| `/tournament create/start/seed/result/bracket/players/kick/cancel/list` | بطولات إقصاء فردي: `start seeding:` قرعة عشوائية أو حسب التصنيف (`/tournament seed`) أو حسب المستوى، BYE تلقائي للأعداد الفردية (للأعلى تصنيفاً)، تسجيل النتائج من الطاقم مع تأهل تلقائي، شجرة مصورة PNG، وإعلان البطل (17) |
| `/match record/history/h2h` | تسجيل المباريات مع تأكيد الخصم، السجل، المواجهات المباشرة (36) |
| `/stats fortnite/player/server` | إحصائيات فورت نايت، اللاعب، والسيرفر (24، 45) |
| `/link set/rank/view/remove` | ربط حسابك في أي لعبة مدعومة (Epic، EA ID، Rockstar، Free Fire UID…) والرتبة داخل اللعبة (38، 16) |
| `/news latest/version/check` | آخر الأخبار ونسخة التحديث (22، 23) — وتنشر تلقائياً في قناة الأخبار |
| `/rank` · `/leaderboard` | المستوى و XP، ولوحة الصدارة (16، 18) |
| `/challenges view/claim/submit/add/remove` | تحديات يومية وأسبوعية (20) |
| `/potw nominate/nominees/start/end/history` | تصويت أفضل لاعب في الأسبوع (21) |

### 🪙 الاقتصاد
| الأمر | الوصف |
|---|---|
| `/balance` · `/pay` · `/inventory` | الرصيد والتحويل والمشتريات (19) |
| `/daily` | مكافأة يومية مع سلسلة أيام، ومكافأة أسبوعية (27، 19) |
| `/shop list/buy/add/remove` | متجر رتب وألوان ومضاعف XP و VIP (28) |
| `/vip status/tiers/buy/grant/revoke` | رتب VIP (فضي/ذهبي/ماسي) بالشراء أو المستوى أو المنح (37) |

### 🤝 المجتمع
| الأمر | الوصف |
|---|---|
| `/streams setup/add/remove/list/test` | تنبيهات البث: قناة إعلانات + رتبة منشن، ومتابعة صناع محتوى YouTube (رابط/‏@handle/‏UC…) و Twitch. تنبيه عند بث مباشر أو فيديو/‏Short جديد بدون تكرار |
| `/report user/pending` | الإبلاغ عن لاعب مع مراجعة الطاقم بالأزرار (26) |
| `/afk` | حالة AFK مع إشعار عند المنشن (29) |
| `/giveaway start/end/reroll/list` | سحوبات بشروط (رتبة/مستوى) (31) |
| `/poll create/end` | اقتراعات حتى 10 خيارات، مجهولة/متعددة، بمدة (33) |
| `/event create/open/close/list` | فعاليات مع تذكير وإشعارات الفتح والإغلاق (39) |
| `/tempvoice rename/limit/lock/unlock/permit/kick/claim` | رومات صوتية مؤقتة يتحكم بها صاحبها (34) |

### 🎉 ترفيه
| الأمر | الوصف |
|---|---|
| `/fun joke/challenge/drop/skin/formation/team/mission/trick/teams/coinflip/rate` | نكت وتحديات لكل لعبة، مكان نزول (Fortnite / Free Fire)، سكن Fortnite، تشكيلة وفريق (eFootball / FC)، مهمة GTA Online، تريك skate.، تقسيم فرق… (30) |

### ميزات تعمل تلقائياً (بدون أوامر)
سجلات شاملة (12) للرسائل والأعضاء والرتب والقنوات والحظر والصوت · ترحيب ووداع بصورة ورتبة تلقائية (2) · XP على الرسائل والوقت في الصوت (16) · نشر أخبار وتحديثات Fortnite و eFootball (22، 23) · انتهاء الحظر/الميوت المؤقت (محفوظ في القاعدة ويستمر بعد إعادة التشغيل) · إنهاء السحوبات والاقتراعات وتصويت الأسبوع تلقائياً · انتهاء صلاحية VIP والمشتريات المؤقتة.

## 6) بنية المشروع

```
src/
  index.js              نقطة البداية (Client + معالجة الأخطاء العامة + الإغلاق الآمن)
  render.js             ☁️ دخول Render: البوت + اللوحة في عملية واحدة (PORT، /health، keep-alive)
  config/
    index.js            إعدادات عامة (XP، الاقتصاد، VIP، الثيمات)
    games.js            ⭐ سجل الألعاب — أضف لعبة جديدة هنا
    defaults.js         الإعدادات الافتراضية لكل سيرفر
  db/
    index.js            الاتصال بقاعدة البيانات + الترحيلات
    driver.js           اختيار المحرك: SQLite محلي (افتراضي) أو libsql/Turso (DB_DRIVER)
    migrations/         ترحيلات قاعدة البيانات المرقّمة
    repositories/       ⭐ طبقة الوصول للبيانات (كل الـ SQL هنا فقط)
  commands/<category>/  أمر واحد لكل ملف
  events/               حدث واحد لكل ملف
  systems/              منطق الأنظمة (تذاكر، بطولات، مستويات، أخبار…)
  handlers/             تحميل الأوامر والأحداث وتوجيه التفاعلات
  dashboard/            ⭐ موقع لوحة التحكم (Express + واجهة RTL في public/)
  config/modules.js     سجل الأنظمة القابلة للتفعيل/التعطيل
  utils/                i18n، الصلاحيات، الكولداون، الأخطاء، الوقت…
  locales/ar.json       كل النصوص العربية
  locales/en.json       الإنجليزية (هيكل — أكمل الترجمة)
scripts/                deploy-commands، invite-url، validate، extract-keys، migrate-to-remote، test-libsql
docs/RENDER_AR.md       دليل الاستضافة المجانية على Render + Turso
render.yaml             Blueprint جاهز لـ Render
tests/                  اختبارات (node --test)
```

### الحماية من الأخطاء
- معالج أخطاء شامل لكل أمر وزر وقائمة: المستخدم يرى رسالة ودية، والتفاصيل تُسجّل.
- التقاط `unhandledRejection` و `uncaughtException` ومنع توقف البوت.
- فحص صلاحيات المستخدم (عضو/مشرف/أدمن/مالك قابلة للتخصيص) وصلاحيات البوت قبل التنفيذ مع رسالة توضح الصلاحية الناقصة.
- كولداون لكل أمر قابل للتعديل لكل سيرفر.
- احترام تسلسل الرتب في كل أوامر الرقابة.

## 7) إضافة لعبة جديدة

افتح `src/config/games.js` وأضف كائناً جديداً بنفس شكل `fortnite` أو `fc` أو `freefire`:
```js
valorant: {
  id: 'valorant',
  name: { ar: 'فالورانت', en: 'Valorant' },
  emoji: '🔫',
  color: 0xff4655,
  roleName: 'Valorant',
  modes: ['Competitive', 'Unrated', 'Deathmatch'],
  ranks: ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal', 'Radiant'],
  maxSquad: 5,
  accountLabel: { ar: 'Riot ID', en: 'Riot ID' },
  news: { type: 'rss', rss: 'https://news.google.com/rss/search?q=Valorant&hl=ar&gl=SA&ceid=SA:ar' },
  stats: { provider: 'internal' },
},
```
ثم `npm run deploy` — ستظهر اللعبة تلقائياً في اختيارات LFG والسكواد والبطولات والمباريات ورتب الألعاب والأخبار.

## 8) قاعدة البيانات: SQLite محلي أو Turso سحابي
- الافتراضي `DB_DRIVER=sqlite` (ملف `data/bot.sqlite`).
- `DB_DRIVER=libsql` + `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` ← قاعدة **Turso** (SQLite سحابي، مجاني بدون بطاقة) بنظام Embedded Replica: القراءة من نسخة محلية والكتابة إلى Turso مباشرة. نفس الكود والـ SQL بدون أي تعديل — مطلوب على الاستضافات ذات القرص المؤقت مثل Render.
- نقل البيانات الحالية إلى Turso: `npm run migrate:remote` (انظر [`docs/RENDER_AR.md`](docs/RENDER_AR.md)).

### التحويل إلى MongoDB
كل الوصول للبيانات يمر عبر `src/db/repositories/*`. لاستخدام MongoDB أنشئ نسخة من هذه الملفات بنفس أسماء الدوال تستخدم `mongodb`/`mongoose`، وبدّل التصدير في `src/db/repositories/index.js`. لا حاجة لتعديل الأوامر أو الأنظمة.
> ملاحظة: الدوال الحالية متزامنة (better-sqlite3)، لذا عند التحويل اجعلها `async` وأضف `await` في أماكن الاستدعاء.

## 9) اللغة الإنجليزية
- كل النصوص في `src/locales/ar.json`. ترجم المفاتيح نفسها في `en.json` (أي مفتاح ناقص يرجع للعربية تلقائياً).
- غيّر لغة السيرفر بـ `/config language en`.
- `node scripts/extract-keys.js` يعرض كل المفاتيح المستخدمة في الكود.

## 10) الفحص والاختبارات
```bash
npm run validate   # يحمّل كل الملفات، يبني JSON الأوامر ويتحقق من حدود ديسكورد ومفاتيح الترجمة
npm test           # الاختبارات (تشغيل كل أمر فرعي، الصلاحيات، الأزرار، الأحداث، المجدول، ولوحة التحكم: الدخول والصلاحيات والحفظ)
npm run test:libsql  # نفس الاختبارات على libsql؛ ومع SQLD_BIN=<sqld> أيضاً كـ Embedded Replica مقابل خادم libSQL محلي
```

## 11) 🖥️ لوحة التحكم (موقع ويب مثل MEE6 / Carl-bot)

لوحة عربية (RTL) بتصميم ألعاب داكن، تعمل على الجوال (iPhone) والكمبيوتر، ويمكن إضافتها للشاشة الرئيسية كتطبيق.

### الصفحات
| الصفحة | ماذا تفعل |
|---|---|
| 📊 نظرة عامة | الأعضاء، المتصلون، اللاعبون النشطون، الرسائل والدقائق الصوتية، أكثر الألعاب نشاطاً، لوحة الصدارة، الأكثر نشاطاً، أكثر الأوامر استخداماً، حالة الأنظمة |
| ⚙️ الإعدادات العامة | اللغة، الثيم (فاتح/داكن)، رتب الأدمن والمشرفين، تفعيل/تعطيل كل أمر، صلاحية وكولداون كل أمر |
| 🧩 تفعيل الأنظمة | 22 نظاماً: الترحيب، المغادرة، الفلتر، السجلات، المستويات، الاقتصاد، الأخبار، التذاكر، الرومات المؤقتة، LFG، الكلانات، البطولات، المباريات، التحديات، لاعب الأسبوع، السحوبات، الاقتراعات، الفعاليات، البلاغات، AFK، التثبيت، الترفيه |
| 👋 الترحيب والمغادرة | القنوات، الصورة، الرتب التلقائية، رسالة خاصة، **محرر النصوص مع معاينة حية** بشكل ديسكورد |
| 🗂️ القنوات والرتب | ربط كل قنوات وتصنيفات ورتب البوت بقوائم منسدلة من سيرفرك |
| 🎮 رتب الألعاب | ربط كل لعبة مدعومة (وأي لعبة تضيفها) برتبة |
| 🔊 الرومات المؤقتة | روم الإنشاء، التصنيف، قالب الاسم، الحد |
| 🛡️ الرقابة والفلتر | إعدادات السبام والروابط والمنشن والتايم أوت التلقائي، الكلمات الممنوعة، النطاقات المسموحة، الرتب المستثناة، آخر التحذيرات (مع حذف)، الأكثر تحذيراً، البلاغات المعلقة، آخر الإجراءات |
| 🎫 التذاكر | الإحصائيات، التصنيف، قناة النسخ، رتب الدعم، الأقسام، الحد الأقصى |
| 📜 السجلات | قناة السجلات وما يُسجّل، **سجل تغييرات اللوحة** (من غيّر ماذا ومتى)، آخر إجراءات الرقابة |
| 💾 النسخ الاحتياطي | إنشاء، تحميل، استعادة (كاملة أو الإعدادات فقط)، استعادة من ملف |
| ⭐ المستويات | الإعلانات، القنوات بدون XP، **معدلات XP** (رسالة/صوت/كولداون)، رتب المستويات (إضافة/حذف) |
| 🪙 الاقتصاد والمتجر | عملات الرسائل، اليومية/الأسبوعية/السلسلة، **إدارة المتجر كاملة** (إضافة/تعديل/حذف: رتبة، لون، مضاعف XP، VIP، مخصص) |
| 💎 رتب VIP | رتبة VIP، وتعديل السعر والمدة ومستوى الاكتساب والمضاعف والمكافأة لكل مستوى |
| 📰 الأخبار | التفعيل، قناة الأخبار والتحديثات، منشن رتبة، اختيار الألعاب |
| 🏆 البطولات والفعاليات | عرض مباشر للبطولات والسحوبات والاقتراعات والفعاليات والكلانات |
| ✍️ تخصيص الرسائل | البحث وتعديل **كل ردود البوت** (أكثر من 600 نص) مع المعاينة والاستعادة للافتراضي |

كل التغييرات تُطبّق على البوت **فوراً** بدون إعادة تشغيل (البوت واللوحة يتشاركان نفس قاعدة البيانات، والبوت يكتشف التعديلات تلقائياً).

### الإعداد
1. **Developer Portal → OAuth2:** انسخ **Client Secret** وضعه في `DISCORD_CLIENT_SECRET`.
2. حدد رابط اللوحة العام في `DASHBOARD_URL` (مثل `https://panel.example.com`) أو اتركه `auto` مع نفق cloudflared.
3. في **OAuth2 → Redirects** أضف بالضبط: `<DASHBOARD_URL>/auth/callback`
   (مثال: `https://panel.example.com/auth/callback`). عند التشغيل تطبع اللوحة الرابط المطلوب في السجل.
4. شغّل: `pm2 start ecosystem.config.js` (أو `npm run dashboard` للتجربة).
5. افتح الرابط ← **تسجيل الدخول عبر ديسكورد** ← اختر السيرفر.

> بدون `DISCORD_CLIENT_SECRET` تعمل اللوحة وتعرض صفحة «تسجيل الدخول غير مُعدّ بعد». بعد إضافته: `pm2 restart discord-dashboard --update-env`.

### تطبيقات PM2
| التطبيق | الوظيفة |
|---|---|
| `discord-gaming-bot` | البوت (Gateway) |
| `discord-dashboard` | موقع اللوحة على `127.0.0.1:3000` |
| `dashboard-tunnel` | نفق Cloudflare السريع (اختياري، يعمل تلقائياً إن وُجد `cloudflared`) |

```bash
pm2 start ecosystem.config.js     # الثلاثة معاً
pm2 restart discord-dashboard --update-env   # بعد تعديل متغيرات اللوحة (البوت لا يتوقف)
pm2 logs discord-dashboard
```

### نشر اللوحة للعامة (https)
- **نفق Cloudflare السريع (مجاني، بدون حساب):** يعمل تلقائياً عبر `dashboard-tunnel`، واللوحة تكتشف الرابط بنفسها (`DASHBOARD_URL=auto`).
  ⚠️ رابط `*.trycloudflare.com` **يتغير عند كل إعادة تشغيل للنفق**، وعندها يجب تحديث رابط Redirect في البوابة. يحتاج السماح بالاتصال الصادر على المنفذ 7844.
- **رابط ثابت (موصى به):** نفق Cloudflare مسمّى (حساب مجاني + دومين) أو دومين مع Caddy على VPS:
  ```
  panel.example.com {
      reverse_proxy 127.0.0.1:3000
  }
  ```
  ثم `DASHBOARD_URL=https://panel.example.com` و `DASHBOARD_TUNNEL=false`.
- **Docker:** خدمة `dashboard` موجودة في `docker-compose.yml` (على `127.0.0.1:3000`)، ضع أمامها Caddy أو نفقاً.

### الأمان
- تسجيل الدخول عبر Discord OAuth2 (صلاحيات `identify guilds` فقط) مع `state` ضد هجمات CSRF في الدخول.
- جلسات على الخادم (SQLite) — الكوكي يحمل معرّفاً عشوائياً فقط: `HttpOnly` و `SameSite=Lax` و `Secure` على https، وتدوير المعرّف عند الدخول.
- رمز CSRF مطلوب في كل طلب تعديل + فحص مصدر الطلب (Origin).
- **فحص الصلاحية على الخادم في كل طلب:** يجب أن تملك «إدارة السيرفر» أو Administrator (أو تكون المالك) وأن يكون البوت داخل السيرفر؛ وتُحدَّث صلاحياتك من ديسكورد كل 5 دقائق.
- قائمة بيضاء لكل إعداد قابل للتعديل مع التحقق من النوع والمدى، والتأكد أن القنوات والرتب موجودة فعلاً في السيرفر (وليست رتب بوتات أو @everyone).
- رؤوس حماية (CSP، منع التضمين في iframe…)، وحد للطلبات، وسجل بكل تغيير.

## 🆕 ميزات إضافية

### 🔴 تنبيهات البث (`/streams`)
1. `/streams setup channel:#قناة ping_role:@رتبة` — قناة الإعلانات ورتبة المنشن.
2. `/streams add platform:YouTube channel:https://youtube.com/@name` (أو رابط `/channel/UC…` أو المعرّف `UC…`).
3. `/streams add platform:Twitch channel:اسم_القناة` — يعمل فقط إذا أضفت `TWITCH_CLIENT_ID` و `TWITCH_CLIENT_SECRET` (تطبيق مجاني من https://dev.twitch.tv/console). بدونها يرد البوت بأن Twitch غير مفعّل ويستمر YouTube بالعمل.
- الفحص كل `STREAM_POLL_MINUTES` دقيقة (افتراضي 5). YouTube عبر RSS المجاني للقناة؛ أول فحص لقناة جديدة يحفظ الفيديوهات الحالية بصمت (لا إغراق)، وكل فيديو/بث يُنشر مرة واحدة فقط (محفوظ في قاعدة البيانات).
- **TikTok غير مدعوم**: لا يوجد API رسمي عام لحالة البث أو الفيديوهات، والسحب (Scraping) غير مستقر ومخالف لشروطه.

### 🖼️ بطاقة الترحيب
- مفعّلة افتراضياً: `/config welcome card:true|false` أو من لوحة التحكم (صفحة الترحيب).
- تُرسم بـ `@napi-rs/canvas` (بدون مكتبات نظام) وخط Cairo المضمّن (`assets/fonts`، رخصة OFL) لدعم العربية. إذا فشل الرسم يُرسل الترحيب العادي تلقائياً.

### 🎁 رتب مكافآت المستويات
- `/levels role-add level:10 role:@Pro` · `/levels role-remove level:10` · `/levels roles`.
- `/levels reward-mode remove_previous:true` = الإبقاء على أعلى مكافأة فقط، `false` = تراكم الرتب.
- البوت يرفض الرتب الأعلى من رتبته أو رتب التكامل، ويعرض ⚠️ بجانب أي رتبة لا يستطيع إدارتها؛ ولا يتوقف عند نقص الصلاحيات.

### 🏆 شجرة البطولات
- `/tournament seed` لتصنيف اللاعبين، ثم `/tournament start seeding:` (عشوائي / حسب التصنيف / حسب المستوى).
- ترتيب قياسي (1 ضد الأخير…) بحيث لا يلتقي المصنف 1 و 2 إلا في النهائي، والـ BYE يذهب للأعلى تصنيفاً.
- `/tournament result` (للطاقم) يسجّل النتيجة ويؤهل الفائز وينشر الشجرة المحدثة كصورة؛ عند النهائي يُعلن البطل مع الشجرة النهائية.

### ⚽👑 تصنيف eFootball (`/efootball`)
**للأعضاء**
1. `/efootball link name:<اسمك في اللعبة> id:<User ID>` — مرة واحدة. كل معرّف eFootball يُربط بحساب ديسكورد واحد فقط (يمنع استخدام صورة لاعب آخر)، ولا تقدر تغيّره بنفسك.
2. `/efootball submit division:<1-10> points:<نقاط> screenshot:<صورة>` — يلزم الربط أولاً، وطلب واحد معلّق لكل لاعب. تصلك رسالة خاصة بالقرار.
3. `/efootball top` أفضل 10 • `/efootball rank [user]` ترتيبك.
- الترتيب: ديفيجن 1 هو الأفضل (الأقل أفضل)، ثم النقاط الأعلى، ثم الأقدم توثيقاً. التوثيق الجديد يستبدل تصنيفك القديم.

**للطاقم** (صلاحية Manage Server أو رتبة الطاقم المحددة)
- `/efootball setup channel:<لوحة المتصدرين> review:<قناة المراجعة> [role:<رتبة الملك>] [staff_role:<رتبة طاقم>]` — ينشر رسالة اللوحة الدائمة ويُنشئ رتبة `👑 eFootball King` (بدون صلاحيات) إن لم تُحدَّد.
- في قناة المراجعة: يظهر الاسم والـID المربوطان بجانب الصورة مع تنبيه «اقبل فقط إذا تطابقا مع الصورة»، وثلاثة أزرار: ✅ قبول، 🎥 طلب إثبات (يرسل للاعب طلب فيديو قصير لملفه ويبقى الطلب معلقاً)، ❌ رفض (بسبب اختياري).
- `/efootball remove user` حذف من التصنيف • `/efootball unlink user` فك الربط • `/efootball relink user name id` ربط/تغيير حساب لاعب.
- بعد كل قبول/حذف تُعدَّل لوحة المتصدرين تلقائياً وتنتقل رتبة الملك للأول.

## ملاحظات وحدود
- **إحصائيات Fortnite** تحتاج `FORTNITE_API_KEY` (مجاني). الأخبار ونسخة التحديث والسكنات تعمل بدون مفتاح عبر fortnite-api.com.
- **eFootball و EA FC و GTA و skate. و Free Fire** ليس لها API عام مجاني: الأخبار عبر Google News RSS، والإحصائيات داخلية من المباريات المسجلة في السيرفر.
- ربط الحسابات لا يُتحقق منه إلا لفورت نايت عند وجود المفتاح.
- كشف غير النشطين يعتمد على النشاط منذ إضافة البوت.
- عدد المتصلين في `/stats server` يتطلب Presence Intent.
