'use strict';
/**
 * Server knowledge + server edits for the AI admin assistant («مساعد الإدارة»).
 *
 * Staff complained the assistant answered «كم عدد الأعضاء الذين لديهم رتبة VIP؟»
 * with "I can't pull that, check Members yourself". This module gives it REAL tools:
 *  - live server knowledge: member/role counts + names, channels/categories +
 *    permissions, bot settings, activity/points/levels stats, warnings/cases,
 *    open tickets, tournaments — answered with actual numbers from Discord/DB;
 *  - reading channel messages («إيش قال فلان في قناة كذا قبل شوي»): fetches the
 *    named channel's recent messages (optionally only one member's) and quotes
 *    them with times. Staff only, bounded, never channels the bot cannot view,
 *    and never channels the asking staff member cannot view themselves;
 *  - server edits on admin request: create/delete/rename channels & categories,
 *    channel topic/permissions, create/edit roles (name/color/permissions),
 *    toggle bot systems. Deletions and dangerous edits (permission changes,
 *    system toggles) require confirmation (button or «نعم») in aiadmin.js;
 *    hierarchy + bot-capability checks run before every edit; all audit-logged
 *    by the caller. Granting Administrator is refused outright.
 *
 * Routing is deterministic first (Arabic/English patterns + entity resolution
 * against the live guild cache — IDs are NEVER taken from a model); the model
 * parse in aiadmin.js is only a fallback for phrasings these patterns miss, and
 * its entity names are resolved locally the same way.
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');
const perms = require('../utils/permissions');

const norm = (s) => require('./ai/rag').normalizeText(String(s || '')).replace(/\s+/g, ' ').trim();
const canon = (name) => norm(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const clip = (s, n = 1900) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
const repos = () => require('../db/repositories');
const settingsRepo = () => require('../db/repositories/settings');

/* ---------------- dashboard settings (aiAdmin.*) enforcement ----------------
 * Every switch on the dashboard «مساعد الإدارة» page is read here (or in
 * aiadmin.js / welcome.js / guildMemberAdd.js) — nothing is cosmetic.
 * Missing keys mean "on" with the documented defaults, so guilds that never
 * opened the page keep today's behaviour. */
const aiCfg = (guildId, settingsObj) => (settingsObj || settingsRepo().get(guildId))?.aiAdmin || {};
const clampLimit = (v, fallback = 50) => Math.min(100, Math.max(5, Number.isInteger(v) ? v : fallback));

/** Voice-tool gate: returns an Arabic refusal when the dashboard switch is off, else null. */
function toolGate(guildId, tool, settingsObj) {
  const tools = aiCfg(guildId, settingsObj).tools || {};
  const off = (label) => '⛔ ' + label + ' مقفلة من إعدادات مساعد الإدارة في لوحة التحكم. فعّلها من هناك لو عايز تستخدمها.';
  switch (tool) {
    case 'search': return tools.search?.enabled === false ? off('البحث في رسائل القنوات') : null;
    case 'summarize': return tools.summarize?.enabled === false ? off('تلخيص القنوات') : null;
    case 'translate': return tools.translate?.enabled === false ? off('الترجمة') : null;
    case 'tournaments': return tools.tournaments === false ? off('إنشاء البطولات بالكلام') : null;
    case 'announcements': return tools.announcements === false ? off('صياغة ونشر الإعلانات بالكلام') : null;
    case 'scheduling': return tools.scheduling === false ? off('الجدولة بالكلام (تذكيرات/منشورات مجدولة/أحداث)') : null;
    default: return null;
  }
}

/* ---------------- entity resolution (live cache only, never model IDs) ---------------- */

function channelList(guild) { return [...(guild.channels?.cache?.values() || [])]; }
function roleList(guild) { return [...(guild.roles?.cache?.values() || [])]; }
function memberList(guild) { return [...(guild.members?.cache?.values() || [])]; }

function matchByName(items, text) {
  const t = norm(text);
  const tc = canon(text);
  return items
    .map((it) => ({ it, n: norm(it.name), c: canon(it.name) }))
    .filter(({ n, c }) => (n && t.includes(n)) || (c && tc.includes(c)))
    .sort((a, b) => b.c.length - a.c.length)[0]?.it || null;
}

function resolveChannel(guild, text, mentionedChannelIds = [], types = null) {
  const pool = channelList(guild).filter((c) => !types || types.includes(c.type));
  for (const id of mentionedChannelIds) { const c = pool.find((x) => String(x.id) === String(id)); if (c) return c; }
  const mention = /<#(\d{17,20})>/.exec(String(text || ''));
  if (mention) return pool.find((x) => String(x.id) === mention[1]) || null;
  return matchByName(pool, text);
}
const TEXT_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, undefined];
const resolveTextChannel = (guild, text, ids) => resolveChannel(guild, text, ids, TEXT_TYPES);
const resolveCategory = (guild, text, ids) => resolveChannel(guild, text, ids, [ChannelType.GuildCategory]);

function resolveRoleAny(guild, text, mentionedRoleIds = []) {
  const pool = roleList(guild).filter((r) => r.id !== guild.id);
  for (const id of mentionedRoleIds) { const r = pool.find((x) => String(x.id) === String(id)); if (r) return r; }
  const mention = /<@&(\d{17,20})>/.exec(String(text || ''));
  if (mention) return pool.find((x) => String(x.id) === mention[1]) || null;
  return matchByName(pool, text);
}

function resolveMember(guild, text, mentionedIds = []) {
  for (const id of mentionedIds) { const m = guild.members?.cache?.get(id); if (m) return m; }
  const mention = /<@!?(\d{17,20})>/.exec(String(text || ''));
  if (mention) return guild.members?.cache?.get(mention[1]) || null;
  const t = norm(text);
  return memberList(guild).find((m) => [m.displayName, m.user?.username, m.user?.globalName]
    .some((n) => n && t.includes(norm(n)))) || null;
}

/** Members holding a role, from the live member cache (role.members as fallback). */
function roleMembers(guild, role) {
  const fromCache = memberList(guild).filter((m) => m.roles?.cache?.has?.(role.id));
  if (fromCache.length) return fromCache;
  return role.members ? [...role.members.values()] : [];
}

/** Best-effort full member fetch when the cache is clearly incomplete (counts must be real). */
async function ensureMembers(guild) {
  try {
    if (guild.memberCount && guild.members?.cache?.size < guild.memberCount && guild.members?.fetch) {
      await guild.members.fetch();
    }
  } catch (e) { logger.debug('[aiadmin] member fetch failed: ' + e.message); }
}

/* ---------------- live server summary (injected into chat replies) ---------------- */

function settingsHighlights(guild, s) {
  const on = (v) => (v === false ? '❌' : '✅');
  const chName = (id) => { const c = id && guild.channels?.cache?.get(id); return c ? '#' + c.name : 'غير مضبوطة'; };
  return [
    'الترحيب ' + on(s.welcome?.enabled) + ' | الحماية automod ' + on(s.automod?.enabled)
      + ' | الرقابة الذكية ' + on(s.aimod?.enabled) + ' | المستويات ' + on(s.leveling?.enabled)
      + ' | الاقتصاد ' + on(s.economy?.enabled) + ' | التذاكر ' + on(s.tickets?.enabled)
      + ' | مساعد الإدارة ' + on(s.aiAdmin?.enabled),
    'قنوات مضبوطة: ترحيب ' + chName(s.channels?.welcome) + '، سجلات ' + chName(s.channels?.logs)
      + '، سجلات إشراف ' + chName(s.channels?.modLogs) + '، أخبار ' + chName(s.channels?.news),
  ];
}

/** Compact live facts about THIS guild, so chat answers use real numbers. */
function serverSummary(guild, settingsObj) {
  try {
    const s = settingsObj || settingsRepo().get(guild.id);
    const members = memberList(guild);
    const bots = members.filter((m) => m.user?.bot).length;
    const roles = roleList(guild).filter((r) => r.id !== guild.id)
      .sort((a, b) => (b.position || 0) - (a.position || 0))
      .map((r) => r.name + ' (' + roleMembers(guild, r).length + ')');
    const cats = channelList(guild).filter((c) => c.type === ChannelType.GuildCategory);
    const texts = channelList(guild).filter((c) => c.type === ChannelType.GuildText);
    const voices = channelList(guild).filter((c) => c.type === ChannelType.GuildVoice);
    let ticketsOpen = '?';
    try { ticketsOpen = repos().tickets.stats(guild.id)?.open ?? 0; } catch { /* db optional */ }
    return clip([
      'بيانات حية عن هذا السيرفر (استخدمها في الإجابة بأرقام فعلية، ولا تطلب من الآدمن التحقق يدويًا أبدًا):',
      'السيرفر: ' + guild.name + ' | الأعضاء: ' + (guild.memberCount ?? members.length)
        + ' (بوتات في الكاش: ' + bots + ') | المالك: <@' + guild.ownerId + '>',
      'الرتب (الاسم وعدد أعضائها): ' + (roles.join('، ') || 'لا رتب'),
      'الفئات: ' + (cats.map((c) => c.name).join('، ') || 'لا فئات'),
      'القنوات النصية: ' + (texts.map((c) => '#' + c.name).join('، ') || 'لا قنوات'),
      'القنوات الصوتية: ' + (voices.map((c) => c.name).join('، ') || 'لا قنوات'),
      'تذاكر مفتوحة: ' + ticketsOpen,
      ...settingsHighlights(guild, s),
      'تقدر أيضًا: تقرأ آخر رسائل أي قناة يراها البوت إذا طُلب منك («إيش قال فلان في قناة كذا»)، وتعدّل السيرفر بطلب الآدمن (إنشاء/حذف/تسمية قنوات وفئات ورتب، موضوع وصلاحيات قناة، تشغيل/تعطيل أنظمة البوت) — التنفيذ يتم بأدوات خارج ردك النصي، فلا تدّعِ في الدردشة أنك نفّذت تعديلًا.',
    ].join('\n'), 2600);
  } catch (e) {
    logger.debug('[aiadmin] serverSummary failed: ' + e.message);
    return '';
  }
}

/* ---------------- information tools ---------------- */

const nameOf = (m) => m?.displayName || m?.user?.username || ('<@' + (m?.id || '?') + '>');
const listNames = (members, max = 30) => {
  const names = members.map(nameOf);
  return names.slice(0, max).join('، ') + (names.length > max ? ' …و' + (names.length - max) + ' آخرين' : '');
};

async function infoServer(guild) {
  await ensureMembers(guild);
  const members = memberList(guild);
  const bots = members.filter((m) => m.user?.bot).length;
  const online = members.filter((m) => m.presence && m.presence.status !== 'offline').length;
  const roles = roleList(guild).filter((r) => r.id !== guild.id);
  const texts = channelList(guild).filter((c) => c.type === ChannelType.GuildText).length;
  const voices = channelList(guild).filter((c) => c.type === ChannelType.GuildVoice).length;
  const cats = channelList(guild).filter((c) => c.type === ChannelType.GuildCategory).length;
  return '📊 **' + guild.name + '**\n'
    + '• الأعضاء: **' + (guild.memberCount ?? members.length) + '** (بشريون في الكاش: ' + (members.length - bots)
    + '، بوتات: ' + bots + (online ? '، متصلون الآن: ' + online : '') + ')\n'
    + '• المالك: <@' + guild.ownerId + '>\n'
    + '• الرتب: ' + roles.length + ' | القنوات: ' + texts + ' نصية، ' + voices + ' صوتية، ' + cats + ' فئة\n'
    + '• مستوى البوست: ' + (guild.premiumTier ?? 0) + ' (' + (guild.premiumSubscriptionCount ?? 0) + ' بوست)';
}

async function infoRoleMembers(guild, role) {
  await ensureMembers(guild);
  const members = roleMembers(guild, role);
  if (!members.length) return '🎭 رتبة **' + role.name + '**: ما عندها أي عضو حاليًا (0).';
  return '🎭 رتبة **' + role.name + '**: عندها **' + members.length + '** عضو'
    + (members.length === 1 ? '' : '') + ':\n' + listNames(members);
}

async function infoRoles(guild) {
  await ensureMembers(guild);
  const roles = roleList(guild).filter((r) => r.id !== guild.id)
    .sort((a, b) => (b.position || 0) - (a.position || 0));
  if (!roles.length) return '🎭 ما في رتب في السيرفر غير @everyone.';
  return clip('🎭 رتب السيرفر (' + roles.length + ') وعدد أعضاء كل رتبة:\n'
    + roles.map((r) => '• **' + r.name + '**: ' + roleMembers(guild, r).length + ' عضو'
      + (r.managed ? ' (رتبة بوت/تكامل)' : '')).join('\n'));
}

function permSummary(guild, channel) {
  const ow = channel.permissionOverwrites?.cache;
  if (!ow) return '';
  const everyone = ow.get?.(guild.id);
  if (!everyone) return 'مفتوحة للكل';
  const deny = everyone.deny;
  const has = (flag) => (deny?.has ? deny.has(flag) : Array.isArray(deny) && deny.includes(flag));
  if (has(PermissionFlagsBits.ViewChannel)) return '🔒 مخفية عن @everyone';
  if (has(PermissionFlagsBits.SendMessages)) return '👀 ظاهرة، الكتابة مقفلة عن @everyone';
  return 'مفتوحة للكل';
}

function infoChannels(guild) {
  const cats = channelList(guild).filter((c) => c.type === ChannelType.GuildCategory)
    .sort((a, b) => (a.position || 0) - (b.position || 0));
  const rest = channelList(guild).filter((c) => c.type !== ChannelType.GuildCategory);
  const line = (c) => '  ' + (c.type === ChannelType.GuildVoice ? '🔊 ' : '#') + c.name
    + (c.type === ChannelType.GuildText ? ' — ' + permSummary(guild, c) : '');
  const out = ['📁 قنوات السيرفر:'];
  for (const cat of cats) {
    out.push('**' + cat.name + '**');
    rest.filter((c) => String(c.parentId || '') === String(cat.id)).forEach((c) => out.push(line(c)));
  }
  const orphans = rest.filter((c) => !c.parentId);
  if (orphans.length) { out.push('**بدون فئة**'); orphans.forEach((c) => out.push(line(c))); }
  return clip(out.join('\n'));
}

function infoMember(guild, member) {
  const g = guild.id;
  let row = {};
  try { row = repos().members.get(g, member.id) || {}; } catch { /* optional */ }
  const { level } = require('./leveling').levelFromXp(row.xp || 0);
  let warns = 0; let cases = [];
  try { warns = repos().moderation.countWarns(g, member.id); cases = repos().moderation.listCases(g, member.id, 5); } catch { /* optional */ }
  const roles = member.roles?.cache ? [...member.roles.cache.values()].filter((r) => r.id !== guild.id).map((r) => r.name) : [];
  return clip('👤 **' + nameOf(member) + '** (<@' + member.id + '>)\n'
    + '• الرتب: ' + (roles.join('، ') || 'لا رتب') + '\n'
    + '• المستوى: ' + level + ' (' + (row.xp || 0) + ' XP) | النقاط: ' + (row.coins || 0)
    + ' | رسائل: ' + (row.messages || 0) + ' | صوت: ' + (row.voice_minutes || 0) + ' دقيقة\n'
    + '• فوز/خسارة: ' + (row.wins || 0) + '/' + (row.losses || 0) + ' | تحذيرات: ' + warns + '\n'
    + (member.joinedTimestamp ? '• انضم: <t:' + Math.floor(member.joinedTimestamp / 1000) + ':D>\n' : '')
    + (cases.length ? '• آخر حالات الإشراف: ' + cases.map((c) => c.action + ' (<t:' + Math.floor(c.created_at / 1000) + ':d>)').join('، ') : '• ما عنده حالات إشراف مسجلة.'));
}

function infoTop(guild, field) {
  const labels = { xp: 'المستوى/XP', coins: 'النقاط', messages: 'الرسائل', voice_minutes: 'دقائق الصوت', wins: 'الفوز' };
  let rows = [];
  try { rows = repos().members.top(guild.id, field, 10); } catch { /* optional */ }
  if (!rows.length) return '🏆 ما في بيانات ' + (labels[field] || field) + ' مسجلة بعد.';
  return '🏆 الأعلى في ' + (labels[field] || field) + ':\n' + rows.map((r, i) => {
    const m = guild.members?.cache?.get(r.user_id);
    return (i + 1) + '. ' + (m ? nameOf(m) : '<@' + r.user_id + '>') + ' — ' + r[field];
  }).join('\n');
}

function infoWarns(guild, member) {
  const mod = repos().moderation;
  if (member) {
    const warns = mod.listWarns(guild.id, member.id);
    if (!warns.length) return '⚠️ **' + nameOf(member) + '** ما عنده أي تحذير.';
    return clip('⚠️ تحذيرات **' + nameOf(member) + '** (' + warns.length + '):\n'
      + warns.slice(0, 10).map((w) => '• <t:' + Math.floor(w.created_at / 1000) + ':d> — ' + (w.reason || 'بدون سبب')).join('\n'));
  }
  const counts = mod.warnCounts(guild.id, 10);
  const cases = mod.recentCases(guild.id, 8);
  return clip('⚠️ أكثر الأعضاء تحذيرًا: '
    + (counts.length ? counts.map((c) => '<@' + c.user_id + '> (' + c.c + ')').join('، ') : 'لا تحذيرات مسجلة')
    + '\n🛡️ آخر حالات الإشراف:\n'
    + (cases.length ? cases.map((c) => '• ' + c.action + ' <@' + c.user_id + '> — <t:' + Math.floor(c.created_at / 1000) + ':d>').join('\n') : 'لا حالات.'));
}

function infoTickets(guild) {
  let stats = {};
  try { stats = repos().tickets.stats(guild.id) || {}; } catch { /* optional */ }
  const openCh = channelList(guild).filter((c) => /^ticket-/i.test(c.name || ''));
  return '🎫 التذاكر: مفتوحة **' + (stats.open ?? 0) + '** من أصل ' + (stats.total ?? 0) + ' تذكرة.'
    + (openCh.length ? '\nقنوات تذاكر ظاهرة: ' + openCh.map((c) => '#' + c.name).join('، ') : '');
}

function infoTournaments(guild) {
  let rows = [];
  try { rows = repos().tournaments.list(guild.id).slice(0, 6); } catch { /* optional */ }
  if (!rows.length) return '🏆 ما في بطولات مسجلة في السيرفر بعد.';
  return '🏆 آخر البطولات:\n' + rows.map((t) => {
    let n = '?';
    try { n = repos().tournaments.participants(t.id).length; } catch { /* optional */ }
    return '• **' + t.name + '** (' + (t.game || 'لعبة غير محددة') + ') — الحالة: ' + t.status + '، مشاركون: ' + n;
  }).join('\n');
}

function infoSettings(guild, settingsObj) {
  const s = settingsObj || settingsRepo().get(guild.id);
  return clip('⚙️ إعدادات البوت الحالية في **' + guild.name + '**:\n'
    + settingsHighlights(guild, s).join('\n')
    + '\nاللغة: ' + (s.language || 'ar') + ' | حد التذاكر المفتوحة للعضو: ' + (s.tickets?.maxOpen ?? 1)
    + '\nللتعديل قل لي مثلًا: «عطّل الترحيب» أو «فعّل الرقابة الذكية» (بتأكيد منك)، والتفاصيل الكاملة في لوحة التحكم.');
}

/**
 * Read recent messages of a channel staff asked about. Refuses channels the bot
 * cannot view and channels the asking staff member cannot view themselves.
 */
async function readChannel(guild, channel, { invoker, member = null, limit = 15 } = {}) {
  if (!channel?.messages?.fetch) return '⚠️ ما أقدر أقرأ رسائل هذه القناة.';
  const botMember = guild.members?.me;
  const canView = (who) => {
    if (!who || !channel.permissionsFor) return true;
    const p = channel.permissionsFor(who);
    if (!p?.has) return true;
    return p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
  };
  if (!canView(botMember)) return '⛔ قناة #' + channel.name + ' مخفية عن البوت، ما أقدر أقرأ رسائلها.';
  if (invoker && !perms.hasLevel(invoker, 'admin') && !canView(invoker)) {
    return '⛔ قناة #' + channel.name + ' ما تقدر تشوفها بصلاحياتك، فما أقرأها لك من هنا.';
  }
  const fetchLimit = member ? 50 : Math.min(50, Math.max(5, limit));
  let fetched;
  try { fetched = await channel.messages.fetch({ limit: fetchLimit }); }
  catch (e) { return '😅 فشلت قراءة #' + channel.name + ': ' + String(e.message).slice(0, 100); }
  let msgs = [...(fetched?.values?.() || [])]
    .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));
  if (member) msgs = msgs.filter((m) => String(m.author?.id) === String(member.id));
  msgs = msgs.slice(-Math.min(25, Math.max(1, limit)));
  if (!msgs.length) {
    return member
      ? '📭 ما لقيت رسائل من **' + nameOf(member) + '** في آخر ' + fetchLimit + ' رسالة في #' + channel.name + '.'
      : '📭 قناة #' + channel.name + ' ما فيها رسائل حديثة.';
  }
  const lines = msgs.map((m) => {
    const when = m.createdTimestamp ? '<t:' + Math.floor(m.createdTimestamp / 1000) + ':t>' : '';
    let body = String(m.content || '').replace(/\s+/g, ' ').trim();
    if (!body && m.attachments?.size) body = '[مرفق]';
    if (!body && m.embeds?.length) body = '[بطاقة/إيمبد]';
    return '• ' + when + ' **' + (m.member?.displayName || m.author?.username || 'عضو') + '**: ' + clip(body || '[بدون نص]', 220);
  });
  return clip('💬 آخر رسائل #' + channel.name + (member ? ' من **' + nameOf(member) + '**' : '') + ':\n' + lines.join('\n'));
}

/* ---------------- information intent parsing ---------------- */

/**
 * Pure-ish: recognize a server-information question. Returns a tool plan or null.
 * ctx: { mentionedIds, mentionedRoleIds, mentionedChannelIds }
 */
function parseInfo(text, guild, ctx = {}) {
  const t = norm(text);
  const channel = resolveTextChannel(guild, text, ctx.mentionedChannelIds || []);
  const role = resolveRoleAny(guild, text, ctx.mentionedRoleIds || []);
  const member = resolveMember(guild, text, ctx.mentionedIds || []);

  // «إيش قال فلان في قناة كذا قبل شوي» / آخر رسائل قناة
  if (/(قال|كتب|نشر|رسائل|رسايل|صار|حدث)/.test(t) && (channel || /قناه|شات|روم/.test(t))
    && /(ايش|وش|شو|ماذا|اخر|آخر|اقرا|اقرأ|شوف|اعرض|جيب|هات)/.test(t)) {
    if (!channel) return { kind: 'info', tool: 'read_channel_missing' };
    const num = /(\d{1,2})\s*(رساله|رسائل|رسايل)/.exec(t);
    return { kind: 'info', tool: 'read_channel', channelId: channel.id, memberId: member?.id || null,
      limit: num ? Number(num[1]) : (member ? 10 : 15) };
  }
  // عدد أعضاء رتبة / مين معه رتبة
  if (role && /(رتب|رول)/.test(t) && /(كم|عدد|مين|من|اعضاء|أعضاء|معه|معها|عنده|لديه|فيها)/.test(t)) {
    return { kind: 'info', tool: 'role_members', roleId: role.id };
  }
  if (/(رتب|رولات)/.test(t) && /(ايش|ما هي|قائمه|كل|اللي في|الموجود)/.test(t)) {
    return { kind: 'info', tool: 'roles' };
  }
  if (/(قنوات|فيات|كاتيجوري)/.test(t) && /(ايش|ما هي|قائمه|كل|اللي في|الموجود|صلاحيات)/.test(t)) {
    return { kind: 'info', tool: 'channels' };
  }
  if (/(تذاكر|تذكره)/.test(t) && /(كم|مفتوح|عدد|ايش|حاله)/.test(t)) return { kind: 'info', tool: 'tickets' };
  if (/بطولات|بطوله/.test(t) && /(ايش|كم|اخر|آخر|حاله|الموجود|قائمه)/.test(t)) return { kind: 'info', tool: 'tournaments' };
  if (/(تحذيرات|انذارات|حالات الاشراف|حالات الإشراف)/.test(t)) {
    return { kind: 'info', tool: 'warns', memberId: member?.id || null };
  }
  if (/(اكثر|أكثر|اعلي|أعلى|ترتيب|الاوائل|الأوائل|top)/.test(t)
    && /(نقاط|مستوي|مستوى|رسائل|نشاط|صوت|فوز|xp)/.test(t)) {
    const field = /نقاط/.test(t) ? 'coins' : /رسائل/.test(t) ? 'messages'
      : /صوت/.test(t) ? 'voice_minutes' : /فوز/.test(t) ? 'wins' : 'xp';
    return { kind: 'info', tool: 'top', field };
  }
  if (member && !/(اعط|ادي|ضيف|احذف|حذر|اطرد|احظر|اقفل)/.test(t)
    && /(معلومات|بيانات|نقاط|مستوي|مستوى|رتب|تحذيرات|نشاط|انضم|بروفايل)/.test(t)) {
    return { kind: 'info', tool: 'member', memberId: member.id };
  }
  if (/(اعدادات|إعدادات)/.test(t) && /(بوت|سيرفر|حاليه|الحاليه)/.test(t)) return { kind: 'info', tool: 'settings' };
  if (/(كم|عدد)/.test(t) && /(اعضاء|أعضاء|عضو|بوتات|متصل|اونلاين)/.test(t)
    || /(معلومات|احصائيات|إحصائيات|حاله|حالة)/.test(t) && /سيرفر/.test(t)) {
    return { kind: 'info', tool: 'server' };
  }
  return null;
}

/** Extra staff tools parsed separately (search/summarize/translate/inactive/report). */
function parseExtraInfo(text, guild, ctx = {}) {
  const t = norm(text);
  const channel = resolveTextChannel(guild, text, ctx.mentionedChannelIds || []);
  if (/(تقرير صباحي|تقرير اليوم|تقرير الاداره|ملخص اليوم)/.test(t)) return { kind: 'info', tool: 'daily_report' };
  if (/(صحه السيرفر|صحة السيرفر|تحليل السيرفر|health)/.test(t)) return { kind: 'info', tool: 'health' };
  if (/(اهداف السيرفر|أهداف السيرفر|لوحه الاهداف|تقدم الاهداف)/.test(t)) return { kind: 'info', tool: 'goals' };
  if (/(خامل|غير نشط|غير النشطين|نايم|ما يدخل)/.test(t)) {
    const days = /(\d{1,3})\s*(يوم|ايام)/.exec(t);
    return { kind: 'info', tool: 'inactive', days: days ? Number(days[1]) : null };
  }
  if (/(لخص|تلخيص|ملخص)/.test(t) && (channel || /قناه/.test(t))) {
    return channel ? { kind: 'info', tool: 'summarize', channelId: channel.id }
      : { kind: 'info', tool: 'read_channel_missing' };
  }
  if (/ترجم/.test(t)) {
    const lang = /(انجليزي|english)/.test(t) ? 'الإنجليزية'
      : /(الماني|german|deutsch)/.test(t) ? 'الألمانية'
      : /(عربي|arabic)/.test(t) ? 'العربية' : 'العربية';
    const quoted = /[«"]([^»"]{1,500})[»"]/.exec(String(text));
    const afterColon = /[:：]\s*(.{2,500})$/.exec(String(text));
    return { kind: 'info', tool: 'translate', lang,
      text: quoted?.[1] || (channel ? null : afterColon?.[1]?.trim() || null),
      channelId: channel?.id || null };
  }
  // history search: «مين قال كذا؟» / ابحث عن «X»
  if (/(مين قال|من قال|ابحث|دور علي|دور على|search)/.test(t)) {
    const quoted = /[«"]([^»"]{2,120})[»"]/.exec(String(text));
    const after = /(?:قال|عن|علي|على)\s+(.{2,120}?)[؟?]?$/.exec(String(text).trim());
    const query = (quoted?.[1] || after?.[1] || '').trim();
    if (query && !/^(في|قناه)/.test(norm(query))) return { kind: 'info', tool: 'search', query };
  }
  return null;
}

async function runInfo(plan, { guild, invoker, settingsObj }) {
  const channel = plan.channelId ? guild.channels?.cache?.get(plan.channelId) : null;
  const role = plan.roleId ? guild.roles?.cache?.get(plan.roleId) : null;
  const member = plan.memberId ? guild.members?.cache?.get(plan.memberId) : null;
  switch (plan.tool) {
    case 'server': return infoServer(guild);
    case 'role_members': return role ? infoRoleMembers(guild, role) : '⚠️ ما لقيت الرتبة المقصودة.';
    case 'roles': return infoRoles(guild);
    case 'channels': return infoChannels(guild);
    case 'member': return member ? infoMember(guild, member) : '⚠️ ما لقيت العضو المقصود. منشنه.';
    case 'top': return infoTop(guild, plan.field || 'xp');
    case 'warns': return infoWarns(guild, member);
    case 'tickets': return infoTickets(guild);
    case 'tournaments': return infoTournaments(guild);
    case 'settings': return infoSettings(guild, settingsObj);
    case 'read_channel_missing': return '⚠️ أي قناة تقصد؟ اكتب اسمها أو منشنها بـ #.';
    case 'read_channel': return channel
      ? readChannel(guild, channel, { invoker, member, limit: plan.limit || 15 })
      : '⚠️ ما لقيت القناة المقصودة.';
    case 'daily_report': return buildDailyReport(guild);
    case 'health': return healthReport(guild);
    case 'goals': return goalsText(guild, settingsObj);
    case 'inactive': return infoInactive(guild, plan.days);
    case 'search': return searchMessages(guild, plan.query, { invoker });
    default: return '⚠️ ما فهمت السؤال.';
  }
}

/* ---------------- server edit intents ---------------- */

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

/**
 * Recognize a server-edit order. Returns plan { kind:'edit', action, ...,
 * dangerous, description } or null. Entities resolved against the live cache.
 */
function parseEdit(text, guild, ctx = {}) {
  const t = norm(text);
  const channel = resolveTextChannel(guild, text, ctx.mentionedChannelIds || []);
  const category = resolveCategory(guild, text, ctx.mentionedChannelIds || []);
  const role = resolveRoleAny(guild, text, ctx.mentionedRoleIds || []);
  const create = /(انشي|انشا|اعمل|سو|سوي|ضيف|اضف|create|add)/.test(t); // normalized text: انشئ→انشي
  const del = /(احذف|امسح|شيل|ازل|delete|remove)/.test(t);
  const rename = /(غير اسم|بدل اسم|سمي|سم|rename)/.test(t);

  // bot system toggle: «عطّل الترحيب» / «فعّل الرقابة الذكية»
  const toggleOff = /(عطل|طفي|اوقف|وقف|disable|turn off)/.test(t);
  const toggleOn = /(فعل|شغل|enable|turn on)/.test(t);
  if (toggleOff || toggleOn) {
    const hit = SETTING_TOGGLES.find((x) => x.re.test(t));
    if (hit) return { kind: 'edit', action: 'setting_set', path: hit.path, label: hit.label,
      value: !toggleOff, dangerous: true,
      description: (toggleOff ? 'تعطيل ' : 'تفعيل ') + hit.label + ' في إعدادات البوت' };
  }
  // role permission grant/revoke (before generic role verbs)
  if (role && /صلاحي/.test(t) && /(اعط|ادي|ضيف|اسحب|شيل|ازل|امنح)/.test(t)) {
    const perm = PERM_NAMES.find((p) => p.re.test(t));
    if (perm) {
      const grant = !/(اسحب|شيل|ازل)/.test(t);
      return { kind: 'edit', action: 'role_perms', roleId: role.id, flag: String(perm.flag),
        permLabel: perm.label, grant, dangerous: true,
        description: (grant ? 'منح رتبة ' : 'سحب من رتبة ') + role.name + ' صلاحية ' + perm.label };
    }
  }
  // channel permission overwrite: «امنع رتبة X من الكتابة في قناة Y» / «اسمح للكل بالمشاهدة في #Y»
  if (channel && /(امنع|اسمح|خلي|اجعل)/.test(t) && /(كتابه|مشاهده|رويه|ارسال)/.test(t)) {
    const allow = /اسمح/.test(t);
    const view = /(مشاهده|رويه)/.test(t);
    return { kind: 'edit', action: 'channel_perms', channelId: channel.id,
      roleId: role?.id || null, flag: String(view ? PermissionFlagsBits.ViewChannel : PermissionFlagsBits.SendMessages),
      permLabel: view ? 'المشاهدة' : 'الكتابة', allow, dangerous: true,
      description: (allow ? 'السماح بـ' : 'منع ') + (view ? 'مشاهدة' : 'الكتابة في') + ' #' + channel.name
        + ' عن ' + (role ? 'رتبة ' + role.name : '@everyone') };
  }
  // channel topic
  if (channel && /(موضوع|وصف|topic)/.test(t) && /(غير|حط|اكتب|عدل|set)/.test(t)) {
    const topic = extractAfterTo(text) || extractName(text, ['موضوع(?:ها)?', 'وصف(?:ها)?', 'topic']);
    if (topic) return { kind: 'edit', action: 'channel_topic', channelId: channel.id, topic,
      description: 'تغيير موضوع #' + channel.name + ' إلى «' + topic + '»' };
  }
  // deletes (confirmation required)
  if (del && category && /(كاتيجوري|category)/.test(t) || del && category && !channel && /فئ/.test(String(text))) {
    return { kind: 'edit', action: 'category_delete', channelId: category.id, dangerous: true,
      description: 'حذف فئة «' + category.name + '» (قنواتها تبقى بدون فئة)' };
  }
  if (del && /(قناه|شات|روم|channel)/.test(t) && channel) {
    return { kind: 'edit', action: 'channel_delete', channelId: channel.id, dangerous: true,
      description: 'حذف قناة #' + channel.name + ' نهائيًا مع كل رسائلها' };
  }
  if (del && /(رتب|رول|role)/.test(t) && role) {
    return { kind: 'edit', action: 'role_delete', roleId: role.id, dangerous: true,
      description: 'حذف رتبة «' + role.name + '» نهائيًا' };
  }
  // renames
  if (rename && /(قناه|شات|روم|channel)/.test(t) && channel) {
    const newName = extractAfterTo(text);
    if (newName) return { kind: 'edit', action: 'channel_rename', channelId: channel.id, newName,
      description: 'تسمية #' + channel.name + ' إلى «' + newName + '»' };
  }
  if (rename && category && (/(كاتيجوري|category)/.test(t) || /فئ/.test(String(text)))) {
    const newName = extractAfterTo(text);
    if (newName) return { kind: 'edit', action: 'category_rename', channelId: category.id, newName,
      description: 'تسمية فئة «' + category.name + '» إلى «' + newName + '»' };
  }
  if (rename && /(رتب|رول|role)/.test(t) && role) {
    const newName = extractAfterTo(text);
    if (newName) return { kind: 'edit', action: 'role_rename', roleId: role.id, newName,
      description: 'تسمية رتبة «' + role.name + '» إلى «' + newName + '»' };
  }
  // role color
  if (role && /لون/.test(t) && /(غير|حط|خلي|اجعل)/.test(t)) {
    const hex = /#[0-9a-f]{6}/i.exec(text)?.[0];
    const named = Object.entries(COLORS).find(([k]) => t.includes(norm(k)));
    const color = hex || named?.[1];
    if (color) return { kind: 'edit', action: 'role_color', roleId: role.id, color,
      description: 'تغيير لون رتبة «' + role.name + '» إلى ' + color };
  }
  // creates
  if (create && (/(كاتيجوري|category)/.test(t) || /فئ/.test(String(text)))) {
    const name = extractName(text, ['فئه', 'فئة', 'كاتيجوري', 'category']);
    if (name) return { kind: 'edit', action: 'category_create', name,
      description: 'إنشاء فئة «' + name + '»' };
  }
  if (create && /(قناه|شات|روم|channel)/.test(t)) {
    const name = extractName(text, ['قناه', 'قناة', 'شات', 'روم', 'channel']);
    if (name) return { kind: 'edit', action: 'channel_create', name,
      voice: /(صوتيه|صوتية|فويس|voice)/.test(t),
      parentId: category?.id || null,
      description: 'إنشاء قناة ' + (/(صوتيه|فويس|voice)/.test(t) ? 'صوتية ' : '') + '«' + name + '»'
        + (category ? ' داخل فئة «' + category.name + '»' : '') };
  }
  if (create && /(رتب|رول|role)/.test(t) && !(ctx.mentionedIds || []).length) {
    const name = extractName(text, ['رتبه', 'رتبة', 'رول', 'role']);
    if (name) {
      const hex = /#[0-9a-f]{6}/i.exec(text)?.[0];
      const named = Object.entries(COLORS).find(([k]) => t.includes(norm(k)));
      return { kind: 'edit', action: 'role_create', name, color: hex || named?.[1] || null,
        description: 'إنشاء رتبة «' + name + '»' };
    }
  }

  // clone channel/role settings: «انسخ إعدادات قناة A الى قناة B» (confirmation)
  if (/(انسخ|clone|copy)/.test(t) && /(اعدادات|صلاحيات)/.test(t)) {
    const chans = channelList(guild).filter((c) => c.type === ChannelType.GuildText)
      .filter((c) => norm(text).includes(norm(c.name)) || canon(text).includes(canon(c.name)))
      .sort((a, b) => norm(text).indexOf(norm(a.name)) - norm(text).indexOf(norm(b.name)));
    const mentioned = (ctx.mentionedChannelIds || []).map((id) => guild.channels?.cache?.get(id)).filter(Boolean);
    const pair = mentioned.length >= 2 ? mentioned : chans;
    if (pair.length >= 2 && pair[0].id !== pair[1].id) {
      return { kind: 'edit', action: 'clone_channel', fromId: pair[0].id, channelId: pair[1].id, dangerous: true,
        description: 'نسخ إعدادات #' + pair[0].name + ' (الموضوع والصلاحيات) إلى #' + pair[1].name };
    }
    const roles = roleList(guild).filter((r) => r.id !== guild.id && norm(text).includes(norm(r.name)))
      .sort((a, b) => norm(text).indexOf(norm(a.name)) - norm(text).indexOf(norm(b.name)));
    if (roles.length >= 2) {
      return { kind: 'edit', action: 'clone_role', fromId: roles[0].id, roleId: roles[1].id, dangerous: true,
        description: 'نسخ إعدادات رتبة «' + roles[0].name + '» (اللون والصلاحيات) إلى رتبة «' + roles[1].name + '»' };
    }
  }
  // tournament by voice: «انشئ بطولة فورتنايت اسمها كأس الجمعة 16 لاعب بكرة 20:00»
  if (create && /بطوله|بطولة|tournament/.test(t)) {
    const game = /فورتنايت|fortnite/.test(t) ? 'fortnite'
      : /فري ?فاير|free ?fire/.test(t) ? 'freefire'
      : /gta|جي تي اي/.test(t) ? 'gta' : 'fortnite';
    const name = extractName(text, ['بطوله', 'بطولة', 'tournament']) || 'بطولة ' + game;
    const maxM = /(\d{1,3})\s*(لاعب|مشارك|player)/.exec(t);
    const timeM = /(\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}:\d{2})?|\d{1,2}:\d{2})/.exec(String(text));
    const startsAt = timeM ? require('../utils/time').parseDateTime(timeM[1]) : null;
    return { kind: 'edit', action: 'tournament_create', name: name.replace(/\s*\d{1,3}\s*(لاعب|مشارك).*$/, '').trim(),
      game, maxPlayers: Math.min(128, Math.max(2, maxM ? Number(maxM[1]) : 16)), startsAt,
      dangerous: true,
      description: 'إنشاء بطولة «' + name + '» (' + game + '، ' + (maxM ? maxM[1] : 16) + ' لاعب'
        + (startsAt ? '، تبدأ <t:' + Math.floor(startsAt / 1000) + ':F>' : '') + ') مع قناة وتسجيل' };
  }
  // quick poll: «استطلاع: أفضل لعبة؟ فورتنايت، فري فاير، GTA»
  if (/(استطلاع|تصويت|poll)/.test(t)) {
    const body = String(text).replace(/^[^:：]*[:：]/, '').trim();
    const qm = /^(.+?[؟?])\s*(.+)$/.exec(body);
    if (qm) {
      const options = qm[2].split(/[،,|/]|\s+او\s+|\s+أو\s+/).map((x) => x.trim()).filter(Boolean).slice(0, 10);
      if (options.length >= 2) {
        return { kind: 'edit', action: 'poll_create', question: qm[1].trim(), options,
          channelId: channel?.id || null,
          description: 'نشر استطلاع «' + qm[1].trim() + '» (' + options.join(' / ') + ')' };
      }
    }
  }
  // reminder: «ذكرني بعد ساعة بمراجعة التذاكر» / «تذكير للإدارة بعد 30 دقيقة: كذا»
  if (/(ذكرني|تذكير|remind)/.test(t)) {
    const dur = parseWhen(text);
    const body = String(text).replace(/^.*?(?:ذكرني|تذكير(?:\s+للإدارة|\s+لاداره)?|remind(?:\s+me)?)\s*/i, '')
      .replace(/^(?:بعد|in)\s+(?:\d+\s*(?:دقيقة|دقائق|ساعة|ساعات|يوم|أيام|min|hour|day)s?|ساعتين|ساعة|نص ساعة)\s*[:：]?\s*/i, '')
      .replace(/^[:：]\s*/, '').trim();
    if (dur && body) return { kind: 'edit', action: 'reminder_add', text: body.slice(0, 500), at: dur,
      description: 'تذكير للإدارة <t:' + Math.floor(dur / 1000) + ':R>: ' + body.slice(0, 120) };
  }
  // scheduled post / announcement draft handled in aiadmin (needs model for drafting)
  if (/(جدول|جدوله|منشور مجدول|انشر بعد|اعلن بعد)/.test(t) && channel) {
    const at = parseWhen(text);
    const body = /[:：]\s*(.{2,1500})$/.exec(String(text))?.[1]?.trim();
    if (at && body) return { kind: 'edit', action: 'announce_schedule', channelId: channel.id,
      text: body, at, repeat: /كل يوم|يوميا|يوميًا|daily/.test(t) ? 'daily' : null,
      description: 'جدولة منشور في #' + channel.name + ' <t:' + Math.floor(at / 1000) + ':F>'
        + (/كل يوم|يوميا|daily/.test(t) ? ' (يتكرر يوميًا)' : '') + ': ' + body.slice(0, 120) };
  }
  // backup on demand / restore (confirmation)
  if (/(نسخه.*احتياطيه|backup)/.test(t) && /(استعيد|استرجع|restore)/.test(t)) {
    return { kind: 'edit', action: 'backup_restore', dangerous: true,
      description: 'استعادة أحدث نسخة احتياطية (تستبدل إعدادات وبيانات السيرفر الحالية)' };
  }
  if (/(نسخه.*احتياطيه|backup)/.test(t) && /(اعمل|انشئ|خذ|سو|create)/.test(t)) {
    return { kind: 'edit', action: 'backup_create', description: 'إنشاء نسخة احتياطية الآن' };
  }
  // report hour: «غير وقت التقرير الصباحي الى 8»
  if (/تقرير/.test(t) && /(وقت|ساعه|ساعة)/.test(t)) {
    const h = /(\d{1,2})/.exec(t.replace(/تقرير|صباحي|وقت|ساعه/g, ''));
    if (h && Number(h[1]) <= 23) return { kind: 'edit', action: 'report_hour', hour: Number(h[1]),
      dangerous: true, description: 'تغيير وقت التقرير الصباحي إلى الساعة ' + h[1] + ':00' };
  }

  // goals board: «ضيف هدف: نوصل 100 عضو» / «تقدم الهدف 40» / «احذف الهدف 2»
  if (/(ضيف هدف|هدف جديد|add goal)/.test(t)) {
    const body = /[:：]\s*(.{2,160})$/.exec(String(text))?.[1]?.trim()
      || extractName(text, ['هدف']);
    const target = /(\d{1,7})/.exec(body || '');
    if (body && target) return { kind: 'edit', action: 'goal_add', text: body, target: Number(target[1]),
      description: 'إضافة هدف «' + body + '» (الهدف ' + target[1] + ')' };
  }
  if (/(تقدم الهدف|حدث الهدف|goal progress)/.test(t)) {
    const nums = [...t.matchAll(/(\d{1,7})/g)].map((m) => Number(m[1]));
    if (nums.length) return { kind: 'edit', action: 'goal_progress',
      index: nums.length > 1 ? nums[0] - 1 : 0, current: nums.at(-1),
      description: 'تحديث تقدم الهدف إلى ' + nums.at(-1) };
  }
  if (/(احذف الهدف|شيل الهدف)/.test(t)) {
    const n = /(\d{1,2})/.exec(t);
    return { kind: 'edit', action: 'goal_delete', index: n ? Number(n[1]) - 1 : 0, dangerous: true,
      description: 'حذف الهدف رقم ' + (n ? n[1] : 1) + ' من لوحة الأهداف' };
  }
  // Discord scheduled event: «انشئ حدث مجدول اسمه ليلة فورتنايت بكرة 20:00»
  if (create && /(حدث|فعاليه|event)/.test(t) && /(مجدول|جدول|scheduled|بكره|غدا|\d{1,2}:\d{2})/.test(t)) {
    const name = extractName(text, ['حدث', 'فعاليه', 'فعالية', 'event']) || 'فعالية السيرفر';
    const at = parseWhen(text) || Date.now() + 3600_000;
    return { kind: 'edit', action: 'discord_event_create',
      name: name.replace(/\s*(بكره|غدا).*$/, '').trim(), at,
      voiceChannelId: channelList(guild).find((c) => c.type === ChannelType.GuildVoice)?.id || null,
      dangerous: true,
      description: 'إنشاء حدث Discord مجدول «' + name + '» يبدأ <t:' + Math.floor(at / 1000) + ':F>' };
  }
  return null;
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

/* ---------------- server edit execution ---------------- */

function botCan(guild, flag) {
  const p = guild.members?.me?.permissions;
  if (!p?.has) return true; // mocks / unknown: let Discord decide, error is reported
  return p.has(flag) || p.has(PermissionFlagsBits.Administrator);
}
function roleEditable(guild, role) {
  if (!role || role.managed || role.id === guild.id) return false;
  if (role.editable === false) return false;
  const botPos = guild.members?.me?.roles?.highest?.position;
  if (typeof botPos === 'number' && typeof role.position === 'number' && role.position >= botPos) return false;
  return true;
}

/** Execute a validated edit plan. ctx: { guild, invoker }. Returns Arabic result text. */
async function executeEdit(plan, { guild, invoker }) {
  if (!perms.hasLevel(invoker, 'admin')) {
    return '⛔ تعديلات السيرفر (قنوات/رتب/إعدادات) للإدارة العليا (admin) فقط.';
  }
  // Dashboard voice-tool switches (defense in depth: aiadmin.js gates before
  // confirmation too, so a disabled tool never even asks «نعم؟»).
  const gateTool = { tournament_create: 'tournaments', announce_publish: 'announcements',
    announce_schedule: 'scheduling', reminder_add: 'scheduling', discord_event_create: 'scheduling' }[plan.action];
  if (gateTool) { const refusal = toolGate(guild.id, gateTool); if (refusal) return refusal; }
  const reason = 'مساعد الإدارة (طلب <@' + invoker.id + '>)';
  const channel = plan.channelId ? guild.channels?.cache?.get(plan.channelId) : null;
  const role = plan.roleId ? guild.roles?.cache?.get(plan.roleId) : null;
  try {
    switch (plan.action) {
      case 'channel_create': case 'category_create': {
        if (!botCan(guild, PermissionFlagsBits.ManageChannels)) return '⛔ البوت ما عنده صلاحية إدارة القنوات.';
        const isCat = plan.action === 'category_create';
        const created = await guild.channels.create({
          name: String(plan.name).slice(0, 100),
          type: isCat ? ChannelType.GuildCategory : (plan.voice ? ChannelType.GuildVoice : ChannelType.GuildText),
          ...(plan.parentId ? { parent: plan.parentId } : {}),
          reason,
        });
        return '✅ تم إنشاء ' + (isCat ? 'فئة «' + created.name + '»' : 'قناة #' + created.name) + '.';
      }
      case 'channel_delete': case 'category_delete': {
        if (!channel) return '⚠️ القناة/الفئة ما عادت موجودة.';
        if (!botCan(guild, PermissionFlagsBits.ManageChannels)) return '⛔ البوت ما عنده صلاحية إدارة القنوات.';
        if (require('./aiadmin').isAdminChannelName?.(channel.name)) {
          return '⛔ ما أحذف قناة مساعد الإدارة نفسها من هنا. احذفها يدويًا لو متأكد.';
        }
        const label = channel.type === ChannelType.GuildCategory ? 'فئة «' + channel.name + '»' : 'قناة #' + channel.name;
        await channel.delete(reason);
        return '🗑️ تم حذف ' + label + '.';
      }
      case 'channel_rename': case 'category_rename': {
        if (!channel) return '⚠️ القناة/الفئة ما عادت موجودة.';
        if (!botCan(guild, PermissionFlagsBits.ManageChannels)) return '⛔ البوت ما عنده صلاحية إدارة القنوات.';
        await channel.setName(String(plan.newName).slice(0, 100), reason);
        return '✅ صار اسمها «' + plan.newName + '».';
      }
      case 'channel_topic': {
        if (!channel?.setTopic) return '⚠️ ما أقدر أعدّل موضوع هذه القناة.';
        if (!botCan(guild, PermissionFlagsBits.ManageChannels)) return '⛔ البوت ما عنده صلاحية إدارة القنوات.';
        await channel.setTopic(String(plan.topic).slice(0, 1024), reason);
        return '✅ تم تغيير موضوع #' + channel.name + ' إلى «' + plan.topic + '».';
      }
      case 'channel_perms': {
        if (!channel?.permissionOverwrites?.edit) return '⚠️ ما أقدر أعدّل صلاحيات هذه القناة.';
        if (!botCan(guild, PermissionFlagsBits.ManageChannels)) return '⛔ البوت ما عنده صلاحية إدارة القنوات.';
        const target = role || guild.roles.everyone;
        const flagName = BigInt(plan.flag) === PermissionFlagsBits.ViewChannel ? 'ViewChannel' : 'SendMessages';
        await channel.permissionOverwrites.edit(target, { [flagName]: plan.allow ? true : false }, { reason });
        return '✅ تم: ' + plan.description + '.';
      }
      case 'role_create': {
        if (!botCan(guild, PermissionFlagsBits.ManageRoles)) return '⛔ البوت ما عنده صلاحية إدارة الرتب.';
        const created = await guild.roles.create({
          name: String(plan.name).slice(0, 100),
          ...(plan.color ? { color: plan.color } : {}),
          reason,
        });
        return '✅ تم إنشاء رتبة «' + created.name + '».';
      }
      case 'role_delete': {
        if (!role) return '⚠️ الرتبة ما عادت موجودة.';
        if (!roleEditable(guild, role)) return '⛔ الرتبة أعلى من رتبة البوت أو رتبة تكامل، ما أقدر أحذفها.';
        const label = role.name;
        await role.delete(reason);
        return '🗑️ تم حذف رتبة «' + label + '».';
      }
      case 'role_rename': case 'role_color': {
        if (!role) return '⚠️ الرتبة ما عادت موجودة.';
        if (!roleEditable(guild, role)) return '⛔ الرتبة أعلى من رتبة البوت أو رتبة تكامل، ما أقدر أعدّلها.';
        if (plan.action === 'role_rename') {
          if (role.setName) await role.setName(String(plan.newName).slice(0, 100), reason);
          else await role.edit({ name: String(plan.newName).slice(0, 100) }, reason);
          return '✅ صار اسم الرتبة «' + plan.newName + '».';
        }
        if (role.setColor) await role.setColor(plan.color, reason);
        else await role.edit({ color: plan.color }, reason);
        return '✅ تم تغيير لون رتبة «' + role.name + '» إلى ' + plan.color + '.';
      }
      case 'role_perms': {
        if (!role) return '⚠️ الرتبة ما عادت موجودة.';
        if (!roleEditable(guild, role)) return '⛔ الرتبة أعلى من رتبة البوت أو رتبة تكامل، ما أقدر أعدّل صلاحياتها.';
        const flag = BigInt(plan.flag);
        if (plan.grant && flag === PermissionFlagsBits.Administrator) {
          return '⛔ ما أمنح صلاحية Administrator من هنا أبدًا. امنحها يدويًا من إعدادات السيرفر لو متأكد.';
        }
        const current = role.permissions;
        let next;
        if (current?.add && current?.remove) next = plan.grant ? current.add(flag) : current.remove(flag);
        else if (typeof current?.bitfield !== 'undefined') {
          next = plan.grant ? (BigInt(current.bitfield) | flag) : (BigInt(current.bitfield) & ~flag);
        } else return '⚠️ ما أقدر أقرأ صلاحيات الرتبة الحالية.';
        if (role.setPermissions) await role.setPermissions(next, reason);
        else await role.edit({ permissions: next }, reason);
        return '✅ تم: ' + plan.description + '.';
      }
      case 'setting_set': {
        const allowed = SETTING_TOGGLES.some((x) => x.path === plan.path);
        if (!allowed) return '⛔ هذا الإعداد ما أعدّله من هنا.';
        settingsRepo().set(guild.id, plan.path, Boolean(plan.value));
        return '✅ تم ' + (plan.value ? 'تفعيل ' : 'تعطيل ') + plan.label + ' في إعدادات البوت.';
      }

      case 'clone_channel': {
        const from = guild.channels?.cache?.get(plan.fromId);
        if (!from || !channel) return '⚠️ قناة المصدر أو الهدف ما عادت موجودة.';
        if (!botCan(guild, PermissionFlagsBits.ManageChannels)) return '⛔ البوت ما عنده صلاحية إدارة القنوات.';
        if (channel.setTopic && from.topic !== undefined) await channel.setTopic(from.topic || null, reason).catch(() => {});
        if (channel.permissionOverwrites?.set && from.permissionOverwrites?.cache) {
          await channel.permissionOverwrites.set([...from.permissionOverwrites.cache.values()], reason);
        }
        return '✅ تم نسخ إعدادات #' + from.name + ' إلى #' + channel.name + '.';
      }
      case 'clone_role': {
        const from = guild.roles?.cache?.get(plan.fromId);
        if (!from || !role) return '⚠️ رتبة المصدر أو الهدف ما عادت موجودة.';
        if (!roleEditable(guild, role) || !roleEditable(guild, from)) return '⛔ إحدى الرتبتين أعلى من رتبة البوت أو رتبة تكامل.';
        const srcPerms = from.permissions;
        const hasAdmin = srcPerms?.has ? srcPerms.has(PermissionFlagsBits.Administrator)
          : (typeof srcPerms?.bitfield !== 'undefined' && (BigInt(srcPerms.bitfield) & PermissionFlagsBits.Administrator) !== 0n);
        if (hasAdmin) return '⛔ رتبة المصدر فيها Administrator، ما أنسخ صلاحياتها من هنا.';
        await role.edit({ color: from.color, permissions: srcPerms?.bitfield ?? srcPerms,
          hoist: from.hoist, mentionable: from.mentionable }, reason);
        return '✅ تم نسخ إعدادات رتبة «' + from.name + '» إلى «' + role.name + '».';
      }
      case 'tournament_create': {
        const s = settingsRepo().get(guild.id);
        let ch = s.channels?.tournaments && guild.channels?.cache?.get(s.channels.tournaments);
        if (!ch && botCan(guild, PermissionFlagsBits.ManageChannels)) {
          ch = await guild.channels.create({ name: '🏆-' + String(plan.name).slice(0, 80),
            type: ChannelType.GuildText, topic: '🏆 ' + plan.name + ' — التسجيل من البطاقة', reason }).catch(() => null);
        }
        if (!ch) return '⚠️ ما قدرت أجهز قناة البطولة (صلاحية إدارة القنوات؟).';
        const id = repos().tournaments.create(guild.id, { name: plan.name, game: plan.game,
          maxPlayers: plan.maxPlayers, prize: plan.prize || null, channelId: ch.id,
          createdBy: invoker.id, startsAt: plan.startsAt || null, rules: plan.rules || null });
        const tour = repos().tournaments.get(id);
        const msg = ch.send ? await ch.send(require('./tournaments').card(guild.id, tour)).catch(() => null) : null;
        if (msg) repos().tournaments.update(id, { message_id: msg.id });
        return '🏆 تم إنشاء بطولة «' + plan.name + '» في #' + ch.name + ' والتسجيل مفتوح من البطاقة هناك.';
      }
      case 'poll_create': {
        const ch = channel || guild.channels?.cache?.get(plan.currentChannelId);
        if (!ch?.send) return '⚠️ ما لقيت قناة لنشر الاستطلاع.';
        const id = repos().polls.create({ guildId: guild.id, channelId: ch.id, question: plan.question,
          options: plan.options, multiple: false, anonymous: false, roleId: null, endsAt: null, authorId: invoker.id });
        const poll = repos().polls.get(id);
        const msg = await ch.send(require('./polls').render(guild.id, poll));
        if (msg?.id) repos().polls.setMessage(id, msg.id);
        return '📊 تم نشر الاستطلاع في #' + ch.name + ' — النتائج حية على الأزرار.';
      }
      case 'reminder_add': {
        const s = settingsRepo().get(guild.id);
        const list = [...(s.aiAdmin?.reminders || []), { text: plan.text, at: plan.at, by: invoker.id }].slice(-50);
        settingsRepo().set(guild.id, 'aiAdmin.reminders', list);
        return '⏰ تمام، ح أذكّر الإدارة <t:' + Math.floor(plan.at / 1000) + ':R>: ' + plan.text;
      }
      case 'announce_schedule': {
        if (!channel) return '⚠️ القناة ما عادت موجودة.';
        const s = settingsRepo().get(guild.id);
        const list = [...(s.aiAdmin?.announcements || []),
          { channelId: channel.id, text: plan.text, at: plan.at, repeat: plan.repeat || null, by: invoker.id }].slice(-50);
        settingsRepo().set(guild.id, 'aiAdmin.announcements', list);
        return '🗓️ تم جدولة المنشور في #' + channel.name + ' <t:' + Math.floor(plan.at / 1000) + ':F>'
          + (plan.repeat === 'daily' ? ' ويتكرر يوميًا' : '') + '.';
      }
      case 'announce_publish': {
        if (!channel?.send) return '⚠️ القناة ما عادت موجودة.';
        await channel.send({ content: clip(plan.text), allowedMentions: { parse: [] } });
        return '📣 تم نشر الإعلان في #' + channel.name + '.';
      }
      case 'backup_create': {
        const r = await repos().backup.createBackup(guild.id, invoker.id);
        return '💾 تم إنشاء نسخة احتياطية (' + String(r.jsonFile).split('/').pop() + ') ومحفوظة في قاعدة البيانات أيضًا.';
      }
      case 'backup_restore': {
        const latest = repos().backup.list(guild.id)[0];
        if (!latest) return '⚠️ ما في نسخ احتياطية محفوظة لهذا السيرفر.';
        const data = repos().backup.readFile(latest.file);
        if (!data) return '⚠️ ما قدرت أقرأ أحدث نسخة (' + latest.file + ').';
        const n = repos().backup.importGuild(guild.id, data, {});
        return '♻️ تمت استعادة النسخة ' + latest.file + ' (' + n + ' سجل).';
      }
      case 'report_hour': {
        settingsRepo().set(guild.id, 'aiAdmin.report.hour', plan.hour);
        return '🌅 وقت التقرير الصباحي صار الساعة ' + plan.hour + ':00.';
      }

      case 'goal_add': {
        const s = settingsRepo().get(guild.id);
        const goals = [...goalsOf(s), { text: plan.text, target: plan.target, current: 0 }].slice(-20);
        settingsRepo().set(guild.id, 'aiAdmin.goals', goals);
        return '🎯 تمت إضافة الهدف.\n' + goalsText(guild);
      }
      case 'goal_progress': {
        const s = settingsRepo().get(guild.id);
        const goals = goalsOf(s).map((g) => ({ ...g }));
        if (!goals[plan.index]) return '⚠️ ما في هدف برقم ' + (plan.index + 1) + '.';
        goals[plan.index].current = plan.current;
        settingsRepo().set(guild.id, 'aiAdmin.goals', goals);
        return '🎯 تم تحديث التقدم.\n' + goalsText(guild);
      }
      case 'goal_delete': {
        const s = settingsRepo().get(guild.id);
        const goals = goalsOf(s).filter((_, i) => i !== plan.index);
        settingsRepo().set(guild.id, 'aiAdmin.goals', goals);
        return '🗑️ تم حذف الهدف.\n' + goalsText(guild);
      }
      case 'discord_event_create': {
        if (!guild.scheduledEvents?.create) return '⚠️ إنشاء أحداث Discord غير متاح هنا.';
        if (!botCan(guild, PermissionFlagsBits.ManageEvents)) return '⛔ البوت ما عنده صلاحية إدارة الأحداث.';
        const ev = await guild.scheduledEvents.create({
          name: String(plan.name).slice(0, 100),
          scheduledStartTime: new Date(plan.at),
          scheduledEndTime: new Date(plan.at + 2 * 3600_000),
          privacyLevel: 2, // GuildOnly
          entityType: plan.voiceChannelId ? 2 : 3, // Voice | External
          ...(plan.voiceChannelId ? { channel: plan.voiceChannelId } : { entityMetadata: { location: guild.name } }),
          description: 'فعالية أنشأها مساعد الإدارة بطلب الإدارة',
          reason,
        });
        return '📅 تم إنشاء حدث Discord المجدول «' + ev.name + '» يبدأ <t:' + Math.floor(plan.at / 1000) + ':F>.';
      }
      default: return '⚠️ تعديل غير معروف.';
    }
  } catch (e) {
    logger.warn('[aiadmin] server edit failed: ' + e.message);
    return '😅 فشل التعديل: ' + String(e.message).slice(0, 140);
  }
}

/* ---------------- extra staff tools (report, alerts, search, inactive) ---------------- */

const alertSeen = new Map(); // guild:kind -> ts (dedupe)
async function alertStaff(guild, text, kind = 'alert') {
  try {
    const s = settingsRepo().get(guild.id);
    if (s.aiAdmin?.enabled === false || s.aiAdmin?.alerts?.enabled === false) return false;
    // Per-type dashboard switches: kind is 'raid' | 'spam:<uid>' |
    // 'suspicious:<uid>' | 'alt:<uid>' | 'alt+suspicious:<uid>' (mixed join
    // signals alert when ANY of their types is still enabled).
    const types = String(kind).split(':')[0].split('+')
      .filter((x) => ['raid', 'spam', 'suspicious', 'alt'].includes(x));
    if (types.length && !types.some((x) => s.aiAdmin?.alerts?.[x] !== false)) return false;
    const key = guild.id + ':' + kind;
    if (Date.now() - (alertSeen.get(key) || 0) < 10 * 60_000) return false;
    alertSeen.set(key, Date.now());
    const ch = require('./aiadmin').findChannel(guild, s);
    if (!ch?.send) return false;
    await ch.send({ content: clip('🚨 ' + text), allowedMentions: { parse: [] } });
    return true;
  } catch (e) { logger.debug('[aiadmin] alertStaff failed: ' + e.message); return false; }
}

/** Daily staff report from real data (last 24h). Also posted each morning by tick(). */
async function buildDailyReport(guild, now = new Date()) {
  const g = guild.id;
  const since = now.getTime() - 864e5;
  const members = memberList(guild);
  const newMembers = members.filter((m) => !m.user?.bot && m.joinedTimestamp >= since);
  let warns = 0; let cases = [];
  try {
    warns = repos().moderation.recentWarns(g, 100).filter((w) => w.created_at >= since).length;
    cases = repos().moderation.recentCases(g, 50).filter((c) => c.created_at >= since);
  } catch { /* optional */ }
  let ticketsOpen = 0;
  try { ticketsOpen = repos().tickets.stats(g)?.open ?? 0; } catch { /* optional */ }
  let pendingReports = 0;
  try { pendingReports = repos().moderation.listReports(g, 'pending').length; } catch { /* optional */ }
  const yesterday = new Date(now.getTime() - 864e5).toISOString().slice(0, 10);
  let top = [];
  try { top = repos().stats.topActive(g, yesterday, 5); } catch { /* optional */ }
  // Most active channels today: bounded fetch (<=10 text channels x 50 messages).
  const chanCounts = [];
  for (const ch of channelList(guild).filter((c) => c.type === ChannelType.GuildText && c.messages?.fetch).slice(0, 10)) {
    try {
      const fetched = await ch.messages.fetch({ limit: 50 });
      const n = [...(fetched?.values?.() || [])].filter((m) => (m.createdTimestamp || 0) >= since).length;
      if (n) chanCounts.push({ name: ch.name, n });
    } catch { /* no access */ }
  }
  chanCounts.sort((a, b) => b.n - a.n);
  const problems = [];
  if (pendingReports) problems.push(pendingReports + ' بلاغ بانتظار المراجعة');
  if (ticketsOpen >= 5) problems.push(ticketsOpen + ' تذكرة مفتوحة (تراكم)');
  if (warns >= 5) problems.push(warns + ' تحذير في آخر 24 ساعة');
  return clip('🌅 **تقرير الإدارة اليومي — ' + guild.name + '**\n'
    + '• أعضاء جدد (24 ساعة): **' + newMembers.length + '**'
    + (newMembers.length ? ' (' + listNames(newMembers, 8) + ')' : '') + '\n'
    + '• تحذيرات: ' + warns + ' | حالات إشراف: ' + cases.length + '\n'
    + '• تذاكر مفتوحة: **' + ticketsOpen + '** | بلاغات معلقة: ' + pendingReports + '\n'
    + '• أنشط الأعضاء: ' + (top.length ? top.map((r) => '<@' + r.user_id + '> (' + (r.msgs || 0) + ' رسالة)').join('، ') : 'لا نشاط مسجل') + '\n'
    + '• أنشط القنوات: ' + (chanCounts.length ? chanCounts.slice(0, 3).map((c) => '#' + c.name + ' (' + c.n + ')').join('، ') : 'لا رسائل اليوم') + '\n'
    + '• مشاكل تحتاج نظركم: ' + (problems.length ? problems.join('؛ ') : 'لا شيء عاجل ✅')
    + (aiCfg(g).report?.showGoals !== false && goalsOf(settingsRepo().get(g)).length ? '\n' + goalsText(guild) : ''));
}

/** Inactive members + activation suggestions. Suggestion only — never kicks/deletes. */
function infoInactive(guild, days) {
  const s = settingsRepo().get(guild.id);
  if (s.aiAdmin?.inactive?.enabled === false) {
    return '⛔ كشف الأعضاء الخاملين مقفل من إعدادات مساعد الإدارة في لوحة التحكم. فعّله من هناك لو عايز تستخدمه.';
  }
  const d = Math.min(365, Math.max(1, days || s.inactive?.days || 30));
  const since = Date.now() - d * 864e5;
  let rows = new Map();
  try { rows = new Map(repos().members.inactiveSince(guild.id, since).map((r) => [r.user_id, r])); } catch { /* optional */ }
  const list = memberList(guild).filter((m) => !m.user?.bot
    && (rows.has(m.id) || !rows.get(m.id)?.last_active)
    && (!m.joinedTimestamp || m.joinedTimestamp < since)
    && (rows.has(m.id) || (() => { try { return !repos().members.get(guild.id, m.id).last_active; } catch { return false; } })()));
  if (!list.length) return '💤 ما في أعضاء خاملين منذ ' + d + ' يوم. السيرفر صاحي ✅';
  return clip('💤 أعضاء خاملون منذ ' + d + '+ يوم (**' + list.length + '**):\n'
    + list.slice(0, 25).map((m) => '• ' + nameOf(m)
      + (rows.get(m.id)?.last_active ? ' — آخر نشاط <t:' + Math.floor(rows.get(m.id).last_active / 1000) + ':R>' : ' — ما سجل نشاط')).join('\n')
    + (list.length > 25 ? '\n…و' + (list.length - 25) + ' آخرين' : '')
    + '\n💡 اقتراحات تنشيط (بدون أي حذف/طرد تلقائي): بطولة أو فعالية قريبة، منشن رتبة ألعابهم، أو رتبة «غير نشط» عبر /inactive mark لو مضبوطة، وتنظيف رتب الألعاب ممن تركها.');
}

/** Search recent messages across channels the bot AND the asker can view. Bounded. */
async function searchMessages(guild, query, { invoker } = {}) {
  const refusal = toolGate(guild.id, 'search');
  if (refusal) return refusal;
  const q = norm(query);
  if (!q) return '⚠️ ابحث عن إيش؟ اكتب الكلمة بين «».';
  const messageLimit = clampLimit(aiCfg(guild.id).tools?.search?.messageLimit);
  const botMember = guild.members?.me;
  const canView = (ch, who) => {
    if (!who || !ch.permissionsFor) return true;
    const p = ch.permissionsFor(who);
    return !p?.has || p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
  };
  const channels = channelList(guild)
    .filter((c) => c.type === ChannelType.GuildText && c.messages?.fetch && canView(c, botMember)
      && (!invoker || perms.hasLevel(invoker, 'admin') || canView(c, invoker)))
    .slice(0, 15);
  const hits = [];
  for (const ch of channels) {
    try {
      const fetched = await ch.messages.fetch({ limit: messageLimit });
      for (const m of fetched?.values?.() || []) {
        if (m.content && norm(m.content).includes(q)) hits.push({ ch, m });
      }
    } catch { /* no access */ }
    if (hits.length >= 30) break;
  }
  if (!hits.length) return '🔍 ما لقيت «' + query + '» في آخر رسائل ' + channels.length + ' قناة أقدر أشوفها.';
  hits.sort((a, b) => (b.m.createdTimestamp || 0) - (a.m.createdTimestamp || 0));
  return clip('🔍 لقيت «' + query + '» (' + hits.length + ' نتيجة، الأحدث أولًا):\n'
    + hits.slice(0, 10).map(({ ch, m }) => '• #' + ch.name + ' <t:' + Math.floor((m.createdTimestamp || 0) / 1000) + ':d> **'
      + (m.member?.displayName || m.author?.username || 'عضو') + '**: ' + clip(String(m.content).replace(/\s+/g, ' '), 180)).join('\n'));
}

/** Fetch recent messages for summarization (same visibility rules as readChannel). */
async function fetchForSummary(guild, channel, invoker, limit = 50) {
  if (!channel?.messages?.fetch) return { error: '⚠️ ما أقدر أقرأ رسائل هذه القناة.' };
  const canView = (who) => {
    if (!who || !channel.permissionsFor) return true;
    const p = channel.permissionsFor(who);
    return !p?.has || p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
  };
  if (!canView(guild.members?.me)) return { error: '⛔ قناة #' + channel.name + ' مخفية عن البوت.' };
  if (invoker && !perms.hasLevel(invoker, 'admin') && !canView(invoker)) {
    return { error: '⛔ قناة #' + channel.name + ' ما تقدر تشوفها بصلاحياتك.' };
  }
  const fetched = await channel.messages.fetch({ limit: clampLimit(limit) }).catch(() => null);
  const msgs = [...(fetched?.values?.() || [])]
    .filter((m) => m.content && !m.author?.bot)
    .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));
  return { msgs };
}

/**
 * Scheduler tick (every minute): morning report once/day at the configured hour,
 * plus due staff reminders and scheduled announcements from settings.
 */
async function tick(client, now = new Date()) {
  for (const guild of client.guilds?.cache?.values() || []) {
    try {
      const s = settingsRepo().get(guild.id);
      if (s.aiAdmin?.enabled === false) continue;
      const adminCh = require('./aiadmin').findChannel(guild, s);
      // morning report at the configured time on the configured weekdays
      // (days missing = every day, [] = never; minute missing = :00)
      const rep = s.aiAdmin?.report || {};
      const today = now.toISOString().slice(0, 10);
      const atOrAfter = (hour, minute) => now.getHours() * 60 + now.getMinutes() >= (hour ?? 9) * 60 + (minute ?? 0);
      const reportDays = Array.isArray(rep.days) ? rep.days : [0, 1, 2, 3, 4, 5, 6];
      if (rep.enabled !== false && adminCh?.send && reportDays.includes(now.getDay())
        && atOrAfter(rep.hour, rep.minute) && rep.lastDay !== today) {
        await adminCh.send({ content: await buildDailyReport(guild, now), allowedMentions: { parse: [] } });
        settingsRepo().set(guild.id, 'aiAdmin.report.lastDay', today);
      }
      // weekly health analysis on its own configured day/time (default Fri 09:00)
      const health = s.aiAdmin?.health || {};
      const week = now.getFullYear() + '-W' + Math.ceil(((now - new Date(now.getFullYear(), 0, 1)) / 864e5 + 1) / 7);
      if (health.enabled !== false && adminCh?.send && now.getDay() === (health.day ?? 5)
        && atOrAfter(health.hour, health.minute) && health.lastWeek !== week) {
        await adminCh.send({ content: await healthReport(guild), allowedMentions: { parse: [] } });
        settingsRepo().set(guild.id, 'aiAdmin.health.lastWeek', week);
      }
      // due reminders + announcements (paused, not dropped, while the
      // dashboard scheduling switch is off)
      if (s.aiAdmin?.tools?.scheduling === false) continue;
      const due = (arr) => (arr || []).filter((x) => x.at <= now.getTime());
      const reminders = due(s.aiAdmin?.reminders);
      if (reminders.length && adminCh?.send) {
        for (const r of reminders) {
          await adminCh.send({ content: '⏰ **تذكير للإدارة:** ' + clip(r.text, 500), allowedMentions: { parse: [] } });
        }
        settingsRepo().set(guild.id, 'aiAdmin.reminders',
          (s.aiAdmin.reminders || []).filter((x) => x.at > now.getTime()));
      }
      const anns = due(s.aiAdmin?.announcements);
      if (anns.length) {
        const keep = [];
        for (const a of s.aiAdmin.announcements || []) {
          if (a.at > now.getTime()) { keep.push(a); continue; }
          const ch = guild.channels?.cache?.get(a.channelId);
          if (ch?.send) await ch.send({ content: clip(a.text), allowedMentions: { parse: [] } }).catch(() => {});
          if (a.repeat === 'daily') keep.push({ ...a, at: a.at + 864e5 });
        }
        settingsRepo().set(guild.id, 'aiAdmin.announcements', keep);
      }
    } catch (e) { logger.warn('[aiadmin] tick failed guild=' + guild.id + ': ' + e.message); }
  }
}

/* ---------------- health, goals, alt detection ---------------- */

/** Server health analysis with concrete suggestions (weekly post + on demand). */
async function healthReport(guild) {
  const s = settingsRepo().get(guild.id);
  const members = memberList(guild).filter((m) => !m.user?.bot);
  const since30 = Date.now() - 30 * 864e5;
  let inactive = 0;
  try {
    const rows = new Map(repos().members.inactiveSince(guild.id, since30).map((r) => [r.user_id, r]));
    inactive = members.filter((m) => rows.has(m.id) && (!m.joinedTimestamp || m.joinedTimestamp < since30)).length;
  } catch { /* optional */ }
  const emptyRoles = roleList(guild).filter((r) => r.id !== guild.id && !r.managed && roleMembers(guild, r).length === 0);
  let warns7 = 0; let ticketsOpen = 0;
  try {
    warns7 = repos().moderation.recentWarns(guild.id, 100).filter((w) => w.created_at >= Date.now() - 7 * 864e5).length;
    ticketsOpen = repos().tickets.stats(guild.id)?.open ?? 0;
  } catch { /* optional */ }
  const deadChannels = [];
  for (const ch of channelList(guild).filter((c) => c.type === ChannelType.GuildText && c.messages?.fetch).slice(0, 12)) {
    try {
      const fetched = await ch.messages.fetch({ limit: 1 });
      const last = [...(fetched?.values?.() || [])][0];
      if (!last || (last.createdTimestamp || 0) < Date.now() - 14 * 864e5) deadChannels.push(ch.name);
    } catch { /* no access */ }
  }
  const offSystems = [['الترحيب', s.welcome?.enabled], ['الحماية', s.automod?.enabled],
    ['الرقابة الذكية', s.aimod?.enabled], ['المستويات', s.leveling?.enabled], ['التذاكر', s.tickets?.enabled]]
    .filter(([, v]) => v === false).map(([n]) => n);
  const suggestions = [];
  if (members.length && inactive / members.length > 0.4) suggestions.push('نسبة الخاملين عالية (' + inactive + '/' + members.length + '): فعالية/بطولة قريبة ومنشن رتب الألعاب');
  if (emptyRoles.length) suggestions.push('رتب فارغة بلا أعضاء (' + emptyRoles.map((r) => r.name).slice(0, 5).join('، ') + '): احذفها أو ادمجها لتنظيف القائمة');
  if (deadChannels.length) suggestions.push('قنوات صامتة 14+ يوم (' + deadChannels.slice(0, 5).map((n) => '#' + n).join('، ') + '): ادمجها أو أرشفها');
  if (warns7 >= 5) suggestions.push('تحذيرات كثيرة هذا الأسبوع (' + warns7 + '): راجع القوانين وإعدادات الرقابة');
  if (ticketsOpen >= 5) suggestions.push('تذاكر مفتوحة متراكمة (' + ticketsOpen + '): وزّعها على الإدارة');
  if (offSystems.length) suggestions.push('أنظمة مطفية: ' + offSystems.join('، ') + ' — فعّل ما تحتاجه منها');
  if (!suggestions.length) suggestions.push('السيرفر صحي ✅ استمر على البطولات والمحتوى الأسبوعي');
  return clip('🩺 **تحليل صحة ' + guild.name + '**\n'
    + '• أعضاء: ' + (guild.memberCount ?? members.length) + ' | خاملون 30+ يوم: ' + inactive + '\n'
    + '• تحذيرات آخر 7 أيام: ' + warns7 + ' | تذاكر مفتوحة: ' + ticketsOpen + '\n'
    + '• رتب فارغة: ' + emptyRoles.length + ' | قنوات صامتة: ' + deadChannels.length + '\n'
    + '💡 اقتراحات:\n' + suggestions.map((x) => '• ' + x).join('\n'));
}

function goalsOf(s) { return Array.isArray(s.aiAdmin?.goals) ? s.aiAdmin.goals : []; }
function goalsText(guild, s) {
  const goals = goalsOf(s || settingsRepo().get(guild.id));
  if (!goals.length) return '🎯 ما في أهداف مسجلة. ضيف هدف مثل: «ضيف هدف: نوصل 100 عضو» ثم حدّث تقدمه: «تقدم الهدف 40».';
  return clip('🎯 **أهداف ' + guild.name + '**\n' + goals.map((g, i) => {
    const pct = g.target ? Math.min(100, Math.round((g.current / g.target) * 100)) : 0;
    const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
    return (i + 1) + '. ' + g.text + '\n   `' + bar + '` ' + pct + '% (' + g.current + '/' + g.target + ')';
  }).join('\n'));
}

/**
 * Suspicious alt heuristics on join — ALERT ONLY, never a punishment:
 * brand-new account, same avatar as an existing member, or a near-identical
 * username to an existing member / recently warned member.
 */
function altSignals(guild, member, { newAccountDays = 1 } = {}) {
  const signals = [];
  const ageMs = Date.now() - (member.user?.createdTimestamp || Date.now());
  if (ageMs < newAccountDays * 864e5) {
    signals.push(newAccountDays <= 1 ? 'حساب عمره أقل من يوم' : 'حساب عمره أقل من ' + newAccountDays + ' أيام');
  }
  const normName = (n) => norm(n).replace(/[^a-z0-9؀-ۿ]/g, '');
  const mine = normName(member.user?.username);
  for (const m of memberList(guild)) {
    if (m.id === member.id || m.user?.bot) continue;
    if (member.user?.avatar && m.user?.avatar && member.user.avatar === m.user.avatar) {
      signals.push('نفس صورة العضو ' + nameOf(m));
    }
    const other = normName(m.user?.username);
    if (mine && other && mine !== other && (mine.startsWith(other) || other.startsWith(mine))
      && Math.min(mine.length, other.length) >= 4) {
      signals.push('اسم قريب جدًا من العضو ' + nameOf(m));
    }
    if (signals.length >= 3) break;
  }
  return signals;
}

/**
 * Dashboard-controlled suspicious/alt join detection. Returns
 * { signals, kind } when staff should be alerted, else null. ALERT ONLY.
 * Sensitivity: high = any single signal (new account < 7 days counts);
 * normal = today's behaviour (>= 2 signals, or same avatar alone);
 * low = >= 2 signals including an alt signal (avatar/name match).
 * kind feeds the per-type alert switches: 'alt', 'suspicious', or both.
 */
function suspicionAlert(guild, member, settingsObj) {
  const cfg = aiCfg(guild.id, settingsObj).suspicion || {};
  if (cfg.enabled === false) return null;
  const sensitivity = ['low', 'normal', 'high'].includes(cfg.sensitivity) ? cfg.sensitivity : 'normal';
  const signals = altSignals(guild, member, { newAccountDays: sensitivity === 'high' ? 7 : 1 });
  if (!signals.length) return null;
  const alt = signals.filter((x) => x.includes('نفس صورة') || x.includes('اسم قريب'));
  const suspicious = signals.filter((x) => x.includes('حساب عمره'));
  const sameAvatar = signals.some((x) => x.includes('نفس صورة'));
  const fire = sensitivity === 'high' ? signals.length >= 1
    : sensitivity === 'low' ? signals.length >= 2 && alt.length >= 1
      : signals.length >= 2 || sameAvatar;
  if (!fire) return null;
  const kind = [alt.length ? 'alt' : null, suspicious.length ? 'suspicious' : null].filter(Boolean).join('+') || 'suspicious';
  return { signals, kind };
}

module.exports = {
  parseInfo, runInfo, parseEdit, executeEdit, looksServerish, serverSummary,
  resolveChannel, resolveTextChannel, resolveCategory, resolveRoleAny, resolveMember,
  roleMembers, readChannel, SETTING_TOGGLES, PERM_NAMES,
  parseExtraInfo, buildDailyReport, infoInactive, searchMessages, fetchForSummary,
  alertStaff, tick, healthReport, goalsText, goalsOf, altSignals, suspicionAlert, parseWhen,
  toolGate, aiCfg, clampLimit,
  ensureMembers, infoServer, infoRoles, infoRoleMembers, infoChannels,
  infoMember, infoTop, infoWarns, infoTickets, infoTournaments, infoSettings,
};
