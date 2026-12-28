'use strict';
/**
 * «Anpassen» — Discord's native onboarding / Channels & Roles customization
 * questions, kept professional by the bot (Mustafa, 2026-12-28):
 *  - «من وين أنت؟»: ONE question, 12 options max (Mustafa, 2026-12-28:
 *    «كل فوق ال 12 خليه 12 بس») — Arab regions + continents, so every
 *    member still has an answer without split (1/3) questions cluttering
 *    the page the way professional servers never show it
 *  - gender: ذكر / أنثى / أفضل عدم القول
 *  - age brackets: 18- ، 18+ ، 22+ ، 26+ ، 30+
 *  - language: ONE multi-select question, 12 options, Arabic first
 * Professional presentation (what Mustafa saw in other servers): short
 * emoji titles, a description under EVERY option, dropdowns for the long
 * lists, cards for gender/age, a deliberate question order, only the
 * routing questions (country/language) before joining while gender/age
 * live post-join in Channels & Roles, and curated default channels
 * (rules/welcome/news/main chat first) instead of arbitrary ones.
 * Each answer grants a matching role (created once, reused by exact name).
 * Auto-sync on startup ONLY touches guilds where onboarding is already
 * enabled (so Anpassen already exists there); enabling it from scratch is an
 * explicit admin action (/setup anpassen). Other prompts (games…) are kept.
 */
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const logger = require('../utils/logger');

const ARAB_COUNTRIES = [
  ['🇩🇿', 'الجزائر'], ['🇧🇭', 'البحرين'], ['🇰🇲', 'جزر القمر'], ['🇩🇯', 'جيبوتي'],
  ['🇪🇬', 'مصر'], ['🇮🇶', 'العراق'], ['🇯🇴', 'الأردن'], ['🇰🇼', 'الكويت'],
  ['🇱🇧', 'لبنان'], ['🇱🇾', 'ليبيا'], ['🇲🇷', 'موريتانيا'], ['🇲🇦', 'المغرب'],
  ['🇴🇲', 'عُمان'], ['🇵🇸', 'فلسطين'], ['🇶🇦', 'قطر'], ['🇸🇦', 'السعودية'],
  ['🇸🇴', 'الصومال'], ['🇸🇩', 'السودان'], ['🇸🇾', 'سوريا'], ['🇹🇳', 'تونس'],
  ['🇦🇪', 'الإمارات'], ['🇾🇪', 'اليمن'],
];
const CONTINENTS = [
  ['🇪🇺', 'أوروبا', 'ألمانيا وباقي أوروبا'],
  ['🌏', 'آسيا', 'دول آسيا غير العربية'],
  ['🌍', 'أفريقيا', 'دول أفريقيا غير العربية'],
  ['🌎', 'أمريكا الشمالية', 'أمريكا وكندا والمكسيك'],
  ['🌎', 'أمريكا الجنوبية', 'البرازيل والأرجنتين وباقي الجنوب'],
  ['🌏', 'أوقيانوسيا', 'أستراليا ونيوزيلندا'],
  ['🌐', 'مكان آخر', 'أي مكان ثاني في العالم'],
];
// 12-option country question: Arab regions (covering all 22 Arab
// countries, named in each description) + the rest of the world.
const REGIONS = [
  ['🇸🇩', 'السودان ومصر', 'السودان، مصر'],
  ['🇸🇦', 'الخليج', 'السعودية، الإمارات، قطر، الكويت، عُمان، البحرين'],
  ['🇵🇸', 'بلاد الشام', 'فلسطين، الأردن، سوريا، لبنان'],
  ['🇮🇶', 'العراق واليمن', 'العراق، اليمن'],
  ['🇲🇦', 'المغرب العربي', 'المغرب، الجزائر، تونس، ليبيا، موريتانيا'],
  ['🌍', 'باقي أفريقيا', 'الصومال، جيبوتي، جزر القمر وباقي أفريقيا'],
  ['🇪🇺', 'أوروبا', 'ألمانيا وباقي أوروبا'],
  ['🌏', 'آسيا', 'دول آسيا غير العربية'],
  ['🌎', 'أمريكا الشمالية', 'أمريكا وكندا والمكسيك'],
  ['🌎', 'أمريكا الجنوبية', 'البرازيل والأرجنتين وباقي الجنوب'],
  ['🌏', 'أوقيانوسيا', 'أستراليا ونيوزيلندا'],
  ['🌐', 'مكان آخر', 'أي مكان ثاني في العالم'],
];
// 12-option language question: Arabic first, then the languages members
// here actually meet (German/Turkish included), ending in «لغة أخرى».
const TOP_LANGUAGES = [
  ['🇸🇦', 'العربية', 'Arabic'], ['🇬🇧', 'الإنجليزية', 'English'], ['🇩🇪', 'الألمانية', 'Deutsch'],
  ['🇹🇷', 'التركية', 'Türkçe'], ['🇫🇷', 'الفرنسية', 'Français'], ['🇪🇸', 'الإسبانية', 'Español'],
  ['🇷🇺', 'الروسية', 'Русский'], ['🇮🇳', 'الهندية والأردية', 'हिन्दी / اردو'],
  ['🇨🇳', 'الصينية', '中文'], ['🇵🇹', 'البرتغالية', 'Português'], ['🇮🇹', 'الإيطالية', 'Italiano'],
  ['🌐', 'لغة أخرى', 'Other language'],
];
const GENDERS = [['♂️', 'ذكر', 'Boy / Male'], ['♀️', 'أنثى', 'Girl / Female'], ['🤐', 'أفضل عدم القول', 'Prefer not to say']];
const AGE_BRACKETS = [
  ['🧒', 'أقل من 18', '13–17 سنة'],
  ['🔞', '18+', '18–21 سنة'],
  ['🎓', '22+', '22–25 سنة'],
  ['💼', '26+', '26–29 سنة'],
  ['👑', '30+', '30 سنة أو أكثر'],
];
// 20 most spoken languages (total speakers), Arabic included.
const LANGUAGES = [
  ['🇸🇦', 'العربية', 'Arabic'], ['🇬🇧', 'الإنجليزية', 'English'], ['🇨🇳', 'الصينية', '中文'],
  ['🇮🇳', 'الهندية', 'हिन्दी'], ['🇪🇸', 'الإسبانية', 'Español'], ['🇫🇷', 'الفرنسية', 'Français'],
  ['🇧🇩', 'البنغالية', 'বাংলা'], ['🇵🇹', 'البرتغالية', 'Português'], ['🇷🇺', 'الروسية', 'Русский'],
  ['🇵🇰', 'الأردية', 'اردو'], ['🇮🇩', 'الإندونيسية', 'Bahasa Indonesia'], ['🇩🇪', 'الألمانية', 'Deutsch'],
  ['🇯🇵', 'اليابانية', '日本語'], ['🇰🇪', 'السواحيلية', 'Kiswahili'], ['🇮🇳', 'الماراثية', 'मराठी'],
  ['🇮🇳', 'التيلوغوية', 'తెలుగు'], ['🇹🇷', 'التركية', 'Türkçe'], ['🇮🇳', 'التاميلية', 'தமிழ்'],
  ['🇻🇳', 'الفيتنامية', 'Tiếng Việt'], ['🇰🇷', 'الكورية', '한국어'],
];

const TITLES = {
  country: '🌍 من وين أنت؟ اختر بلدك',
  gender: '⚧️ الجنس',
  age: '🎂 كم عمرك؟',
  language: '🗣️ ما لغتك؟ اختر كل لغاتك',
};
// Old/manual prompts about the same topics get replaced, never duplicated.
// Title match is deliberately wide (manual prompts are worded freely), and a
// prompt whose ANSWERS are mostly countries/regions/languages/genders/ages is
// also replaced even when its title says none of those words (e.g. «منطقتك؟»).
// Game prompts survive: their answers are game names, never in this vocab.
const REPLACE = /من وين|من أين|وينك|بلد|دولة|دولتك|جنسيت|منطقتك|الجنس|ذكر|أنثى|عمرك|العمر|سنك|لغت|لغة|تتكلم|country|gender|age|language|where are you from|woher|geschlecht|alter|sprache|herkunft/i;
const ANSWER_VOCAB = new Set([
  ...ARAB_COUNTRIES.map(([, n]) => n), ...CONTINENTS.map(([, n]) => n),
  ...GENDERS.map(([, n]) => n), ...AGE_BRACKETS.map(([, n]) => n),
  ...LANGUAGES.flatMap(([, n, native]) => [n, native]),
  ...REGIONS.map(([, n]) => n), ...TOP_LANGUAGES.map(([, n]) => n),
  // common manual region/language answers that are not in the new lists
  'الخليج', 'الخليج العربي', 'الشام', 'بلاد الشام', 'المغرب العربي', 'مصر والسودان',
  'شمال أفريقيا', 'الشرق الأوسط', 'أوروبا وأمريكا', 'أمريكا', 'آسيا', 'أفريقيا',
  'العربية', 'الإنجليزية', 'عربي', 'إنجليزي', 'انجليزي', 'فرنسي', 'ألماني', 'تركي',
  'English', 'Arabic', 'Deutsch', 'الألمانية', 'التركية', 'الفرنسية',
].map((x) => norm(x)));
// Mustafa (2026-12-28): «احذف القديم» — old country/language (and gender/age)
// prompts are DELETED and replaced by the new four; no old copy is kept.
// Arabic spelling variants (إ/ا، ة/ه، ى/ي، diacritics, tatweel) must not let
// an old prompt slip through, so matching runs on normalized text.
function norm(x) {
  return String(x || '').trim().toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
}
function isReplaceable(prompt) {
  if (REPLACE.test(prompt.title || '') || REPLACE.test(norm(prompt.title))) return true;
  const opts = [...(prompt.options?.values ? prompt.options.values() : prompt.options || [])];
  if (opts.length < 2) return false;
  const hits = opts.filter((o) => ANSWER_VOCAB.has(norm(o.title))).length;
  return hits >= 2 && hits >= Math.ceil(opts.length / 2);
}

// Discord caps an onboarding prompt at 12 options (the client counter is
// x/12; the API rejects the whole PUT above that — live failure 2026-12-28
// in UCHIHA CLAN). Mustafa's rule (2026-12-28): «كل فوق ال 12 خليه 12 بس»
// — a list longer than 12 becomes ONE question of 12 options, never split
// (1/3)/(2/3) questions. Country therefore asks by region (all 22 Arab
// countries named in the descriptions) and language keeps its top 12.
const MAX_OPTIONS = 12;
// Discord also caps the TOTAL number of onboarding prompts (live failure
// 2026-12-28: TOO_MANY_ONBOARDING_PROMPTS rejected the whole edit). Never
// send more than this many prompts, kept manual ones included.
const MAX_PROMPTS = 10;

/**
 * Pure question definitions (no Discord calls) honoring dashboard toggles.
 * Order is deliberate, like professional servers: where you are from and
 * what you speak route you (pre-join, dropdowns); age and gender are
 * profile details (post-join cards in Channels & Roles, never a gate).
 */
function buildQuestions(cfg = {}) {
  const q = [];
  if (cfg.country !== false) q.push({
    key: 'country', title: TITLES.country, singleSelect: true, type: 1, preJoin: true,
    options: REGIONS.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `${emoji} ${name}` })),
  });
  if (cfg.language !== false) q.push({
    key: 'language', title: TITLES.language, singleSelect: false, type: 1, preJoin: true,
    options: TOP_LANGUAGES.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `🗣️ ${name}` })),
  });
  if (cfg.age !== false) q.push({
    key: 'age', title: TITLES.age, singleSelect: true, type: 0, preJoin: false,
    options: AGE_BRACKETS.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `🎂 ${name}` })),
  });
  if (cfg.gender !== false) q.push({
    key: 'gender', title: TITLES.gender, singleSelect: true, type: 0, preJoin: false,
    options: GENDERS.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `${emoji} ${name}` })),
  });
  for (const x of q) x.options = x.options.slice(0, MAX_OPTIONS); // the 12 rule, enforced
  return q;
}

// Professional default channels: the rooms a newcomer needs on day one
// come first (rules, welcome, news, main chat…), matched by name in
// Arabic/English/German, decorated names included. Existing defaults are
// kept (removing one would hide a channel members already see); curated
// channels only fill the list up to Discord's 7-total / 5-sendable rule.
const DEFAULT_CHANNEL_PRIORITY = [
  /rules|قوانين|regeln/i, /welcome|ترحيب|willkommen/i,
  /announce|news|أخبار|اخبار|إعلان|اعلان|ankünd/i,
  /main|general|chat|شات|عام|haupt/i, /intro|تعارف|vorstell/i,
  /bot|commands|أوامر|اوامر/i, /ticket|support|help|دعم|مساعدة|hilfe/i,
  /media|صور|ميديا/i, /roles|رتب|rollen/i,
];
const defaultChannelRank = (c) => {
  const i = DEFAULT_CHANNEL_PRIORITY.findIndex((re) => re.test(c?.name || ''));
  return i === -1 ? DEFAULT_CHANNEL_PRIORITY.length : i;
};
// Kept (manual) prompts keep a deliberate order too: games first (the
// routing question), then device/playstyle/reason/notifications/time.
const KEPT_PROMPT_ORDER = [
  /لعبتك|ألعاب|العاب|games?|spiel/i, /جهاز|device|gerät|platform/i,
  /أسلوب|اسلوب|playstyle|stil/i, /انضممت|سبب|why|warum/i,
  /تنبيهات|notifications?|ping/i, /متى تلعب|وقت|when|zeit/i,
];
const keptPromptRank = (p) => {
  const i = KEPT_PROMPT_ORDER.findIndex((re) => re.test(p.title || ''));
  return i === -1 ? KEPT_PROMPT_ORDER.length : i;
};
// Mustafa (2026-12-28): «خلي كل سؤال يظهر بعد الآخر» — ALL prompts, kept
// and new, appear one after another in ONE logical sequence in the join
// flow and in Anpassen: games → country → language → device → playstyle →
// reason → notifications → play time → age → gender → anything else.
const NEW_PROMPT_RANK = { country: 1, language: 2, age: 8, gender: 9 };
const KEPT_PROMPT_RANK = [0, 3, 4, 5, 6, 7]; // by KEPT_PROMPT_ORDER index
const promptRank = (p) => (p._key
  ? NEW_PROMPT_RANK[p._key] ?? 10
  : KEPT_PROMPT_RANK[keptPromptRank(p)] ?? 10);

// Discord wants an id on every prompt AND option in the PUT body, even for
// brand-new ones (it assigns its own on save). discord.js generates the
// prompt id but passes option ids through untouched, so new options used to
// go out with no id at all. Hand out unique placeholder snowflakes.
let placeholderSeq = 0;
function placeholderId() {
  placeholderSeq = (placeholderSeq + 1) % 4096;
  return ((BigInt(Date.now() - 1420070400000) << 22n) | BigInt(placeholderSeq)).toString();
}

// Turn a Discord API failure into a precise, actionable Arabic reason
// instead of a bare «editFailed»: keep the API code and the nested
// form-body errors (which field, which constraint) that Discord returned.
function describeError(e) {
  const bits = [];
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node._errors)) {
      for (const err of node._errors) bits.push(`${path ? `${path}: ` : ''}${err.message || err.code || ''}`.trim());
    }
    for (const [k, v] of Object.entries(node)) if (k !== '_errors') walk(v, path ? `${path}.${k}` : k);
  };
  walk(e?.rawError?.errors, '');
  const detail = [...new Set(bits)].filter(Boolean).slice(0, 4).join('؛ ');
  const head = [e?.code ? `كود Discord ${e.code}` : null, e?.message].filter(Boolean).join(' — ');
  return detail ? `${head} (${detail})` : head || 'خطأ غير معروف من Discord';
}

// Presentation counts: a sync that only changed descriptions, emoji,
// dropdown-vs-card or pre/post-join placement must still land, so the
// already-synced check compares all of it, not just titles.
const signature = (prompts) => JSON.stringify(prompts.map((p) => [
  p.title, p.singleSelect, p.type, p.inOnboarding,
  [...(p.options.values ? p.options.values() : p.options)].map((o) => [
    o.title, o.description || null, o.emoji?.name || o.emoji || null,
  ]),
]));

/**
 * Sync the professional questions into the guild's Anpassen prompts.
 * force=false (startup): only guilds with onboarding already enabled.
 * Returns { ok, skipped?, createdRoles, questions } — never throws silently:
 * failures are logged and returned for the admin reply.
 */
const alertedAt = new Map(); // guildId:kind -> ts; staff told at most once a day
async function alertBlocked(guild, kind, text) {
  const key = `${guild.id}:${kind}`;
  if (Date.now() - (alertedAt.get(key) || 0) < 864e5) return;
  alertedAt.set(key, Date.now());
  try { await require('./aiadminServer').alertStaff(guild, '🎨 Anpassen: ' + text, 'anpassen'); } catch { /* logged by caller */ }
}

async function sync(guild, { force = false } = {}) {
  const s = settings.get(guild.id).onboarding || {};
  if (s.enabled === false) return { ok: false, skipped: 'disabledInDashboard' };
  if (!force && s.autoSync === false) return { ok: false, skipped: 'autoSyncOff' };
  const me = guild.members.me;
  // Discord's onboarding API (GET and PUT alike) requires Manage Server.
  // The invite permissions historically lacked it, so in UCHIHA CLAN every
  // startup sync died here — silently, in the log only, before any role was
  // created. Never silent again: staff get the exact remedy once a day, and
  // the hourly scheduler retry replaces the questions as soon as the
  // permission is granted (no restart needed).
  if (me && !me.permissions.has(PermissionFlagsBits.ManageGuild)) {
    logger.warn(`[anpassen] ${guild.id}: bot lacks ManageGuild (Manage Server), cannot read/edit onboarding prompts`);
    await alertBlocked(guild, 'noPermission',
      'أسئلة Anpassen لسه القديمة لأني ما عندي صلاحية «إدارة السيرفر» (Manage Server)، وهي لازمة لقراءة وتعديل أسئلة التخصيص. فعّلوها لرتبة البوت، وبعدها حتتحدث الأسئلة تلقائيًا خلال ساعة (أو فورًا بأمر /setup anpassen).');
    return { ok: false, skipped: 'noPermission' };
  }
  let current;
  try { current = await guild.fetchOnboarding(); }
  catch (e) {
    logger.warn(`[anpassen] ${guild.id}: fetchOnboarding failed: ${e.message}`);
    await alertBlocked(guild, 'fetchFailed', `ما قدرت أقرأ أسئلة Anpassen (${e.message}). تأكدوا من صلاحية «إدارة السيرفر» لرتبة البوت.`);
    return { ok: false, skipped: 'fetchFailed', error: e.message };
  }
  // Anpassen can be visible to members (prompts exist) while the onboarding
  // `enabled` flag is false — that still counts as "Anpassen is on here", so
  // replace the prompts and leave the flag exactly as the admins set it.
  // Only a guild with no prompts at all is left alone unless forced.
  const existing = [...current.prompts.values()];
  if (!current.enabled && !existing.length && !force) return { ok: false, skipped: 'onboardingOff' };

  const questions = buildQuestions(s);
  // Cap the total at Discord's prompt limit: the new questions always fit,
  // kept manual prompts fill the remaining slots by priority (games first);
  // the lowest-priority extras are dropped instead of failing the whole edit.
  const kept = existing.filter((p) => !isReplaceable(p))
    .sort((a, b) => keptPromptRank(a) - keptPromptRank(b))
    .slice(0, Math.max(0, MAX_PROMPTS - questions.length));
  const deletedOld = existing.filter((p) => isReplaceable(p) && !questions.some((q) => q.title === p.title));
  const wanted = [...kept.map((p) => p.title), ...questions.map((q) => q.title)];
  const existingTitles = [...current.prompts.values()].map((p) => p.title);
  const already = wanted.length === existingTitles.length
    && questions.every((q) => {
      const p = [...current.prompts.values()].find((x) => x.title === q.title);
      return p && signature([p]) === signature([{ ...q, inOnboarding: p.inOnboarding }]);
    });
  if (already && (current.enabled || !force)) return { ok: true, skipped: 'alreadySynced', questions: questions.length, createdRoles: 0 };

  await guild.roles.fetch().catch(() => {});
  let createdRoles = 0;
  const ensureRole = async (name) => {
    const found = guild.roles.cache.find((r) => r.name === name);
    if (found) return found.id;
    const role = await guild.roles.create({ name, mentionable: false, hoist: false, reason: 'NEXORA Anpassen: سؤال تعريفي' });
    createdRoles += 1;
    return role.id;
  };
  // Default-channel constraint, checked BEFORE creating ~57 roles: while
  // onboarding is enabled (or being enabled by /setup anpassen) Discord
  // requires at least 7 default channels, at least 5 of which @everyone can
  // send in. The old code only topped defaults up when enabling, took the
  // first 7 viewable text channels (read-only ones included), and never
  // checked the 5-sendable half — another way the whole PUT gets rejected.
  // Repair the list from the guild's own channels: existing defaults first,
  // then sendable channels, then other viewable ones.
  const enabling = !current.enabled && force;
  let defaultChannels = [...current.defaultChannels.keys()]
      .sort((a, b) => defaultChannelRank(guild.channels?.cache?.get(a)) - defaultChannelRank(guild.channels?.cache?.get(b)));
  if (current.enabled || enabling) {
    await guild.channels.fetch?.().catch(() => {});
    const everyone = guild.roles.everyone;
    const canSend = (c) => c && (c.type === 0 || c.type === 5)
      && c.permissionsFor?.(everyone)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);
    const canView = (c) => c && (c.type === 0 || c.type === 5)
      && c.permissionsFor?.(everyone)?.has(PermissionFlagsBits.ViewChannel);
    const all = [...guild.channels.cache.values()];
    const sendableCount = (ids) => ids.filter((id) => canSend(guild.channels.cache.get(id))).length;
    const byRank = (a, b) => defaultChannelRank(a) - defaultChannelRank(b);
    for (const c of [...all.filter(canSend).sort(byRank), ...all.filter(canView).sort(byRank)]) {
      if (defaultChannels.length >= 7 && sendableCount(defaultChannels) >= 5) break;
      if (!defaultChannels.includes(c.id)) defaultChannels.push(c.id);
    }
    if (defaultChannels.length < 7 || sendableCount(defaultChannels) < 5) {
      const error = `قنوات Anpassen الافتراضية ما تكفي شرط Discord: لازم 7 قنوات على الأقل، 5 منها يقدر @everyone يكتب فيها (الموجود الآن ${defaultChannels.length} قناة، ${sendableCount(defaultChannels)} قابلة للكتابة). افتحوا قنوات كتابة أكثر للأعضاء وبعدين جرّبوا /setup anpassen.`;
      logger.warn(`[anpassen] ${guild.id}: default-channel constraint unmet (${defaultChannels.length} defaults, ${sendableCount(defaultChannels)} sendable)`);
      await alertBlocked(guild, 'defaultChannels', error);
      return { ok: false, skipped: 'defaultChannels', error, createdRoles: 0 };
    }
  }

  // Kept prompts go back as-is, except options that grant neither a role nor
  // a channel (e.g. their role was deleted): Discord refuses the whole edit
  // over one such option, so drop just those options (and a prompt left
  // empty). Emoji is preserved instead of silently stripped.
  // Pre-join stays a short routing flow (games → country → language):
  // other kept questions move post-join into Channels & Roles, where they
  // remain answerable, instead of gating every new member.
  const prompts = [...kept].sort((a, b) => keptPromptRank(a) - keptPromptRank(b)).map((p) => ({
    id: p.id, title: p.title, singleSelect: p.singleSelect,
    required: keptPromptRank(p) === 0 ? p.required : false,
    inOnboarding: keptPromptRank(p) === 0 && p.inOnboarding, type: p.type,
    options: [...p.options.values()]
      .map((o) => ({
        id: o.id, title: o.title, description: o.description || null,
        emoji: o.emoji ? { id: o.emoji.id || null, name: o.emoji.name || null, animated: !!o.emoji.animated } : null,
        roles: [...o.roles.keys()], channels: [...o.channels.keys()],
      }))
      .filter((o) => o.roles.length || o.channels.length)
      .slice(0, MAX_OPTIONS),
  })).filter((p) => p.options.length);
  // Pre-join (in_onboarding) questions stay few and routing-only: country
  // and language may join the flow while the total is under 4; age and
  // gender always live post-join in Channels & Roles. Required only makes
  // sense inside the flow.
  let inFlow = prompts.filter((p) => p.inOnboarding).length;
  try {
    for (const q of questions) {
      const options = [];
      for (const o of q.options) {
        options.push({ id: placeholderId(), title: o.title, description: o.description || null, emoji: o.emoji, roles: [await ensureRole(o.roleName)] });
      }
      const inOnboarding = q.preJoin === true && inFlow < 4;
      if (inOnboarding) inFlow += 1;
      prompts.push({
        id: placeholderId(), _key: q.key, title: q.title, singleSelect: q.singleSelect,
        required: inOnboarding && s.required === true, inOnboarding, type: q.type, options,
      });
    }
  } catch (e) {
    const error = describeError(e);
    logger.warn(`[anpassen] ${guild.id}: role creation failed: ${error}`);
    await alertBlocked(guild, 'roleFailed', `ما قدرت أنشئ رتب أسئلة Anpassen (${error}). تأكدوا من صلاحية «إدارة الرتب» وحد الرتب في السيرفر.`);
    return { ok: false, skipped: 'roleFailed', error, createdRoles };
  }
  prompts.sort((a, b) => promptRank(a) - promptRank(b)); // one after another
  for (const p of prompts) delete p._key;
  const edit = { prompts, reason: 'NEXORA Anpassen: أسئلة تعريفية احترافية' };
  if (current.mode !== undefined) edit.mode = current.mode;
  if (enabling) edit.enabled = true;
  else if (!current.enabled) edit.enabled = false; // prompts exist but onboarding off: replace, don't flip
  if (current.enabled || enabling) edit.defaultChannels = defaultChannels;
  try {
    await guild.editOnboarding(edit);
  } catch (e) {
    const error = describeError(e);
    logger.warn(`[anpassen] ${guild.id}: editOnboarding failed: ${error}`);
    await alertBlocked(guild, 'editFailed', `ما قدرت أحدّث أسئلة Anpassen — رد Discord: ${error}. الأسئلة القديمة لسه موجودة.`);
    return { ok: false, skipped: 'editFailed', error, createdRoles };
  }
  // Prove it landed: re-read and confirm the four new questions are there and
  // no replaceable old prompt survived. A 200 that changed nothing is a failure.
  try {
    const after = [...(await guild.fetchOnboarding()).prompts.values()];
    const titles = after.map((p) => p.title);
    const missing = questions.filter((q) => !titles.includes(q.title)).map((q) => q.key);
    const survivors = after.filter((p) => isReplaceable(p) && !questions.some((q) => q.title === p.title)).map((p) => p.title);
    if (missing.length || survivors.length) {
      logger.warn(`[anpassen] ${guild.id}: verify failed missing=${missing} survivors=${survivors}`);
      await alertBlocked(guild, 'verifyFailed', 'حدّثت أسئلة Anpassen بس التحقق بعدها ما أكد الاستبدال. جرّبوا /setup anpassen.');
      return { ok: false, skipped: 'verifyFailed', missing, survivors, createdRoles };
    }
  } catch (e) { logger.warn(`[anpassen] ${guild.id}: post-edit verify fetch failed: ${e.message}`); }
  logger.info(`[anpassen] ${guild.id}: synced ${questions.length} questions (${createdRoles} roles created, ${deletedOld.length} old prompts deleted, ${kept.length} prompts kept)`);
  return { ok: true, questions: questions.length, createdRoles, kept: kept.length, deletedOld: deletedOld.length, deletedTitles: deletedOld.map((p) => p.title) };
}

module.exports = { ARAB_COUNTRIES, CONTINENTS, REGIONS, GENDERS, AGE_BRACKETS, LANGUAGES, TOP_LANGUAGES, TITLES, MAX_OPTIONS, MAX_PROMPTS, buildQuestions, isReplaceable, describeError, sync };
