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
const REPLACE = /من وين|بلدك|دولتك|من أي بلد|الجنس|ذكر|أنثى|عمرك|العمر|لغتك|اللغة|country|gender|age|language|woher|geschlecht|alter|sprache/i;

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
async function sync(guild, { force = false } = {}) {
  const s = settings.get(guild.id).onboarding || {};
  if (s.enabled === false) return { ok: false, skipped: 'disabledInDashboard' };
  if (!force && s.autoSync === false) return { ok: false, skipped: 'autoSyncOff' };
  const me = guild.members.me;
  if (me && !me.permissions.has(PermissionFlagsBits.ManageGuild)) {
    logger.warn(`[anpassen] ${guild.id}: bot lacks ManageGuild, cannot edit onboarding prompts`);
    return { ok: false, skipped: 'noPermission' };
  }
  let current;
  try { current = await guild.fetchOnboarding(); }
  catch (e) { logger.warn(`[anpassen] ${guild.id}: fetchOnboarding failed: ${e.message}`); return { ok: false, skipped: 'fetchFailed', error: e.message }; }
  if (!current.enabled && !force) return { ok: false, skipped: 'onboardingOff' };

  const questions = buildQuestions(s);
  const kept = [...current.prompts.values()].filter((p) => !REPLACE.test(p.title));
  const wanted = [...kept.map((p) => p.title), ...questions.map((q) => q.title)];
  const existingTitles = [...current.prompts.values()].map((p) => p.title);
  const already = wanted.length === existingTitles.length
    && questions.every((q) => {
      const p = [...current.prompts.values()].find((x) => x.title === q.title);
      return p && signature([p]) === signature([{ title: q.title, options: q.options }]);
    });
  if (already && current.enabled) return { ok: true, skipped: 'alreadySynced', questions: questions.length, createdRoles: 0 };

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
  for (const q of questions) {
    const options = [];
    for (const o of q.options) {
      options.push({ title: o.title, description: o.description || null, emoji: o.emoji, roles: [await ensureRole(o.roleName)] });
    }
    prompts.push({ title: q.title, singleSelect: q.singleSelect, required: s.required === true, inOnboarding: true, type: q.type, options });
  }
  const edit = { prompts, reason: 'NEXORA Anpassen: أسئلة تعريفية احترافية' };
  if (!current.enabled) { // explicit admin enable: Discord needs default channels
    edit.enabled = true;
    const defaults = [...current.defaultChannels.keys()];
    if (defaults.length < 7) {
      const text = [...guild.channels.cache.values()]
        .filter((c) => c.type === 0 && c.permissionsFor?.(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel))
        .slice(0, 7).map((c) => c.id);
      edit.defaultChannels = [...new Set([...defaults, ...text])];
    }
  }
  await guild.editOnboarding(edit);
  logger.info(`[anpassen] ${guild.id}: synced ${questions.length} questions (${createdRoles} roles created, ${kept.length} prompts kept)`);
  return { ok: true, questions: questions.length, createdRoles, kept: kept.length };
}

module.exports = { ARAB_COUNTRIES, CONTINENTS, GENDERS, AGE_BRACKETS, LANGUAGES, TITLES, buildQuestions, sync };
