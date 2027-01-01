'use strict';
/**
 * Whitelist of settings paths the dashboard may change, with server-side validation.
 * Anything not listed here is rejected. Channel/role ids are checked against the
 * guild's real channels/roles (fetched with the bot token).
 */
const games = require('../config/games');
const config = require('../config');
const modules = require('../config/modules');
const welcomeDesigns = require('../config/welcomeDesigns');
const { VIP_FIELDS } = require('../systems/rates');

const CH = { text: [0, 5, 15], voice: [2, 13], category: [4] };
const SNOWFLAKE = /^\d{17,20}$/;
const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/i;

class ValidationError extends Error { constructor(path, msg) { super(msg); this.path = path; } }

const T = {
  bool: () => ({ type: 'bool' }),
  int: (min, max, nullable = false) => ({ type: 'int', min, max, nullable }),
  num: (min, max, nullable = false) => ({ type: 'num', min, max, nullable }),
  enum: (values, nullable = false) => ({ type: 'enum', values, nullable }),
  str: (max, { min = 0, nullable = true, url = false } = {}) => ({ type: 'str', max, min, nullable, url }),
  strs: (maxItems, maxLen, { domain = false, minLen = 1 } = {}) => ({ type: 'strs', maxItems, maxLen, minLen, domain }),
  channel: (kind = 'text') => ({ type: 'channel', kind }),
  channels: (kind = 'text', maxItems = 50) => ({ type: 'channels', kind, maxItems }),
  role: () => ({ type: 'role' }),
  roles: (maxItems = 25) => ({ type: 'roles', maxItems }),
  commands: () => ({ type: 'commands' }),
  days: () => ({ type: 'days' }), // weekday list 0=Sunday..6=Saturday (unique, sorted)
  goals: () => ({ type: 'goals' }), // aiAdmin goals board [{ text, target, current }], sanitized
  rules: () => ({ type: 'rules' }), // autoresponder rules [{ keyword, response, exact }], sanitized
  reactRules: () => ({ type: 'reactRules' }), // auto-reaction rules [{ keyword, emoji }], sanitized
  color: () => ({ type: 'color' }), // #rrggbb hex colour
};

function buildSchema(commandNames = []) {
  const s = {
    language: T.enum(['ar', 'en']),
    theme: T.enum(['dark', 'light']),
    'welcome.dm': T.bool(), 'welcome.card': T.bool(), 'welcome.image': T.str(500, { url: true }),
    'welcome.template': T.enum(welcomeDesigns.templateIds), 'welcome.background': T.enum(welcomeDesigns.backgroundIds),
    'welcome.color': T.color(), 'welcome.buttonsRules': T.bool(), 'welcome.buttonsSayHi': T.bool(),
    'welcome.rulesChannelId': T.channel('text'), 'welcome.sayHiChannelId': T.channel('text'),
    'welcome.reactWave': T.bool(), 'welcome.firstMessageReact': T.bool(), 'welcome.returning': T.bool(),
    'welcome.autoDeleteMinutes': T.int(0, 10080), 'welcome.showInviter': T.bool(), 'leave.destination': T.enum(['news', 'leave']),
    'automod.antiSpam': T.bool(), 'automod.spamMessages': T.int(2, 30), 'automod.spamSeconds': T.int(1, 60), 'automod.repeatMessages': T.int(2, 20), 'automod.repeatSeconds': T.int(5, 600),
    'automod.antiLinks': T.bool(), 'automod.resolveLinks': T.bool(), 'automod.allowedDomains': T.strs(100, 100, { domain: true }), 'automod.antiInvites': T.bool(),
    'automod.bannedWords': T.strs(500, 50), 'automod.maxMentions': T.int(1, 50), 'automod.bypassRoles': T.roles(),
    'automod.timeoutAfterWarns': T.int(0, 20), 'automod.timeoutMinutes': T.int(1, 40320),
    'leveling.announce': T.bool(), 'leveling.card': T.bool(), 'leveling.destination': T.enum(['auto', 'same', 'dm']),
    'leveling.stackRoles': T.bool(), 'leveling.noXpChannels': T.channels('text'),
    'news.pingRole': T.role(), 'streams.pingRole': T.role(),
    'onboarding.autoSync': T.bool(), 'onboarding.country': T.bool(), 'onboarding.gender': T.bool(),
    'onboarding.age': T.bool(), 'onboarding.language': T.bool(), 'onboarding.required': T.bool(),
    'verification.channelId': T.channel('text'), 'verification.roleId': T.role(), 'verification.approval': T.bool(),
    'verification.staffChannelId': T.channel('text'), 'verification.message': T.str(1000),
    'autoresponders.rules': T.rules(), 'inviteTracker.announceChannelId': T.channel('text'),
    'counters.membersChannelId': T.channel('voice'), 'counters.botsChannelId': T.channel('voice'), 'counters.onlineChannelId': T.channel('voice'),
    'sticky.channelId': T.channel('text'), 'sticky.text': T.str(1900), 'achievements.announceChannelId': T.channel('text'),
    'starboard.channelId': T.channel('text'), 'starboard.threshold': T.int(1, 100), 'starboard.emoji': T.str(16, { min: 1, nullable: false }),
    'autoReactions.rules': T.reactRules(),
    'voiceAi.voice': T.enum(['Puck', 'Charon', 'Fenrir', 'Orus', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Algenib', 'Rasalgethi', 'Alnilam', 'Schedar', 'Achird', 'Zubenelgenubi', 'Sadachbia', 'Sadaltager', 'Kore', 'Aoede', 'Leda', 'Zephyr', 'Callirrhoe', 'Autonoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Gacrux', 'Pulcherrima', 'Vindemiatrix', 'Sulafat']), 'voiceAi.speed': T.enum(['slow', 'normal', 'fast']), 'voiceAi.tone': T.enum(['friendly', 'calm', 'energetic', 'serious', 'funny']),
    'voiceAi.language': T.enum(['ar', 'en', 'de']), 'voiceAi.autoLanguage': T.bool(), 'voiceAi.personality': T.str(6000),
    'voiceAi.assistantName': T.str(40), 'voiceAi.greeting': T.str(300), 'voiceAi.knowledge': T.str(4000),
    'voiceAi.style': T.enum(['brief', 'detailed', 'funny', 'formal']), 'voiceAi.vadSensitivity': T.enum(['low', 'normal', 'high']),
    'voiceAi.allowInterruption': T.bool(), 'voiceAi.smartInterruption': T.bool(), 'voiceAi.adminCommands': T.bool(), 'voiceAi.teamSummon': T.bool(), 'voiceAi.allowedChannels': T.channels('voice'), 'voiceAi.allowedRoles': T.roles(),
    'voiceAi.silenceMinutes': T.int(0, 60),
    'voiceAi.sessionMinutes': T.int(1, 120), 'voiceAi.dailyMinutes': T.int(0, 1440),
    'tickets.categories': T.strs(10, 32), 'tickets.maxOpen': T.int(1, 10), 'tickets.supportRoles': T.roles(),
    'tickets.notifyStaff': T.bool(), 'tickets.staffChannelId': T.channel('text'),
    'tempVoice.hubChannel': T.channel('voice'), 'tempVoice.nameTemplate': T.str(100, { min: 1, nullable: false }), 'tempVoice.defaultLimit': T.int(0, 99),
    'inactive.days': T.int(1, 365),
    'weeklySummary.channelId': T.channel('text'), 'aiAdmin.channelId': T.channel('text'), 'weeklySummary.day': T.int(0, 6), 'weeklySummary.hour': T.int(0, 23),
    'aiAdmin.fullBot': T.bool(), 'aiAdmin.report.enabled': T.bool(), 'aiAdmin.report.hour': T.int(0, 23), 'aiAdmin.report.minute': T.int(0, 59),
    'aiAdmin.report.days': T.days(), 'aiAdmin.report.showGoals': T.bool(),
    'aiAdmin.alerts.enabled': T.bool(), 'aiAdmin.alerts.raid': T.bool(), 'aiAdmin.alerts.spam': T.bool(),
    'aiAdmin.alerts.suspicious': T.bool(), 'aiAdmin.alerts.alt': T.bool(),
    'aiAdmin.health.enabled': T.bool(), 'aiAdmin.health.day': T.int(0, 6), 'aiAdmin.health.hour': T.int(0, 23), 'aiAdmin.health.minute': T.int(0, 59),
    'aiAdmin.tools.search.enabled': T.bool(), 'aiAdmin.tools.search.messageLimit': T.int(5, 100),
    'aiAdmin.tools.summarize.enabled': T.bool(), 'aiAdmin.tools.summarize.messageLimit': T.int(5, 100),
    'aiAdmin.tools.translate.enabled': T.bool(),
    'aiAdmin.tools.tournaments': T.bool(), 'aiAdmin.tools.announcements': T.bool(), 'aiAdmin.tools.scheduling': T.bool(),
    'aiAdmin.inactive.enabled': T.bool(),
    'aiAdmin.suspicion.enabled': T.bool(), 'aiAdmin.suspicion.sensitivity': T.enum(['low', 'normal', 'high']),
    'aiAdmin.smartWelcome': T.bool(), 'aiAdmin.goals': T.goals(),
    'aiAdmin.tickets.enabled': T.bool(), 'aiAdmin.tickets.maxReplies': T.int(1, 20), 'aiAdmin.tickets.cooldownSeconds': T.int(0, 300),
    'aiAdmin.teamRoom.enabled': T.bool(), 'aiAdmin.teamRoom.channelId': T.channel('text'),
    'aiAdmin.teamRoom.verbosity': T.enum(['handoffs', 'all']), 'aiAdmin.teamRoom.maxPerHour': T.int(1, 120),
    'aiAdmin.teamRoom.staffCanChat': T.bool(),
    'raidGuard.joinThreshold': T.int(3, 100), 'raidGuard.newAccountThreshold': T.int(2, 100),
    'raidGuard.windowSeconds': T.int(10, 600), 'raidGuard.newAccountDays': T.int(1, 90), 'raidGuard.lockdownMinutes': T.int(1, 120),
    'roles.admin': T.roles(), 'roles.mod': T.roles(), 'roles.autoJoin': T.roles(10),
    'rates.xpMin': T.int(0, 1000, true), 'rates.xpMax': T.int(0, 1000, true), 'rates.xpCooldown': T.int(0, 3600, true),
    'rates.voicePerMinute': T.int(0, 100, true), 'rates.messageCoins': T.int(0, 1000, true),
    'probot.voteReward': T.int(0, 100000), 'probot.bumpCooldownHours': T.int(1, 48),
    'probot.packPrice': T.int(0, 1000000), 'probot.battlePrize': T.int(0, 100000),
    'probot.passEnabled': T.bool(), 'probot.repDailyLimit': T.int(1, 50), 'probot.tagsMax': T.int(1, 5000),
    'rates.monthly': T.int(0, 100_000_000, true),
    'rates.daily': T.int(0, 1_000_000, true), 'rates.streakBonus': T.int(0, 100_000, true), 'rates.streakMax': T.int(0, 365, true), 'rates.weekly': T.int(0, 10_000_000, true),
    disabledCommands: T.commands(),
    // ---- ZMN-parity systems ----
    'security.windowSeconds': T.int(10, 600), 'security.banThreshold': T.int(1, 50), 'security.kickThreshold': T.int(1, 50),
    'security.channelDeleteThreshold': T.int(1, 50), 'security.roleDeleteThreshold': T.int(1, 50),
    'security.punishment': T.enum(['timeout', 'stripRoles', 'ban']), 'security.timeoutMinutes': T.int(1, 40320),
    'security.alertChannelId': T.channel('text'), 'security.trustedRoles': T.roles(),
    'security.protectBotAdd': T.bool(), 'security.protectAdminGrant': T.bool(), 'security.protectVanity': T.bool(),
    'joinGuard.minAccountDays': T.int(0, 365), 'joinGuard.requireAvatar': T.bool(),
    'joinGuard.quarantineRoleId': T.role(), 'joinGuard.action': T.enum(['quarantine', 'kick', 'alert']),
    'joinGuard.alertChannelId': T.channel('text'),
    'staff.logChannelId': T.channel('text'), 'staff.managerRoles': T.roles(),
    'applications.questions': T.strs(5, 100), 'applications.reviewChannelId': T.channel('text'),
    'applications.acceptRoleId': T.role(), 'applications.minScore': T.int(0, 100),
    'attendance.logChannelId': T.channel('text'), 'attendance.staffRoles': T.roles(),
    'adhkar.channelId': T.channel('text'), 'adhkar.hour': T.int(0, 23), 'adhkar.timezone': T.str(50, { min: 1, nullable: false }),
    'guildSite.slug': T.str(40), 'guildSite.description': T.str(500),
    'roleRestore.days': T.int(1, 365),
    'leveling.voiceMultiplier': T.num(0, 10),
    'tickets.idleCloseHours': T.int(0, 720), 'tickets.rating': T.bool(),
    'tempVoice.waitingRoom': T.bool(),
    'logging.ignoreChannels': T.channels('text'), 'logging.ignoreRoles': T.roles(),
  };
  for (const k of ['messages', 'members', 'moderation', 'voice', 'roles', 'channels', 'server']) s[`logging.categoryChannels.${k}`] = T.channel('text');
  for (const k of ['kick', 'ban', 'warn', 'timeout']) s[`logging.actionChannels.${k}`] = T.channel('text');
  for (const m of modules.modules) s[m.path] = T.bool();
  for (const k of ['welcome', 'leave', 'logs', 'modLogs', 'reports', 'transcripts', 'news', 'updates', 'lfg', 'tournaments', 'events', 'levelUp', 'giveaways', 'challengesReview', 'streams']) s[`channels.${k}`] = T.channel('text');
  for (const k of ['tickets', 'clans', 'tempVoice']) s[`categories.${k}`] = T.channel('category');
  for (const k of ['muted', 'vip', 'potw', 'inactive', 'eventPing']) s[`roles.${k}`] = T.role();
  for (const k of ['messages', 'members', 'moderation', 'voice', 'roles', 'channels', 'server']) s[`logging.events.${k}`] = T.bool();
  for (const g of games.list()) { s[`gameRoles.${g.id}`] = T.role(); s[`news.games.${g.id}`] = T.bool(); }
  for (const tier of Object.keys(config.vipTiers)) for (const f of VIP_FIELDS) s[`vipTiers.${tier}.${f}`] = f === 'xpMultiplier' ? T.num(1, 10, true) : T.int(0, f === 'price' ? 10_000_000 : 10_000, true);
  for (const c of commandNames) {
    s[`cooldowns.${c}`] = T.int(0, 3600, true);
    s[`permissions.${c}`] = T.enum(['everyone', 'mod', 'admin', 'owner'], true);
  }
  return s;
}

/**
 * Validate one value. `ctx` = { channels: [...], roles: [...], commandNames: [...] } from Discord.
 * Returns the normalized value; throws ValidationError.
 */
function validateValue(path, rule, value, ctx) {
  const fail = (msg) => { throw new ValidationError(path, msg); };
  const isNull = value === null || value === undefined || value === '';
  switch (rule.type) {
    case 'bool': if (typeof value !== 'boolean') fail('يجب أن تكون القيمة نعم/لا'); return value;
    case 'int': case 'num': {
      if (isNull) { if (rule.nullable) return null; fail('القيمة مطلوبة'); }
      const n = Number(value);
      if (!Number.isFinite(n) || (rule.type === 'int' && !Number.isInteger(n))) fail('يجب أن تكون رقماً صحيحاً');
      if (n < rule.min || n > rule.max) fail(`يجب أن تكون بين ${rule.min} و ${rule.max}`);
      return n;
    }
    case 'enum': if (isNull && rule.nullable) return null; if (!rule.values.includes(value)) fail('قيمة غير مسموحة'); return value;
    case 'str': {
      if (isNull) { if (rule.nullable) return null; fail('القيمة مطلوبة'); }
      if (typeof value !== 'string') fail('نص غير صالح');
      const v = value.trim();
      if (v.length < rule.min || v.length > rule.max) fail(`الطول يجب أن يكون بين ${rule.min} و ${rule.max}`);
      if (rule.url && !/^https:\/\/[^\s<>"']+$/i.test(v)) fail('يجب أن يكون رابط https صالح');
      return v;
    }
    case 'strs': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة');
      const out = [...new Set(value.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))].map((x) => (rule.domain ? x.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') : x));
      if (out.length > rule.maxItems) fail(`الحد الأقصى ${rule.maxItems} عنصر`);
      for (const x of out) {
        if (x.length < rule.minLen || x.length > rule.maxLen) fail(`"${x.slice(0, 20)}" طويل جداً`);
        if (rule.domain && !DOMAIN.test(x)) fail(`نطاق غير صالح: ${x}`);
      }
      return out;
    }
    case 'channel': {
      if (isNull) return null;
      const ch = SNOWFLAKE.test(String(value)) && ctx.channels.find((c) => c.id === String(value));
      if (!ch) fail('القناة غير موجودة في السيرفر');
      if (!CH[rule.kind].includes(ch.type)) fail('نوع القناة غير مناسب');
      return ch.id;
    }
    case 'channels': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة');
      const out = [...new Set(value.map(String))];
      if (out.length > rule.maxItems) fail(`الحد الأقصى ${rule.maxItems}`);
      for (const id of out) { const ch = ctx.channels.find((c) => c.id === id); if (!ch || !CH[rule.kind].includes(ch.type)) fail('قناة غير صالحة'); }
      return out;
    }
    case 'role': {
      if (isNull) return null;
      const r = SNOWFLAKE.test(String(value)) && ctx.roles.find((x) => x.id === String(value));
      if (!r) fail('الرتبة غير موجودة في السيرفر');
      if (r.managed || r.id === ctx.guildId) fail('لا يمكن استخدام هذه الرتبة');
      return r.id;
    }
    case 'roles': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة');
      const out = [...new Set(value.map(String))];
      if (out.length > rule.maxItems) fail(`الحد الأقصى ${rule.maxItems}`);
      for (const id of out) { const r = ctx.roles.find((x) => x.id === id); if (!r || r.managed || r.id === ctx.guildId) fail('رتبة غير صالحة'); }
      return out;
    }
    case 'commands': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة');
      const out = [...new Set(value.map(String))];
      for (const c of out) if (!ctx.commandNames.includes(c) || ['config', 'setup'].includes(c)) fail(`أمر غير صالح: ${c}`);
      return out;
    }
    case 'days': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة أيام');
      const out = [...new Set(value.map(Number))].sort((a, b) => a - b);
      for (const d of out) if (!Number.isInteger(d) || d < 0 || d > 6) fail('يوم غير صالح (0=الأحد … 6=السبت)');
      return out;
    }
    case 'goals': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة أهداف');
      if (value.length > 20) fail('الحد الأقصى 20 هدفًا');
      return value.map((g) => {
        if (!g || typeof g !== 'object' || Array.isArray(g)) fail('هدف غير صالح');
        const text = typeof g.text === 'string' ? g.text.trim() : '';
        if (text.length < 2 || text.length > 160) fail('نص الهدف يجب أن يكون بين 2 و 160 حرفًا');
        const target = Number(g.target); const current = Number(g.current ?? 0);
        if (!Number.isInteger(target) || target < 1 || target > 10_000_000) fail('قيمة الهدف يجب أن تكون رقمًا صحيحًا بين 1 و 10000000');
        if (!Number.isInteger(current) || current < 0 || current > 10_000_000) fail('التقدم الحالي يجب أن يكون رقمًا صحيحًا بين 0 و 10000000');
        return { text, target, current }; // extra keys are dropped, never stored
      });
    }
    case 'rules': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة قواعد');
      if (value.length > 50) fail('الحد الأقصى 50 قاعدة');
      return value.map((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) fail('قاعدة غير صالحة');
        const keyword = typeof r.keyword === 'string' ? r.keyword.trim() : '';
        const response = typeof r.response === 'string' ? r.response.trim() : '';
        if (!keyword || keyword.length > 100) fail('الكلمة المفتاحية يجب أن تكون بين 1 و 100 حرف');
        if (!response || response.length > 1000) fail('الرد يجب أن يكون بين 1 و 1000 حرف');
        const responses = Array.isArray(r.responses) ? r.responses.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10) : [];
        for (const x of responses) if (x.length > 1000) fail('الرد يجب أن يكون بين 1 و 1000 حرف');
        const channels = Array.isArray(r.channels) ? [...new Set(r.channels.map(String))].slice(0, 25) : [];
        for (const id of channels) if (!SNOWFLAKE.test(id)) fail('قناة غير صالحة في قاعدة الرد');
        return { keyword, response, exact: Boolean(r.exact), ...(responses.length ? { responses } : {}), ...(channels.length ? { channels } : {}) };
      });
    }
    case 'reactRules': {
      if (!Array.isArray(value)) fail('يجب أن تكون قائمة قواعد');
      if (value.length > 50) fail('الحد الأقصى 50 قاعدة');
      return value.map((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) fail('قاعدة غير صالحة');
        const keyword = typeof r.keyword === 'string' ? r.keyword.trim() : '';
        const emoji = typeof r.emoji === 'string' ? r.emoji.trim() : '';
        if (!keyword || keyword.length > 100) fail('الكلمة المفتاحية يجب أن تكون بين 1 و 100 حرف');
        if (!emoji || emoji.length > 64) fail('الإيموجي غير صالح');
        return { keyword, emoji };
      });
    }
    case 'color': {
      if (isNull) return null;
      const v = String(value).trim().toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(v)) fail('لون غير صالح (مثال #8b5cf6)');
      return v;
    }
    default: fail('نوع غير معروف');
  }
  return undefined;
}

/** Validate a { path: value } patch. Returns normalized entries [[path, value], ...]. */
function validatePatch(changes, schema, ctx) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new ValidationError(null, 'صيغة غير صالحة');
  const entries = Object.entries(changes);
  if (!entries.length) throw new ValidationError(null, 'لا توجد تغييرات');
  if (entries.length > 200) throw new ValidationError(null, 'تغييرات كثيرة جداً');
  return entries.map(([path, value]) => {
    const rule = schema[path];
    if (!rule) throw new ValidationError(path, 'إعداد غير مسموح بتعديله');
    return [path, validateValue(path, rule, value, ctx)];
  });
}

/** Apply normalized entries on a raw settings object. null on nullable numeric/enum overrides = remove (back to default). */
function applyEntries(raw, entries, schema) {
  for (const [path, value] of entries) {
    const keys = path.split('.');
    let node = raw;
    for (const k of keys.slice(0, -1)) { if (!node[k] || typeof node[k] !== 'object' || Array.isArray(node[k])) node[k] = {}; node = node[k]; }
    const rule = schema[path];
    if (value === null && ['int', 'num', 'enum'].includes(rule.type) && rule.nullable) delete node[keys.at(-1)];
    else node[keys.at(-1)] = value;
  }
  return raw;
}

module.exports = { buildSchema, validateValue, validatePatch, applyEntries, ValidationError, CH };
