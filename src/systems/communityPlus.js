'use strict';
/**
 * ZMN community pack: reaction roles, daily adhkar, server analytics,
 * server-structure templates (snapshot/restore of THIS guild, unlike the
 * ready-made templates in systems/templates.js), role restore on rejoin,
 * and an embed builder with saved embeds.
 *
 * Tables (migration owned by the integrator):
 *   zmn_reaction_roles(id, guild_id, channel_id, message_id, emoji, role_id, created_at)
 *   zmn_role_snapshots(guild_id, user_id, roles, left_at)            PK(guild_id, user_id)
 *   zmn_server_templates(id, guild_id, name, data, created_by, created_at)
 *   zmn_embeds(id, guild_id, name, data, channel_id, message_id, updated_at)
 *   zmn_adhkar_log(guild_id, day)                                    PK(guild_id, day)
 *
 * Settings (defaults exported below for config/defaults.js; until merged
 * there, every feature is ON unless explicitly set to false, matching the
 * ori.js convention):
 *   s.reactionRoles{enabled}  s.adhkar{enabled,channelId,hour,timezone}
 *   s.analytics{enabled}      s.serverTemplates{enabled}
 *   s.roleRestore{enabled,days}  s.embedBuilder{enabled}
 */
const { ChannelType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { one, all, run, now, parse } = require('../db/repositories/_base');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { isUrl } = require('../utils/helpers');
const { UserError } = require('../utils/errors');

const DEFAULTS = {
  reactionRoles: { enabled: true },
  adhkar: { enabled: true, channelId: null, hour: 7, timezone: 'Europe/Berlin' },
  analytics: { enabled: true },
  serverTemplates: { enabled: true },
  roleRestore: { enabled: true, days: 30 },
  embedBuilder: { enabled: true },
};
const cfg = (guildId, key) => ({ ...DEFAULTS[key], ...(settings.get(guildId)[key] || {}) });
const enabled = (guildId, key) => cfg(guildId, key).enabled !== false;

// ============================ reaction roles ============================
/** Canonical emoji key stored in DB: custom emoji -> its id, unicode -> itself. */
function emojiKey(input) {
  const s = String(input || '').trim();
  const m = s.match(/^<a?:\w+:(\d+)>$/);
  return m ? m[1] : s;
}
/** Pure: parse "🎮 <@&123> | 🔥 <@&456>" (separators | , or newline) into pairs. */
function parseReactionPairs(text) {
  const pairs = []; const seen = new Set();
  for (const m of String(text || '').matchAll(/(\S+)\s*<@&(\d+)>/g)) {
    const key = emojiKey(m[1]);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    pairs.push({ emoji: m[1], emojiKey: key, roleId: m[2] });
    if (pairs.length >= 20) break; // Discord reaction cap per message
  }
  return pairs;
}

/**
 * Post a reaction-role panel and persist its pairs.
 * pairs: [{emoji, roleId, label?}]. Unusable roles (missing, @everyone,
 * managed, at/above the bot) are skipped and reported, never fatal.
 * Returns {message, saved:[{emoji,roleId}], skipped:[{emoji,roleId,reason}]}.
 */
async function createPanel(guild, channel, title, pairs) {
  if (!enabled(guild.id, 'reactionRoles')) throw new UserError('zmn.reactionRolesOff');
  const me = guild.members.me;
  const saved = []; const skipped = []; const seen = new Set();
  for (const p of pairs || []) {
    const key = emojiKey(p?.emoji);
    const role = p?.roleId && guild.roles.cache.get(String(p.roleId));
    if (!key || seen.has(key)) { skipped.push({ ...p, reason: 'duplicateEmoji' }); continue; }
    if (!role) { skipped.push({ ...p, reason: 'roleNotFound' }); continue; }
    if (role.id === guild.id || role.managed) { skipped.push({ ...p, reason: 'roleManaged' }); continue; }
    if (me && role.position >= me.roles.highest.position) { skipped.push({ ...p, reason: 'hierarchy' }); continue; }
    seen.add(key);
    saved.push({ emoji: String(p.emoji), emojiKey: key, roleId: role.id, label: p.label || role.name });
  }
  if (!saved.length) throw new UserError('zmn.reactionRolesNoPairs');
  const e = embeds.base(guild.id)
    .setTitle(String(title || 'اختر رتبك').slice(0, 256))
    .setDescription(saved.map((p) => `${p.emoji} — <@&${p.roleId}>`).join('\n').slice(0, 4096))
    .setFooter({ text: 'اضغط على الريأكشن لأخذ الرتبة، وشيله لإزالتها' });
  const message = await channel.send({ embeds: [e], allowedMentions: { parse: [] } });
  for (const p of saved) {
    run('INSERT INTO zmn_reaction_roles (guild_id, channel_id, message_id, emoji, role_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      guild.id, channel.id, message.id, p.emojiKey, p.roleId, now());
    await message.react(p.emoji).catch((err) => logger.warn('[reactionRoles] react', guild.id, err.message));
  }
  return { message, saved, skipped };
}

/** Panels of a guild, grouped by message: [{messageId, channelId, createdAt, pairs:[{id,emoji,roleId}]}]. */
function listPanels(guildId) {
  const rows = all('SELECT * FROM zmn_reaction_roles WHERE guild_id = ? ORDER BY created_at, id', guildId);
  const byMsg = new Map();
  for (const r of rows) {
    if (!byMsg.has(r.message_id)) byMsg.set(r.message_id, { messageId: r.message_id, channelId: r.channel_id, createdAt: r.created_at, pairs: [] });
    byMsg.get(r.message_id).pairs.push({ id: r.id, emoji: r.emoji, roleId: r.role_id });
  }
  return [...byMsg.values()];
}
/** Delete a panel's rows (the Discord message itself is left to the caller). Returns rows removed. */
function removePanel(guildId, messageId) {
  return run('DELETE FROM zmn_reaction_roles WHERE guild_id = ? AND message_id = ?', guildId, String(messageId)).changes;
}

/**
 * Reaction add/remove on a panel message -> grant/revoke the role.
 * Wire to messageReactionAdd (added=true) and messageReactionRemove (added=false);
 * partials must be fetched by the event first (as messageReactionAdd.js does).
 * Returns {ok, action:'add'|'remove', roleId} or null when not a panel reaction.
 */
async function onReaction(reaction, user, added) {
  const message = reaction?.message;
  const guild = message?.guild;
  if (!guild || !user || user.bot) return null;
  if (!enabled(guild.id, 'reactionRoles')) return null;
  const key = reaction.emoji?.id || reaction.emoji?.name;
  if (!key) return null;
  const row = one('SELECT * FROM zmn_reaction_roles WHERE guild_id = ? AND message_id = ? AND emoji = ?', guild.id, message.id, key);
  if (!row) return null;
  const role = guild.roles.cache.get(row.role_id);
  if (!role || role.managed) return null;
  const me = guild.members.me;
  if (me && role.position >= me.roles.highest.position) { logger.warn('[reactionRoles] role above bot', guild.id, role.id); return null; }
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return null;
  try {
    if (added && !member.roles.cache.has(role.id)) await member.roles.add(role.id, 'NEXORA reaction role');
    if (!added && member.roles.cache.has(role.id)) await member.roles.remove(role.id, 'NEXORA reaction role');
  } catch (err) { logger.warn('[reactionRoles] toggle', guild.id, err.message); return null; }
  return { ok: true, action: added ? 'add' : 'remove', roleId: role.id };
}

// ============================ adhkar ============================
/** Short, well-known adhkar and verses. type: 'dhikr' | 'ayah'. */
const ADHKAR = [
  { text: 'سبحان الله وبحمده، سبحان الله العظيم', source: 'متفق عليه', type: 'dhikr' },
  { text: 'لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير', source: 'متفق عليه', type: 'dhikr' },
  { text: 'أستغفر الله العظيم الذي لا إله إلا هو الحي القيوم وأتوب إليه', source: 'رواه أبو داود والترمذي', type: 'dhikr' },
  { text: 'اللهم صلِّ وسلِّم وبارك على نبينا محمد', source: 'ذكر', type: 'dhikr' },
  { text: 'لا حول ولا قوة إلا بالله', source: 'كنز من كنوز الجنة — متفق عليه', type: 'dhikr' },
  { text: 'حسبنا الله ونعم الوكيل', source: 'آل عمران ١٧٣', type: 'ayah' },
  { text: 'رضيت بالله ربًا، وبالإسلام دينًا، وبمحمد ﷺ نبيًا', source: 'رواه أبو داود', type: 'dhikr' },
  { text: 'بسم الله الذي لا يضر مع اسمه شيء في الأرض ولا في السماء وهو السميع العليم', source: 'رواه أبو داود والترمذي', type: 'dhikr' },
  { text: 'اللهم إني أسألك علمًا نافعًا، ورزقًا طيبًا، وعملًا متقبلًا', source: 'رواه ابن ماجه', type: 'dhikr' },
  { text: 'يا حي يا قيوم برحمتك أستغيث، أصلح لي شأني كله ولا تكلني إلى نفسي طرفة عين', source: 'رواه الحاكم', type: 'dhikr' },
  { text: '﴿رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ﴾', source: 'البقرة ٢٠١', type: 'ayah' },
  { text: '﴿إِنَّ مَعَ الْعُسْرِ يُسْرًا﴾', source: 'الشرح ٦', type: 'ayah' },
  { text: '﴿أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ﴾', source: 'الرعد ٢٨', type: 'ayah' },
  { text: '﴿فَاذْكُرُونِي أَذْكُرْكُمْ وَاشْكُرُوا لِي وَلَا تَكْفُرُونِ﴾', source: 'البقرة ١٥٢', type: 'ayah' },
  { text: '﴿وَقُل رَّبِّ زِدْنِي عِلْمًا﴾', source: 'طه ١١٤', type: 'ayah' },
  { text: '﴿إِنَّ اللَّهَ مَعَ الصَّابِرِينَ﴾', source: 'البقرة ١٥٣', type: 'ayah' },
  { text: '﴿وَمَن يَتَّقِ اللَّهَ يَجْعَل لَّهُ مَخْرَجًا * وَيَرْزُقْهُ مِنْ حَيْثُ لَا يَحْتَسِبُ﴾', source: 'الطلاق ٢-٣', type: 'ayah' },
  { text: 'سبحان الله، والحمد لله، ولا إله إلا الله، والله أكبر', source: 'رواه مسلم', type: 'dhikr' },
  { text: 'اللهم إني أعوذ بك من الهم والحزن، والعجز والكسل، والبخل والجبن، وضَلَع الدين وغلبة الرجال', source: 'متفق عليه', type: 'dhikr' },
  { text: 'يا مقلب القلوب ثبِّت قلبي على دينك', source: 'رواه الترمذي', type: 'dhikr' },
  { text: 'اللهم إنك عفو تحب العفو فاعفُ عني', source: 'رواه الترمذي', type: 'dhikr' },
  { text: '﴿رَبَّنَا آتِنَا مِن لَّدُنكَ رَحْمَةً وَهَيِّئْ لَنَا مِنْ أَمْرِنَا رَشَدًا﴾', source: 'الكهف ١٠', type: 'ayah' },
  { text: '﴿لَّا إِلَٰهَ إِلَّا أَنتَ سُبْحَانَكَ إِنِّي كُنتُ مِنَ الظَّالِمِينَ﴾', source: 'الأنبياء ٨٧', type: 'ayah' },
  { text: 'الحمد لله حمدًا كثيرًا طيبًا مباركًا فيه', source: 'رواه البخاري', type: 'dhikr' },
  { text: 'أعوذ بكلمات الله التامات من شر ما خلق', source: 'رواه مسلم', type: 'dhikr' },
  { text: 'بسم الله توكلت على الله، ولا حول ولا قوة إلا بالله', source: 'رواه أبو داود والترمذي', type: 'dhikr' },
];

/** Pure, deterministic pick by UTC day. Accepts Date | timestamp | 'YYYY-MM-DD'. */
function dailyDhikr(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const ts = Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
  const dayNum = Math.floor(ts / 864e5);
  const index = ((dayNum % ADHKAR.length) + ADHKAR.length) % ADHKAR.length;
  return { ...ADHKAR[index], index, day: new Date(ts).toISOString().slice(0, 10) };
}
function adhkarEmbed(guildId, date = new Date()) {
  const d = dailyDhikr(date);
  return embeds.base(guildId)
    .setTitle(d.type === 'ayah' ? '📖 آية اليوم' : '🤲 ذكر اليوم')
    .setDescription(`**${d.text}**`)
    .setFooter({ text: d.source });
}

/** Local {hour, ymd} in a timezone via Intl (same approach as birthdays.js). */
function localParts(ts, timezone) {
  let zone = timezone || DEFAULTS.adhkar.timezone;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = DEFAULTS.adhkar.timezone; }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ts)).map((p) => [p.type, p.value]));
  return { hour: Number(parts.hour) % 24, ymd: `${parts.year}-${parts.month}-${parts.day}` };
}

/**
 * Scheduler tick: once a day at/after s.adhkar.hour (guild timezone) post the
 * day's dhikr to s.adhkar.channelId. zmn_adhkar_log makes it idempotent
 * across restarts/ticks; a failed send releases the claim for a later retry.
 * Returns how many guilds were posted to.
 */
async function tickAdhkar(client, nowDate = new Date()) {
  let sent = 0;
  for (const guild of client.guilds.cache.values()) {
    try {
      const s = cfg(guild.id, 'adhkar');
      if (s.enabled === false || !s.channelId) continue;
      const local = localParts(nowDate.getTime(), s.timezone);
      if (local.hour < (s.hour ?? DEFAULTS.adhkar.hour)) continue;
      const claim = run('INSERT OR IGNORE INTO zmn_adhkar_log (guild_id, day) VALUES (?, ?)', guild.id, local.ymd);
      if (!claim.changes) continue; // already posted today
      const ch = guild.channels.cache.get(s.channelId);
      if (!ch?.isTextBased()) {
        run('DELETE FROM zmn_adhkar_log WHERE guild_id = ? AND day = ?', guild.id, local.ymd);
        logger.warn('[adhkar] channel missing', guild.id);
        continue;
      }
      try {
        await ch.send({ embeds: [adhkarEmbed(guild.id, nowDate)], allowedMentions: { parse: [] } });
        sent++;
      } catch (err) {
        run('DELETE FROM zmn_adhkar_log WHERE guild_id = ? AND day = ?', guild.id, local.ymd);
        logger.warn('[adhkar] send', guild.id, err.message);
      }
    } catch (err) { logger.warn('[adhkar]', guild.id, err.message); }
  }
  return sent;
}

// ============================ analytics ============================
const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const nonNeg = (v) => Math.max(0, Number(v) || 0);

/**
 * Pure server-health score 0-100 with a per-part breakdown.
 * Weights: active-member ratio 30, messages/active 20 (full at 50/week),
 * voice/active 20 (full at 120 min/week), online ratio 15 (full at 50%),
 * support backlog 15 (decays with open tickets+reports per member).
 */
function healthScore(input = {}) {
  const members = nonNeg(input.members);
  const online = Math.min(nonNeg(input.online), members || nonNeg(input.online));
  const active7d = Math.min(nonNeg(input.active7d), members || nonNeg(input.active7d));
  const messages7d = nonNeg(input.messages7d);
  const voiceMinutes7d = nonNeg(input.voiceMinutes7d);
  const openTickets = nonNeg(input.openTickets);
  const openReports = nonNeg(input.openReports);
  const perActive = Math.max(active7d, 1);
  const parts = {
    activity: { points: 30 * clamp01(members ? active7d / members : 0), max: 30 },
    messages: { points: 20 * clamp01(messages7d / perActive / 50), max: 20 },
    voice: { points: 20 * clamp01(voiceMinutes7d / perActive / 120), max: 20 },
    online: { points: 15 * clamp01(members ? (online / members) / 0.5 : 0), max: 15 },
    support: { points: members ? 15 / (1 + ((openTickets + openReports) / members) * 100) : 0, max: 15 },
  };
  for (const p of Object.values(parts)) p.points = Math.round(p.points * 10) / 10;
  const score = members ? Math.min(100, Math.max(0, Math.round(Object.values(parts).reduce((a, p) => a + p.points, 0)))) : 0;
  const grade = score >= 85 ? 'ممتاز' : score >= 70 ? 'جيد' : score >= 50 ? 'متوسط' : score >= 30 ? 'ضعيف' : 'حرج';
  return { score, grade, breakdown: parts, inputs: { members, online, active7d, messages7d, voiceMinutes7d, openTickets, openReports } };
}

/** Collect the last 7 days from activity_daily / members / tickets / reports + live cache. */
function guildAnalytics(guild, nowDate = new Date()) {
  const since = new Date(nowDate.getTime() - 7 * 864e5).toISOString().slice(0, 10);
  const safeOne = (sql, ...p) => { try { return one(sql, ...p) || {}; } catch { return {}; } };
  const act = safeOne('SELECT COUNT(DISTINCT user_id) c, SUM(messages) msgs, SUM(voice_minutes) vm FROM activity_daily WHERE guild_id = ? AND day >= ?', guild.id, since);
  const reg = safeOne('SELECT COUNT(*) c FROM members WHERE guild_id = ?', guild.id);
  const tk = safeOne("SELECT COUNT(*) c FROM tickets WHERE guild_id = ? AND status = 'open'", guild.id);
  const rp = safeOne("SELECT COUNT(*) c FROM reports WHERE guild_id = ? AND status IN ('pending', 'open')", guild.id);
  const cache = guild.members?.cache;
  const online = cache ? cache.filter((m) => !m.user?.bot && m.presence && m.presence.status !== 'offline').size : 0;
  const inputs = {
    members: guild.memberCount ?? cache?.size ?? 0,
    online,
    active7d: act.c || 0,
    messages7d: act.msgs || 0,
    voiceMinutes7d: act.vm || 0,
    openTickets: tk.c || 0,
    openReports: rp.c || 0,
  };
  return { guildId: guild.id, since, registeredMembers: reg.c || 0, ...inputs, health: healthScore(inputs) };
}

// ============================ server templates ============================
const RESTORABLE_TYPES = new Set([
  ChannelType.GuildCategory, ChannelType.GuildText, ChannelType.GuildVoice,
  ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice, ChannelType.GuildForum,
]);

/** JSON snapshot of this guild's structure. No @everyone, no managed roles, no threads. */
function snapshotGuild(guild) {
  const roles = [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => a.position - b.position)
    .map((r) => ({
      name: r.name, color: r.color || 0,
      permissions: String(r.permissions?.bitfield ?? r.permissions ?? '0'),
      position: r.position, hoist: Boolean(r.hoist), mentionable: Boolean(r.mentionable),
    }));
  const channels = [...guild.channels.cache.values()]
    .filter((c) => RESTORABLE_TYPES.has(c.type))
    .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0))
    .map((c) => ({
      name: c.name, type: c.type,
      parent: c.parentId ? (guild.channels.cache.get(c.parentId)?.name || null) : null,
      topic: c.topic || null, position: c.rawPosition ?? c.position ?? 0,
    }));
  return { version: 1, guildId: guild.id, name: guild.name, takenAt: now(), roles, channels };
}

const nameKey = (s) => String(s || '').trim().toLowerCase();
/**
 * Pure add-only plan: what a restore would create vs what already exists.
 * Roles match by name; channels by name+type (parent is not moved/checked).
 * Duplicates inside the snapshot itself are collapsed.
 */
function planRestore(snapshot, existing) {
  const haveRoles = new Set((existing?.roles || []).map((r) => nameKey(r.name)));
  const haveChannels = new Set((existing?.channels || []).map((c) => `${nameKey(c.name)}:${c.type}`));
  const rolesToCreate = []; const channelsToCreate = [];
  let rolesSkipped = 0; let channelsSkipped = 0;
  for (const r of snapshot?.roles || []) {
    if (!r?.name || haveRoles.has(nameKey(r.name))) { rolesSkipped++; continue; }
    haveRoles.add(nameKey(r.name));
    rolesToCreate.push(r);
  }
  for (const c of snapshot?.channels || []) {
    const k = `${nameKey(c?.name)}:${c?.type}`;
    if (!c?.name || haveChannels.has(k)) { channelsSkipped++; continue; }
    haveChannels.add(k);
    channelsToCreate.push(c);
  }
  return { rolesToCreate, channelsToCreate, rolesSkipped, channelsSkipped };
}

/**
 * Restore a snapshot into a guild: creates ONLY what is missing, never
 * deletes/renames/moves anything. Administrator is stripped from restored
 * roles (a template must not mint admins). dryRun returns the plan only.
 * Report: {dryRun, rolesToCreate, channelsToCreate, createdRoles:[name],
 *          createdChannels:[name], rolesSkipped, channelsSkipped, errors:[{name,error}]}
 */
async function restoreTemplate(guild, data, { dryRun = false } = {}) {
  if (!enabled(guild.id, 'serverTemplates')) throw new UserError('zmn.serverTemplatesOff');
  const snapshot = typeof data === 'string' ? parse(data, null) : data;
  if (!snapshot || !Array.isArray(snapshot.roles) || !Array.isArray(snapshot.channels)) throw new UserError('zmn.templateInvalid');
  const plan = planRestore(snapshot, snapshotGuild(guild));
  const report = { dryRun: Boolean(dryRun), ...plan, createdRoles: [], createdChannels: [], errors: [] };
  if (dryRun) return report;

  for (const r of plan.rolesToCreate) {
    try {
      let permissions = 0n;
      try { permissions = BigInt(r.permissions || '0') & ~PermissionFlagsBits.Administrator; } catch { permissions = 0n; }
      const role = await guild.roles.create({
        name: String(r.name).slice(0, 100), color: r.color || 0, permissions,
        hoist: Boolean(r.hoist), mentionable: Boolean(r.mentionable), reason: 'NEXORA server template restore',
      });
      report.createdRoles.push(role.name);
    } catch (err) { report.errors.push({ name: r.name, error: err.message }); }
  }
  const byName = (name, type) => [...guild.channels.cache.values()].find((c) => nameKey(c.name) === nameKey(name) && (type === undefined || c.type === type));
  const ordered = [...plan.channelsToCreate].sort((a, b) =>
    (a.type === ChannelType.GuildCategory ? 0 : 1) - (b.type === ChannelType.GuildCategory ? 0 : 1) || (a.position || 0) - (b.position || 0));
  for (const c of ordered) {
    if (!RESTORABLE_TYPES.has(c.type)) { report.errors.push({ name: c.name, error: 'unsupportedType' }); continue; }
    try {
      const parent = c.parent ? byName(c.parent, ChannelType.GuildCategory) : null;
      const ch = await guild.channels.create({
        name: String(c.name).slice(0, 100), type: c.type,
        ...(parent ? { parent: parent.id } : {}),
        ...(c.topic && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(c.type)
          ? { topic: String(c.topic).slice(0, 1024) } : {}),
        reason: 'NEXORA server template restore',
      });
      report.createdChannels.push(ch.name);
    } catch (err) { report.errors.push({ name: c.name, error: err.message }); }
  }
  return report;
}

function saveTemplate(guild, name, createdBy) {
  if (!enabled(guild.id, 'serverTemplates')) throw new UserError('zmn.serverTemplatesOff');
  const clean = String(name || '').trim().slice(0, 100);
  if (!clean) throw new UserError('zmn.templateNameRequired');
  const snap = snapshotGuild(guild);
  const id = run('INSERT INTO zmn_server_templates (guild_id, name, data, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    guild.id, clean, JSON.stringify(snap), createdBy || null, now()).lastInsertRowid;
  return { id: Number(id), name: clean, roles: snap.roles.length, channels: snap.channels.length, createdAt: snap.takenAt };
}
function listTemplates(guildId) {
  return all('SELECT id, guild_id, name, data, created_by, created_at FROM zmn_server_templates WHERE guild_id = ? ORDER BY created_at DESC', guildId)
    .map((r) => {
      const d = parse(r.data, {});
      return { id: r.id, guildId: r.guild_id, name: r.name, createdBy: r.created_by, createdAt: r.created_at, roles: d.roles?.length || 0, channels: d.channels?.length || 0 };
    });
}
/** By numeric id or exact name. Returns {..., data: parsedSnapshot} or null. */
function getTemplate(guildId, idOrName) {
  const row = /^\d+$/.test(String(idOrName))
    ? one('SELECT * FROM zmn_server_templates WHERE guild_id = ? AND id = ?', guildId, Number(idOrName))
    : one('SELECT * FROM zmn_server_templates WHERE guild_id = ? AND name = ? ORDER BY created_at DESC', guildId, String(idOrName));
  if (!row) return null;
  return { id: row.id, guildId: row.guild_id, name: row.name, createdBy: row.created_by, createdAt: row.created_at, data: parse(row.data, null) };
}

// ============================ role restore ============================
/** Save a leaving member's roles (no @everyone, no managed). Returns saved role ids. */
function snapshotRoles(member) {
  const guild = member.guild;
  const roles = [...member.roles.cache.values()]
    .filter((r) => r.id !== guild.id && !r.managed)
    .map((r) => r.id);
  run(`INSERT INTO zmn_role_snapshots (guild_id, user_id, roles, left_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET roles = excluded.roles, left_at = excluded.left_at`,
    guild.id, member.id, JSON.stringify(roles), now());
  return roles;
}

/**
 * Re-grant saved roles when a member rejoins within s.roleRestore.days.
 * Roles that vanished / became managed / rose above the bot are skipped.
 * Consumes the snapshot on success or expiry. Returns restored role ids.
 */
async function restoreRoles(member) {
  const guild = member.guild;
  const s = cfg(guild.id, 'roleRestore');
  if (s.enabled === false) return [];
  const row = one('SELECT * FROM zmn_role_snapshots WHERE guild_id = ? AND user_id = ?', guild.id, member.id);
  if (!row) return [];
  const days = Number.isFinite(Number(s.days)) ? Number(s.days) : DEFAULTS.roleRestore.days;
  if (now() - (row.left_at || 0) > days * 864e5) {
    run('DELETE FROM zmn_role_snapshots WHERE guild_id = ? AND user_id = ?', guild.id, member.id);
    return [];
  }
  const me = guild.members.me;
  const ids = (parse(row.roles, []) || []).filter((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && !role.managed && role.id !== guild.id
      && !member.roles.cache.has(role.id)
      && (!me || role.position < me.roles.highest.position);
  }).map(String);
  if (!ids.length) {
    run('DELETE FROM zmn_role_snapshots WHERE guild_id = ? AND user_id = ?', guild.id, member.id);
    return [];
  }
  try {
    await member.roles.add(ids, 'NEXORA role restore');
  } catch (err) {
    logger.warn('[roleRestore]', guild.id, member.id, err.message);
    return []; // keep the snapshot; a later join may succeed
  }
  run('DELETE FROM zmn_role_snapshots WHERE guild_id = ? AND user_id = ?', guild.id, member.id);
  return ids;
}

// ============================ embed builder ============================
const clip = (v, n) => { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : undefined; };
function parseColor(v) {
  if (Number.isInteger(v) && v >= 0 && v <= 0xffffff) return v;
  if (typeof v === 'string') {
    const m = v.trim().match(/^#?([0-9a-f]{6})$/i);
    if (m) return parseInt(m[1], 16);
  }
  return undefined;
}

/**
 * Pure sanitize/validate embed input into a plain object EmbedBuilder accepts:
 * {title?, description?, color?, footer?:{text,iconURL?}, image?:{url},
 *  thumbnail?:{url}, fields?:[{name,value,inline}]} — Discord limits enforced
 * (title 256, description 4096, footer 2048, ≤25 fields, total ≤6000).
 * Invalid color/URLs are dropped, not fatal. Throws UserError('zmn.embedEmpty')
 * when nothing renderable remains.
 */
function buildEmbedData(input = {}) {
  const out = {};
  const title = clip(input.title, 256); if (title) out.title = title;
  let description = clip(input.description, 4096); if (description) out.description = description;
  const color = parseColor(input.color); if (color !== undefined) out.color = color;
  const footerText = clip(typeof input.footer === 'string' ? input.footer : input.footer?.text, 2048);
  if (footerText) {
    out.footer = { text: footerText };
    const icon = typeof input.footer === 'object' ? input.footer?.iconURL : input.footerIcon;
    if (isUrl(icon)) out.footer.iconURL = icon;
  }
  if (isUrl(input.image?.url || input.image)) out.image = { url: input.image?.url || input.image };
  if (isUrl(input.thumbnail?.url || input.thumbnail)) out.thumbnail = { url: input.thumbnail?.url || input.thumbnail };
  const fields = (Array.isArray(input.fields) ? input.fields : [])
    .map((f) => ({ name: clip(f?.name, 256), value: clip(f?.value, 1024), inline: Boolean(f?.inline) }))
    .filter((f) => f.name && f.value)
    .slice(0, 25);
  if (fields.length) out.fields = fields;

  // Discord total-length cap: drop tail fields first (keeping at least one),
  // then shrink the description to fit what remains.
  const total = () => (out.title?.length || 0) + (out.description?.length || 0) + (out.footer?.text.length || 0)
    + (out.fields || []).reduce((a, f) => a + f.name.length + f.value.length, 0);
  while (total() > 6000 && out.fields?.length > 1) out.fields.pop();
  if (total() > 6000 && out.description) {
    const over = total() - 6000;
    description = out.description.slice(0, Math.max(0, out.description.length - over)).trim();
    if (description) out.description = description; else delete out.description;
  }
  while (total() > 6000 && out.fields?.length) out.fields.pop();
  if (out.fields && !out.fields.length) delete out.fields;

  if (!out.title && !out.description && !out.fields && !out.image) throw new UserError('zmn.embedEmpty');
  return out;
}
/** EmbedBuilder from raw input (sanitized) or from already-built data. */
const toEmbed = (input) => new EmbedBuilder(buildEmbedData(input));

/** Save (upsert by guild+name) a named embed. Returns the stored record. */
function saveEmbed(guildId, name, data, { channelId = null, messageId = null } = {}) {
  if (!enabled(guildId, 'embedBuilder')) throw new UserError('zmn.embedBuilderOff');
  const clean = String(name || '').trim().slice(0, 100);
  if (!clean) throw new UserError('zmn.embedNameRequired');
  const built = buildEmbedData(data);
  const existing = one('SELECT id FROM zmn_embeds WHERE guild_id = ? AND name = ?', guildId, clean);
  if (existing) {
    run('UPDATE zmn_embeds SET data = ?, channel_id = ?, message_id = ?, updated_at = ? WHERE id = ?',
      JSON.stringify(built), channelId, messageId, now(), existing.id);
    return getEmbed(guildId, existing.id);
  }
  const id = run('INSERT INTO zmn_embeds (guild_id, name, data, channel_id, message_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    guildId, clean, JSON.stringify(built), channelId, messageId, now()).lastInsertRowid;
  return getEmbed(guildId, Number(id));
}
const embedRow = (r) => (r ? {
  id: r.id, guildId: r.guild_id, name: r.name, data: parse(r.data, {}),
  channelId: r.channel_id, messageId: r.message_id, updatedAt: r.updated_at,
} : null);
function listEmbeds(guildId) {
  return all('SELECT * FROM zmn_embeds WHERE guild_id = ? ORDER BY updated_at DESC', guildId).map(embedRow);
}
/** By numeric id or exact name, or null. */
function getEmbed(guildId, idOrName) {
  const row = /^\d+$/.test(String(idOrName))
    ? one('SELECT * FROM zmn_embeds WHERE guild_id = ? AND id = ?', guildId, Number(idOrName))
    : one('SELECT * FROM zmn_embeds WHERE guild_id = ? AND name = ?', guildId, String(idOrName));
  return embedRow(row);
}
function deleteEmbed(guildId, idOrName) {
  const found = getEmbed(guildId, idOrName);
  if (!found) return false;
  return run('DELETE FROM zmn_embeds WHERE guild_id = ? AND id = ?', guildId, found.id).changes > 0;
}

module.exports = {
  DEFAULTS, ADHKAR,
  // reaction roles
  emojiKey, parseReactionPairs, createPanel, listPanels, removePanel, onReaction,
  // adhkar
  dailyDhikr, adhkarEmbed, tickAdhkar,
  // analytics
  healthScore, guildAnalytics,
  // server templates
  snapshotGuild, planRestore, saveTemplate, listTemplates, getTemplate, restoreTemplate,
  // role restore
  snapshotRoles, restoreRoles,
  // embed builder
  buildEmbedData, toEmbed, saveEmbed, listEmbeds, getEmbed, deleteEmbed,
};
