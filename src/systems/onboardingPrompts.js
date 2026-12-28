'use strict';
/**
 * «Anpassen» — Discord's native onboarding / Channels & Roles customization
 * questions, kept professional by the bot (Mustafa, 2026-12-28):
 *  - «من وين أنت؟»: every Arab country (22) + the rest of the world by continent
 *  - gender: ذكر / أنثى / أفضل عدم القول
 *  - age brackets: 18- ، 18+ ، 22+ ، 26+ ، 30+
 *  - language: the 20 most spoken languages, Arabic included (multi-select)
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
const GENDERS = [['♂️', 'ذكر'], ['♀️', 'أنثى'], ['🤐', 'أفضل عدم القول']];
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

/** Pure question definitions (no Discord calls) honoring dashboard toggles. */
function buildQuestions(cfg = {}) {
  const q = [];
  if (cfg.country !== false) q.push({
    key: 'country', title: TITLES.country, singleSelect: true, type: 1, // dropdown: 29 options
    options: [
      ...ARAB_COUNTRIES.map(([emoji, name]) => ({ emoji, title: name, description: 'دولة عربية', roleName: `${emoji} ${name}` })),
      ...CONTINENTS.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `${emoji} ${name}` })),
    ],
  });
  if (cfg.gender !== false) q.push({
    key: 'gender', title: TITLES.gender, singleSelect: true, type: 0,
    options: GENDERS.map(([emoji, name]) => ({ emoji, title: name, roleName: `${emoji} ${name}` })),
  });
  if (cfg.age !== false) q.push({
    key: 'age', title: TITLES.age, singleSelect: true, type: 0,
    options: AGE_BRACKETS.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `🎂 ${name}` })),
  });
  if (cfg.language !== false) q.push({
    key: 'language', title: TITLES.language, singleSelect: false, type: 1, // dropdown, multi
    options: LANGUAGES.map(([emoji, name, description]) => ({ emoji, title: name, description, roleName: `🗣️ ${name}` })),
  });
  return q;
}

const signature = (prompts) => JSON.stringify(prompts.map((p) => [p.title, [...p.options.values ? p.options.values() : p.options].map((o) => o.title)]));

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
  const kept = existing.filter((p) => !isReplaceable(p));
  const deletedOld = existing.filter((p) => isReplaceable(p) && !questions.some((q) => q.title === p.title));
  const wanted = [...kept.map((p) => p.title), ...questions.map((q) => q.title)];
  const existingTitles = [...current.prompts.values()].map((p) => p.title);
  const already = wanted.length === existingTitles.length
    && questions.every((q) => {
      const p = [...current.prompts.values()].find((x) => x.title === q.title);
      return p && signature([p]) === signature([{ title: q.title, options: q.options }]);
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
  const prompts = kept.map((p) => ({
    id: p.id, title: p.title, singleSelect: p.singleSelect, required: p.required,
    inOnboarding: p.inOnboarding, type: p.type,
    options: [...p.options.values()].map((o) => ({
      id: o.id, title: o.title, description: o.description || null,
      roles: [...o.roles.keys()], channels: [...o.channels.keys()],
    })),
  }));
  try {
    for (const q of questions) {
      const options = [];
      for (const o of q.options) {
        options.push({ title: o.title, description: o.description || null, emoji: o.emoji, roles: [await ensureRole(o.roleName)] });
      }
      prompts.push({ title: q.title, singleSelect: q.singleSelect, required: s.required === true, inOnboarding: true, type: q.type, options });
    }
  } catch (e) {
    logger.warn(`[anpassen] ${guild.id}: role creation failed: ${e.message}`);
    await alertBlocked(guild, 'roleFailed', `ما قدرت أنشئ رتب أسئلة Anpassen (${e.message}). تأكدوا من صلاحية «إدارة الرتب» وحد الرتب في السيرفر.`);
    return { ok: false, skipped: 'roleFailed', error: e.message, createdRoles };
  }
  const edit = { prompts, reason: 'NEXORA Anpassen: أسئلة تعريفية احترافية' };
  if (current.mode !== undefined) edit.mode = current.mode;
  if (!current.enabled && force) { // explicit admin enable: Discord needs default channels
    edit.enabled = true;
    const defaults = [...current.defaultChannels.keys()];
    if (defaults.length < 7) {
      const text = [...guild.channels.cache.values()]
        .filter((c) => c.type === 0 && c.permissionsFor?.(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel))
        .slice(0, 7).map((c) => c.id);
      edit.defaultChannels = [...new Set([...defaults, ...text])];
    }
  } else if (!current.enabled) {
    edit.enabled = false; // prompts exist but onboarding off: replace, don't flip
  }
  try {
    await guild.editOnboarding(edit);
  } catch (e) {
    logger.warn(`[anpassen] ${guild.id}: editOnboarding failed: ${e.message}`);
    await alertBlocked(guild, 'editFailed', `ما قدرت أحدّث أسئلة Anpassen (${e.message}). الأسئلة القديمة لسه موجودة.`);
    return { ok: false, skipped: 'editFailed', error: e.message, createdRoles };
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

module.exports = { ARAB_COUNTRIES, CONTINENTS, GENDERS, AGE_BRACKETS, LANGUAGES, TITLES, buildQuestions, isReplaceable, sync };
