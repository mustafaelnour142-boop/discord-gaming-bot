'use strict';
/**
 * AI moderation ("الرقابة الذكية"): watches member messages in every monitored text channel.
 *
 * 1. AI-first (cfg.aiScanAll, default on): every member message with real text goes to the AI classifier team —
 *    the AI itself knows insults in every dialect, so a phrase missing from any list is still caught
 *    (2026-12-28: "ابن حرام" scored 0 in the wordlist gate and never reached the AI at all).
 *    The local prefilter (./ai/prefilter) is only a fast helper: clear compound insults act instantly
 *    even if every AI provider is down, and its score is stored with the case. With aiScanAll off,
 *    only prefilter-suspicious messages reach the AI (old quota-saving behaviour).
 * 2. AI verdict as strict JSON, with the last few channel messages as context and the server rules:
 *    Groq first when GROQ_API_KEY is set (fast, insults in any language), Gemini confirms borderline
 *    Groq verdicts and takes over when Groq is missing/down/out of quota (./ai/groq + ./ai/modclassify).
 * 3. Decision by confidence (dashboard thresholds): nothing / log only / report to staff with buttons / act automatically
 *    (delete + official warning + escalating timeout by severity/repeat + polite Arabic DM + staff report with Undo).
 *    Ban: high-severity threat/hate or many repeats makes a ban candidate - by default staff confirm with a button
 *    (escalation.banMode 'confirm'); 'auto' lets the bot ban itself at confidence >= 0.95; 'off' never bans. Never kicks. Without Gemini (no key, quota, budget, rate limit) it falls back to the prefilter alone and then only reports
 *    to staff (prefilter-only auto actions exist but are off by default).
 * Every decision is stored in ai_mod_cases (dashboard + audit). "False alarm" / "Undo" clicks are stored as exceptions so the same message is
 * never flagged again, often-wrong mild words lose weight, and recent false alarms are shown to Gemini as examples.
 * The chat assistant (fnai) stays read-only: nothing here can be triggered by asking the AI in chat.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const logger = require('../utils/logger');
const perms = require('../utils/permissions');
const { t } = require('../utils/i18n');
const prefilter = require('./ai/prefilter');

const repo = () => require('../db/repositories').aimod;
const modRepo = () => require('../db/repositories').moderation;
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

const SEV = { low: 1, medium: 2, high: 3 };
const CAT_AR = { insult: 'سب/إهانة', hate: 'كراهية/عنصرية', harassment: 'تنمر/مضايقة', sexual: 'محتوى جنسي', threat: 'تهديد', spam: 'سبام/احتيال', other: 'مخالفة قوانين', none: 'لا شيء' };
const SEV_AR = { low: 'خفيفة', medium: 'متوسطة', high: 'عالية' };
const MAX_INFLIGHT = 3;
const CACHE_TTL = 10 * 60_000;

// ---------- pure helpers ----------
/** Pure: thresholds with defaults, kept ordered (log <= report <= auto). */
function thresholds(cfg) {
  const d = { log: 0.4, report: 0.6, auto: 0.9, ...(cfg?.thresholds || {}) };
  const c = (v, x) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : x);
  const log = c(d.log, 0.4); const report = Math.max(log, c(d.report, 0.6)); const auto = Math.max(report, c(d.auto, 0.9));
  return { log, report, auto };
}

/**
 * Pure: what to do. verdict = Gemini result or null (unavailable); pre = prefilter scan.
 * Returns { level: 'none' | 'log' | 'report' | 'auto', source: 'ai' | 'prefilter', confidence }.
 */
function decide({ verdict, pre, cfg }) {
  const th = thresholds(cfg);
  if (verdict) {
    const conf = verdict.violation ? verdict.confidence : 0;
    if (!verdict.violation || conf < th.log) {
      if (pre.unambiguous && cfg.autoAction !== false && cfg.prefilterAuto !== false) return { level: 'auto', source: 'prefilter', confidence: pre.score };
      return { level: 'none', source: 'ai', confidence: conf };
    }
    const severeEnough = (SEV[verdict.severity] || 2) >= (SEV[cfg.autoMinSeverity] || 2);
    // graduated immediate punishment: high severity acts at report confidence, medium at 0.75,
    // low only near-certain; autoMinSeverity still gates it and staff get the report either way
    const sev = SEV[verdict.severity] || 2;
    const actAt = sev >= 3 ? th.report : sev === 2 ? Math.max(th.report, 0.75) : th.auto;
    if (conf >= Math.min(th.auto, actAt) && cfg.autoAction !== false && severeEnough) return { level: 'auto', source: 'ai', confidence: conf };
    // AI said no / unsure but the local filter caught an unambiguous directed strong insult: trust the filter
    if (pre.unambiguous && cfg.autoAction !== false && cfg.prefilterAuto !== false) return { level: 'auto', source: 'prefilter', confidence: pre.score };
    if (conf >= th.report) return { level: 'report', source: 'ai', confidence: conf };
    return { level: 'log', source: 'ai', confidence: conf };
  }
  // fail-safe: prefilter alone may only report to staff (auto only for unambiguous matches when explicitly enabled)
  if ((pre.unambiguous || (pre.directed && pre.score >= 0.65)) && cfg.prefilterAuto !== false && cfg.autoAction !== false) return { level: 'auto', source: 'prefilter', confidence: pre.score };
  if (pre.unambiguous || pre.score >= 0.75) return { level: 'report', source: 'prefilter', confidence: pre.score };
  if (pre.suspicious) return { level: 'log', source: 'prefilter', confidence: pre.score };
  return { level: 'none', source: 'prefilter', confidence: pre.score };
}

/** Pure: punishment ladder for an AUTO action. priorWarns = warns before this one.
 *  Returns { timeoutMinutes, ban: 'none'|'confirm'|'auto', banReason } - timeout doubles per repeat (cap 7 days). */
function planPunishment({ severity = 'medium', category = 'insult', confidence = 0, priorWarns = 0, cfg = {} }) {
  const esc = { enabled: true, banMode: 'confirm', banAfterWarns: 5, severeBan: true, ...(cfg.escalation || {}) };
  if (esc.enabled === false) return { timeoutMinutes: 0, ban: 'none', banReason: null };
  const sev = SEV[severity] || 2;
  const base = Math.max(1, Number(cfg.timeoutMinutes) || 10);
  let timeoutMinutes = 0;
  if (sev >= 3) timeoutMinutes = Math.max(60, base * 6);
  else if (sev === 2) timeoutMinutes = base;
  else if (priorWarns >= 2) timeoutMinutes = base;
  if (timeoutMinutes && priorWarns > 0) timeoutMinutes = Math.min(7 * 24 * 60, timeoutMinutes * 2 ** Math.min(4, priorWarns));
  const severe = sev >= 3 && ['threat', 'hate'].includes(category);
  const repeat = priorWarns + 1 >= Math.max(2, Number(esc.banAfterWarns) || 5);
  const candidate = (esc.severeBan !== false && severe) || repeat;
  let ban = 'none';
  if (candidate && esc.banMode === 'confirm') ban = 'confirm';
  else if (candidate && esc.banMode === 'auto' && confidence >= 0.95) ban = 'auto';
  else if (candidate && esc.banMode === 'auto') ban = 'confirm'; // not sure enough to ban alone: ask staff
  return { timeoutMinutes, ban, banReason: candidate ? (severe ? 'مخالفة شديدة (' + (CAT_AR[category] || category) + ')' : 'تكرار المخالفات (' + (priorWarns + 1) + ' تحذيرات)') : null };
}

/** Pure: is this channel (or the thread's parent) watched? */
function monitored(cfg, channel) {
  if (!channel) return false;
  const ids = [channel.id, channel.parentId].filter(Boolean);
  if (ids.some((id) => (cfg.excludeChannels || []).includes(id))) return false;
  if (cfg.monitorAll === false) return ids.some((id) => (cfg.channels || []).includes(id));
  return true;
}

/** Is the author exempt (staff when skipStaff, or an exempt role)? */
function exempt(cfg, member) {
  if (!member) return false;
  if (cfg.skipStaff !== false && perms.hasLevel(member, 'mod')) return true;
  const roles = cfg.exemptRoles || [];
  return roles.length > 0 && Boolean(member.roles?.cache?.some?.((r) => roles.includes(r.id)));
}

/** Pure: fill the warning template. */
function formatWarn(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== '' ? String(vars[k]) : k === 'reason' || k === 'rule' ? '' : m)).replace(/\(\s*\)/g, '').replace(/[ \t]{2,}/g, ' ').trim().slice(0, 1800);
}

/** ms of the last Europe/Berlin midnight (daily budget). */
function dayStart(now = Date.now()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const n = (k) => Number(p.find((x) => x.type === k)?.value || 0);
  return now - ((n('hour') * 60 + n('minute')) * 60 + n('second')) * 1000 - (now % 1000);
}

// ---------- rate limits / budget (in memory, budget persisted through ai_mod_cases) ----------
const userHits = new Map(); const chanHits = new Map(); const scanUserHits = new Map(); const scanChanHits = new Map(); const verdictCache = new Map();
let inflight = 0;
function hit(map, key, windowMs, now) { const arr = (map.get(key) || []).filter((x) => now - x < windowMs); map.set(key, arr); return arr; }
/** 'ok' or why no AI classifier may be used now: nokey | budget | user | channel | busy.
 *  light = aiScanAll check of a message the prefilter did not flag: much higher limits on separate
 *  counters, so normal chat never eats the suspicious-message budget. */
function gate(g, cfg, userId, channelId, now = Date.now(), settingsObj = null, light = false) {
  const providers = require('./ai/providers');
  const s = settingsObj || safe(() => settings.get(g), {});
  const groqReady = cfg.groq !== false && providers.usable(s, 'groq', g);
  const geminiReady = providers.usable(s, 'gemini', g) || providers.usable(s, 'gemini2', g);
  const compatReady = providers.IDS.some((id) => !['gemini', 'gemini2', 'groq'].includes(id) && providers.usable(s, id, g));
  if (!geminiReady && !groqReady && !compatReady) return 'nokey';
  if (inflight >= MAX_INFLIGHT) return 'busy';
  if (!light) {
    const used = safe(() => repo().cases.aiCallsSince(g, dayStart(now)), 0);
    if (used >= Math.max(0, Number(cfg.dailyBudget ?? 200))) return 'budget';
  }
  const uMap = light ? scanUserHits : userHits; const cMap = light ? scanChanHits : chanHits;
  const uMax = light ? Math.max(60, Number(cfg.userPerHour ?? 8) * 15) : Math.max(1, Number(cfg.userPerHour ?? 8));
  const cMax = light ? Math.max(30, Number(cfg.channelPerMinute ?? 8) * 8) : Math.max(1, Number(cfg.channelPerMinute ?? 8));
  const u = hit(uMap, g + ':' + userId, 3600_000, now); if (u.length >= uMax) return 'user';
  const c = hit(cMap, g + ':' + channelId, 60_000, now); if (c.length >= cMax) return 'channel';
  u.push(now); c.push(now);
  if (uMap.size > 5000) uMap.clear();
  if (cMap.size > 2000) cMap.clear();
  return 'ok';
}

async function contextOf(message, cfg) {
  const n = Math.max(0, Math.min(8, Number(cfg.contextMessages ?? 4)));
  if (!n || !message.channel?.messages?.fetch) return [];
  const col = await message.channel.messages.fetch({ limit: n, before: message.id }).catch(() => null);
  if (!col?.values) return [];
  return [...col.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp).map((m) => ({ content: m.content || '', self: m.author?.id === message.author.id }));
}

async function rulesFor(guild) { try { return (await require('./fnaiServer').rulesText(guild))?.text || ''; } catch { return ''; } }

/**
 * Verdict orchestration: Groq first (fast, any language) when configured; Gemini confirms
 * borderline Groq verdicts (violation between the log and auto thresholds) and takes over
 * entirely when Groq is missing/down/out of quota. Throws only when every provider failed.
 */
async function classifySmart({ cfg, content, context, rules, examples, guildId = null, settingsObj = null }) {
  const providers = require('./ai/providers');
  const s = settingsObj || (guildId ? safe(() => settings.get(guildId), {}) : {});
  const pcfg = providers.cfgOf(s);
  const args = { content, context, rules, examples };
  // Task order: the admin's fallbackOrder, except Groq keeps its historical first place for
  // moderation unless the admin explicitly moved a Gemini provider ahead of it.
  const order = providers.ordered(s);
  const geminiKeys = () => order.filter((id) => ['gemini', 'gemini2'].includes(id) && providers.usable(s, id, guildId))
    .map((id) => (id === 'gemini2' ? 'key2' : 'key1'));
  const geminiModel = () => cfg.model || pcfg.gemini2.model || pcfg.gemini.model || null;
  const viaGemini = async () => {
    const keys = geminiKeys();
    if (!keys.length) throw new Error('no Gemini provider available');
    // count the call on the first usable Gemini provider in fallback order
    const first = order.find((id) => ['gemini', 'gemini2'].includes(id) && providers.usable(s, id, guildId));
    if (first) providers.tryUse(s, first, guildId);
    return { ...(await require('./ai/modclassify').classify({ ...args, model: geminiModel(), keyOrder: keys })), provider: 'gemini' };
  };
  const viaGroq = async () => {
    if (cfg.groq === false || !providers.tryUse(s, 'groq', guildId)) throw new Error('Groq provider unavailable');
    return require('./ai/groq').classify({ ...args, model: pcfg.groq.model });
  };
  const viaCompat = async (id) => {
    if (!providers.tryUse(s, id, guildId)) throw new Error(id + ' provider unavailable (disabled/no key/cap)');
    return require('./ai/openaiCompat').classify(id, { ...args, model: pcfg[id].model });
  };
  const team = require('./ai/team');
  // Load balance classification among skilled teammates when Groq is heavily used today:
  // Groq stays primary while fresh; a much-less-used classifier takes a turn after that.
  const classifyChain = team.route('classify', order, (id) => providers.usedToday(guildId, id));
  // An admin who explicitly moved a Gemini provider ahead of Groq in the dashboard
  // fallback order wins over load balancing; otherwise balance among classifiers.
  const geminiFirst = order.findIndex((id) => ['gemini', 'gemini2'].includes(id)) < order.indexOf('groq')
    && order.indexOf('groq') !== 0;
  const walk = geminiFirst ? order
    : [...classifyChain.filter((id) => order.includes(id)), ...order.filter((id) => !classifyChain.includes(id))];
  let lastErr;
  let geminiTried = false;
  for (const id of walk) {
    try {
      if (!['gemini', 'gemini2', 'groq'].includes(id)) { const v = await viaCompat(id); team.recordWork(guildId, id, 'classify', true); return v; }
      if (id === 'groq') {
        const v = await viaGroq();
        team.recordWork(guildId, 'groq', 'classify', true);
        const th = thresholds(cfg);
        const borderline = v.violation && v.confidence >= th.log && v.confidence < th.auto;
        if (borderline) {
          // Second opinion job: SambaNova first (its role), then OVHcloud, then Gemini confirm. Never Kilo (free prompts may be logged).
          for (const secondId of team.route('second-opinion', order, (x) => providers.usedToday(guildId, x))) {
            if (secondId === 'groq' || !providers.usable(s, secondId, guildId)) continue;
            try {
              const confirmed = ['gemini', 'gemini2'].includes(secondId)
                ? { ...(await viaGemini()), groqFirst: v }
                : { ...(await viaCompat(secondId)), groqFirst: v };
              team.recordWork(guildId, secondId, 'second-opinion', true);
              team.share(guildId, secondId, 'second-opinion', 'أعطى رأيًا ثانيًا في حكم رقابة حدّي');
              return confirmed;
            } catch (e) { team.recordWork(guildId, secondId, 'second-opinion', false); logger.warn('[aimod] second opinion ' + secondId + ' failed: ' + String(e.message).slice(0, 100)); }
          }
        }
        return v;
      }
      // first Gemini provider in the order handles it (key fallback inside modclassify)
      if (geminiTried) continue;
      geminiTried = true;
      const gv = await viaGemini();
      team.recordWork(guildId, id, 'classify', true);
      return gv;
    } catch (e) {
      lastErr = e;
      team.recordWork(guildId, id, 'classify', false);
      logger.warn('[aimod] ' + id + ' verdict failed, teammate taking over: ' + String(e.message).slice(0, 100)); team.share(guildId, id, 'classify', 'ما قدرش يصنّف رسالة، وزميله بيكمل التصنيف');
      // keep walking the order: the next teammate (Groq / Gemini / extra provider) takes over
    }
  }
  throw lastErr || new Error('no AI provider available');
}

/** Immediate public warning in the channel (report-level cases): polite, mentions only the member, self-deletes. */
async function instantWarn(message, kase) {
  if (!message.channel?.send) return false;
  const text = '⚠️ <@' + message.author.id + '> تنبيه: رسالتك فيها سب/إهانة مخالفة لقوانين السيرفر' + (kase.reason ? ' (' + String(kase.reason).slice(0, 120) + ')' : '') + '. تم إبلاغ الإدارة، وتكرار المخالفة يعرّضك للتحذير الرسمي والتايم آوت. نرجو الالتزام بالاحترام 🙏';
  const m = await message.channel.send({ content: text.slice(0, 1900), allowedMentions: { users: [message.author.id] } }).catch(() => null);
  if (m) setTimeout(() => m.delete().catch(() => {}), 20_000).unref?.();
  return Boolean(m);
}

// ---------- staff report ----------
function reportChannel(guild, cfg, s) {
  const id = cfg.reportChannel || s.channels?.modLogs || s.channels?.logs;
  const ch = id && guild.channels.cache.get(id);
  return ch?.isTextBased?.() ? ch : null;
}

function buttons(kase, extra = {}) {
  const id = kase.id;
  if (kase.status === 'auto') {
    const row = new ActionRowBuilder();
    if (extra.banPending) row.addComponents(new ButtonBuilder().setCustomId('aimod:ban:' + id).setLabel('تأكيد الباند').setEmoji('🔨').setStyle(ButtonStyle.Danger));
    row.addComponents(new ButtonBuilder().setCustomId('aimod:undo:' + id).setLabel('تراجع (إنذار خاطئ)').setEmoji('↩️').setStyle(ButtonStyle.Secondary));
    return [row];
  }
  if (kase.status !== 'open') return [];
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('aimod:warn:' + id).setLabel('تأكيد + تحذير').setEmoji('✅').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('aimod:to:' + id).setLabel('تايم آوت').setEmoji('⏱️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('aimod:del:' + id).setLabel('حذف الرسالة').setEmoji('🗑️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('aimod:fa:' + id).setLabel('إنذار خاطئ').setEmoji('❌').setStyle(ButtonStyle.Success),
  )];
}

/** Pure-ish: the report embed of a case. extra: { deleted, warns, timedOut, handled: 'text' } */
function reportEmbed(kase, extra = {}) {
  const auto = kase.action === 'auto';
  const pct = kase.confidence != null ? Math.round(kase.confidence * 100) + '%' : '—';
  const e = new EmbedBuilder()
    .setColor(extra.handled ? (/خاطئ|تراجع/.test(extra.handled) ? 0x64748b : 0x22c55e) : auto ? 0xef4444 : 0xf59e0b)
    .setTitle(auto ? '🤖 الرقابة الذكية تصرّفت تلقائيًا' : '🚨 بلاغ من الرقابة الذكية — يحتاج قرار')
    .addFields(
      { name: 'العضو', value: '<@' + kase.user_id + '> (' + kase.user_id + ')', inline: true },
      { name: 'القناة', value: kase.channel_id ? '<#' + kase.channel_id + '>' : '—', inline: true },
      { name: 'الثقة', value: pct + (kase.severity ? ' · ' + (SEV_AR[kase.severity] || kase.severity) : ''), inline: true },
      { name: 'النوع', value: CAT_AR[kase.category] || kase.category || (kase.source === 'prefilter' ? 'كلمات مشبوهة' : '—'), inline: true },
      { name: 'القانون', value: String(kase.rule_ref || '—').slice(0, 100), inline: true },
      { name: 'المصدر', value: kase.source === 'prefilter' ? '🔎 فلتر محلي فقط (الذكاء غير متاح الآن)' : String(kase.model || '').startsWith('groq:') ? '⚡ Groq (' + String(kase.model).slice(5) + ')' : '🧠 Gemini' + (kase.model ? ' (' + kase.model + ')' : ''), inline: true },
      { name: 'السبب', value: String(kase.reason || (kase.terms ? 'كلمات مشبوهة' : '—')).slice(0, 300) },
      { name: 'الرسالة (اضغط للإظهار)', value: '||' + String(kase.content || '—').replace(/\|/g, '¦').slice(0, 900) + '||' + (kase.message_id && kase.channel_id && kase.guild_id && !extra.deleted ? '\n[↗️ اذهب للرسالة](https://discord.com/channels/' + kase.guild_id + '/' + kase.channel_id + '/' + kase.message_id + ')' : '') },
    )
    .setFooter({ text: 'AI-Mod #' + kase.id })
    .setTimestamp(kase.created_at || Date.now());
  if (auto) {
    const done = [extra.deleted ? '🗑️ حذف الرسالة' : null, extra.warns ? '⚠️ تحذير رسمي رقم ' + extra.warns : null, extra.timedOut ? '⏱️ تايم آوت ' + (extra.timeoutMinutes ? extra.timeoutMinutes + ' دقيقة' : 'تلقائي') : null, extra.banned ? '🔨 باند تلقائي' : null, extra.banPending ? '🔨 البوت يقترح الباند (' + extra.banPending + ') — بانتظار تأكيد الإدارة بالزر تحت' : null, extra.notified ? '📩 تم تنبيه العضو' : null].filter(Boolean);
    e.addFields({ name: 'الإجراء', value: done.join(' · ') || 'تسجيل فقط' });
  }
  if (extra.handled) e.addFields({ name: 'تمت المعالجة', value: extra.handled.slice(0, 300) });
  return e;
}

async function report(guild, kase, cfg, s, extra = {}) {
  const ch = reportChannel(guild, cfg, s);
  if (!ch) return null;
  const msg = await ch.send({ embeds: [reportEmbed(kase, extra)], components: buttons(kase, extra), allowedMentions: { parse: [] } }).catch((e) => { logger.warn('[aimod] report failed: ' + e.message); return null; });
  if (msg?.id) safe(() => repo().cases.update(kase.guild_id, kase.id, { report_channel_id: ch.id, report_message_id: msg.id }));
  return msg;
}

async function notifyUser(guild, user, channelRef, kase, cfg, warns, fallbackChannel) {
  const text = formatWarn(cfg.warnMessage, { user: '<@' + user.id + '>', server: guild.name, channel: channelRef, rule: kase.rule_ref || 'الاحترام', reason: kase.reason || '', warns: warns || '' });
  const dm = await user.send?.({ content: text, allowedMentions: { parse: [] } }).then(() => true).catch(() => false);
  if (dm) return true;
  if (!fallbackChannel?.send) return false;
  const m = await fallbackChannel.send({ content: '<@' + user.id + '> ' + text.replace(/^⚠️\s*/, '⚠️ ').slice(0, 1900), allowedMentions: { users: [user.id] } }).catch(() => null);
  if (m) setTimeout(() => m.delete().catch(() => {}), 20_000).unref?.();
  return Boolean(m);
}

/** Official warning through the existing warn tables + the AutoMod escalation (timeout every N warnings). */
async function warnMember(guild, userId, member, modId, reason, s) {
  const g = guild.id; const mr = modRepo();
  const warnId = mr.addWarn(g, userId, modId, reason);
  mr.addCase(g, 'warn', userId, modId, reason);
  const warns = mr.countWarns(g, userId);
  let timedOut = false;
  const n = s.automod?.timeoutAfterWarns;
  if (n && warns > 0 && warns % n === 0 && member?.moderatable) {
    const ms = (s.automod.timeoutMinutes || 10) * 60_000;
    timedOut = await member.timeout(ms, 'AI moderation: ' + warns + ' warns').then(() => true).catch(() => false);
    if (timedOut) mr.addCase(g, 'timeout', userId, modId, 'AI moderation (' + warns + ' warns)', ms);
  }
  return { warnId, warns, timedOut };
}

async function autoAct(message, kase, cfg, s) {
  const a = { delete: true, warn: true, notify: true, ...(cfg.actions || {}) };
  const g = message.guild.id; const botId = message.client?.user?.id || '0';
  const member = message.member;
  const priorWarns = safe(() => modRepo().countWarns(g, message.author.id), 0);
  const plan = planPunishment({ severity: kase.severity, category: kase.category, confidence: kase.confidence || 0, priorWarns, cfg });
  const deleted = a.delete ? await message.delete().then(() => true).catch(() => false) : false;
  let w = { warnId: null, warns: priorWarns, timedOut: false };
  if (a.warn) w = await warnMember(message.guild, message.author.id, member, botId, 'الرقابة الذكية: ' + (kase.reason || kase.category || 'مخالفة'), s);
  // escalating timeout by severity/repeat (on top of the warn-count escalation inside warnMember)
  let timeoutMinutes = 0;
  if (plan.timeoutMinutes && member?.moderatable && plan.ban !== 'auto') {
    const ms = plan.timeoutMinutes * 60_000;
    const ok = await member.timeout(ms, 'AI moderation: ' + (kase.reason || kase.category || 'violation')).then(() => true).catch(() => false);
    if (ok) { timeoutMinutes = plan.timeoutMinutes; w.timedOut = true; safe(() => modRepo().addCase(g, 'timeout', message.author.id, botId, 'الرقابة الذكية (تصعيد): ' + (kase.reason || ''), ms)); }
  }
  const notified = a.notify ? await notifyUser(message.guild, message.author, '#' + (message.channel?.name || ''), kase, cfg, w.warns, message.channel) : false;
  // ban: auto only when the owner enabled it AND confidence is very high; otherwise staff confirm with a button
  let banned = false;
  if (plan.ban === 'auto' && member?.bannable) {
    banned = await member.ban({ deleteMessageSeconds: 3600, reason: 'AI moderation: ' + (plan.banReason || kase.reason || 'severe violation') }).then(() => true).catch(() => false);
    if (banned) safe(() => modRepo().addCase(g, 'ban', message.author.id, botId, 'الرقابة الذكية (باند تلقائي): ' + (plan.banReason || '')));
  }
  const banPending = !banned && plan.ban !== 'none' ? plan.banReason : null;
  safe(() => repo().cases.update(g, kase.id, { warn_id: w.warnId, timed_out: w.timedOut ? 1 : 0, ...(banned ? { status: 'banned' } : {}) }));
  await report(message.guild, { ...kase, warn_id: w.warnId }, cfg, s, { deleted, warns: w.warns, timedOut: w.timedOut, timeoutMinutes, notified, banned, banPending });
  return { deleted, ...w, notified, timeoutMinutes, banned, banPending };
}

// ---------- entry point (messageCreate) ----------
/** Never throws. Returns a short status string (tests). */
async function onMessage(message) {
  try {
    if (!message?.guild || !message.author || message.author.bot || message.webhookId || message.system) return 'ignored';
    const g = message.guild.id; const s = settings.get(g); const cfg = s.aimod;
    if (!cfg || cfg.enabled === false) return 'off';
    const content = String(message.content || '');
    if (content.replace(/\s/g, '').length < 2) return 'empty';
    if (!monitored(cfg, message.channel)) return 'excluded';
    if (exempt(cfg, message.member)) return 'exempt';
    const r = repo();
    const pre = prefilter.scan(content, { extraWords: cfg.extraWords, allowWords: cfg.allowWords, falseAlarms: safe(() => r.exceptions.termCounts(g), {}) });
    // AI-first: the wordlist is a helper, not the gate. Unless staff turned aiScanAll off, every
    // message with real text is judged by the AI team itself (it knows insults no list contains).
    const scanAll = cfg.aiScanAll !== false && (content.match(/\p{L}/gu) || []).length >= 3;
    if (!pre.suspicious && !scanAll) return 'clean';
    maybePrune();
    if (safe(() => r.exceptions.hasMessage(g, pre.key), false)) return 'exception';
    // the same member repeating the same text within 2 minutes: one case is enough
    const dup = safe(() => r.cases.lastForKey(g, message.author.id, pre.key, Date.now() - 120_000), null);

    let verdict = null; let state = 'ok'; let fromCache = false;
    const ck = g + ':' + pre.key; const cached = verdictCache.get(ck);
    if (cached && Date.now() - cached.at < CACHE_TTL) { verdict = cached.v; fromCache = true; } else {
      state = gate(g, cfg, message.author.id, message.channel.id, Date.now(), s, !pre.suspicious);
      if (state === 'ok') {
        inflight++;
        try {
          const [context, rules] = await Promise.all([contextOf(message, cfg), cfg.checkRules !== false ? rulesFor(message.guild) : '']);
          verdict = await classifySmart({ cfg, content, context, rules, examples: safe(() => r.exceptions.examples(g), []), guildId: g, settingsObj: s });
          verdictCache.set(ck, { v: verdict, at: Date.now() });
          if (verdictCache.size > 500) verdictCache.delete(verdictCache.keys().next().value);
        } catch (e) {
          state = 'error'; verdict = null;
          logger.warn('[aimod] AI verdict failed (Groq/Gemini), prefilter only: ' + String(e.message).slice(0, 120));
          safe(() => require('./ai/usage').error(g, 'moderation', e.message));
        } finally { inflight--; }
      }
    }
    // aiScanAll check that the AI cleared (or could not run): no case, no noise in the dashboard.
    if (!pre.suspicious && !verdict?.violation) return 'clean';
    const d = decide({ verdict, pre, cfg });
    const level = dup && d.level !== 'none' ? 'log' : d.level;
    const kase = {
      guild_id: g, user_id: message.author.id, channel_id: message.channel.id, message_id: message.id, content, source: d.source,
      model: verdict && !fromCache ? verdict.model : null, prefilter_score: pre.score, terms: pre.hits.map((h) => h.term).join(', '),
      violation: verdict ? verdict.violation : null, category: verdict ? verdict.category : (pre.categories[0] || 'other'), severity: verdict ? verdict.severity : (pre.unambiguous ? 'high' : pre.score >= 0.65 ? 'medium' : 'low'),
      confidence: d.confidence, rule_ref: verdict?.rule_ref || null, reason: verdict?.reason_ar || (state !== 'ok' ? 'كلمات مشبوهة (' + pre.categories.map((c) => CAT_AR[c] || c).join('، ') + ')' : null), action: level,
      status: level === 'auto' ? 'auto' : level === 'report' ? 'open' : 'logged', created_at: Date.now(),
    };
    kase.id = safe(() => r.cases.add({ guildId: g, userId: kase.user_id, channelId: kase.channel_id, messageId: kase.message_id, content, source: kase.source + (fromCache ? '-cache' : ''), model: kase.model,
      prefilterScore: pre.score, terms: pre.hits.map((h) => h.term), violation: kase.violation, category: kase.category, severity: kase.severity, confidence: kase.confidence, ruleRef: kase.rule_ref,
      reason: kase.reason, action: level, status: kase.status, msgKey: pre.key }), null);
    if (!kase.id) return 'db-error';
    logger.info('[aimod] case #' + kase.id + ': ' + level + ' (' + d.source + (verdict ? ' ' + verdict.category + ' ' + Math.round(d.confidence * 100) + '%' : ', gemini ' + state) + ')');
    if (level === 'auto') { await autoAct(message, kase, cfg, s); return 'auto'; }
    if (level === 'report') {
      // confirmed insult below the auto threshold: warn the member immediately in-channel, staff still decide
      if (cfg.instantWarn !== false && verdict?.violation) await instantWarn(message, kase);
      await report(message.guild, kase, cfg, s); return 'report';
    }
    return level;
  } catch (e) { logger.warn('[aimod] ' + (e.message || e)); return 'error'; }
}

// ---------- staff buttons ----------
function learn(g, kase, by) {
  const r = repo();
  safe(() => { if (kase.msg_key) r.exceptions.add(g, 'message', kase.msg_key, String(kase.content || '').slice(0, 200), by); });
  for (const term of String(kase.terms || '').split(', ').filter(Boolean)) safe(() => r.exceptions.add(g, 'term', term, null, by));
  if (kase.msg_key) verdictCache.delete(g + ':' + kase.msg_key);
}

async function fetchOriginal(guild, kase) {
  const ch = kase.channel_id && guild.channels.cache.get(kase.channel_id);
  return ch?.messages?.fetch && kase.message_id ? ch.messages.fetch(kase.message_id).catch(() => null) : null;
}

const LABEL = { ban: '🔨 باند (تأكيد الإدارة)', warn: '✅ تأكيد + تحذير رسمي', to: '⏱️ تايم آوت', del: '🗑️ حذف الرسالة', fa: '❌ إنذار خاطئ (تم الحفظ كاستثناء)', undo: '↩️ تراجع: أُلغي التحذير/التايم آوت (تم الحفظ كاستثناء)' };

async function handleComponent(interaction, { action, args }) {
  const g = interaction.guildId; const id = Number(args[0]);
  const deny = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (!perms.hasLevel(interaction.member, 'mod')) return deny('⛔ هذي الأزرار للإدارة فقط.');
  if (!LABEL[action]) return deny('زر غير معروف.');
  const r = repo(); const kase = safe(() => r.cases.get(g, id), null);
  if (!kase) return deny('ما لقيت هذي الحالة.');
  if (action === 'undo' || action === 'ban' ? !['auto', 'open'].includes(kase.status) : kase.status !== 'open') return deny('هذي الحالة تم التعامل معها من قبل.');
  const s = settings.get(g); const cfg = s.aimod || {};
  const target = await interaction.guild.members.fetch(kase.user_id).catch(() => null);
  if (['warn', 'to', 'ban'].includes(action) && target) {
    const key = perms.canModerate(interaction.member, target, interaction.guild.members.me);
    if (key) return deny('⛔ ' + t(g, key));
  }
  if (action === 'to' && (!target || !target.moderatable)) return deny('⛔ ما أقدر أعطي هذا العضو تايم آوت (طلع من السيرفر أو رتبته أعلى من البوت).');
  await interaction.deferUpdate().catch(() => {});
  const by = interaction.user.id; let note = '';
  const original = ['warn', 'to', 'del'].includes(action) ? await fetchOriginal(interaction.guild, kase) : null;
  const deleted = original ? await original.delete().then(() => true).catch(() => false) : false;
  if (action === 'warn') {
    const user = target?.user || await interaction.client.users.fetch(kase.user_id).catch(() => null);
    const w = await warnMember(interaction.guild, kase.user_id, target, by, 'الرقابة الذكية (تأكيد <@' + by + '>): ' + (kase.reason || kase.category || 'مخالفة'), s);
    if (user) await notifyUser(interaction.guild, user, kase.channel_id ? '<#' + kase.channel_id + '>' : '', kase, cfg, w.warns, null);
    r.cases.update(g, id, { status: 'confirmed', warn_id: w.warnId, timed_out: w.timedOut ? 1 : 0 });
    note = 'تحذير رقم ' + w.warns + (w.timedOut ? ' + تايم آوت تلقائي' : '');
  } else if (action === 'ban') {
    if (!target?.bannable) { r.cases.update(g, id, { status: 'ban_failed' }); note = 'ما أقدر أبند هذا العضو (طلع من السيرفر أو رتبته أعلى من البوت)'; }
    else {
      const user = target.user;
      await user.send({ content: '🔨 إدارة ' + interaction.guild.name + ': تم حظرك من السيرفر بسبب مخالفة شديدة/متكررة لقوانين الاحترام.' }).catch(() => {});
      const ok = await target.ban({ deleteMessageSeconds: 3600, reason: 'AI moderation case #' + id + ' confirmed by ' + by }).then(() => true).catch(() => false);
      if (ok) modRepo().addCase(g, 'ban', kase.user_id, by, 'الرقابة الذكية (تأكيد إدارة): ' + (kase.reason || ''));
      r.cases.update(g, id, { status: ok ? 'banned' : 'ban_failed' });
      note = ok ? '' : 'فشل الباند';
    }
  } else if (action === 'to') {
    const ms = Math.max(1, Math.min(40320, Number(cfg.timeoutMinutes || 10))) * 60_000;
    const ok = await target.timeout(ms, 'AI moderation case #' + id + ' by ' + by).then(() => true).catch(() => false);
    if (ok) modRepo().addCase(g, 'timeout', kase.user_id, by, 'الرقابة الذكية: ' + (kase.reason || ''), ms);
    r.cases.update(g, id, { status: 'timeout', timed_out: ok ? 1 : 0 });
    note = ok ? Math.round(ms / 60_000) + ' دقيقة' : 'فشل التايم آوت';
  } else if (action === 'del') {
    r.cases.update(g, id, { status: 'deleted' });
    note = deleted ? '' : '(الرسالة محذوفة من قبل)';
  } else if (action === 'fa') {
    learn(g, kase, by);
    r.cases.update(g, id, { status: 'false_alarm' });
  } else if (action === 'undo') {
    if (kase.warn_id) safe(() => modRepo().removeWarn(g, kase.warn_id));
    if (kase.timed_out && target) await target.timeout(null, 'AI moderation undo #' + id).catch(() => {});
    learn(g, kase, by);
    r.cases.update(g, id, { status: 'undone' });
    const user = target?.user; if (user) await user.send({ content: '✅ إدارة ' + interaction.guild.name + ': تم إلغاء التحذير الأخير، كان بالغلط. نعتذر! 🙏' }).catch(() => {});
  }
  r.cases.update(g, id, { handled_by: by, handled_at: Date.now() });
  safe(() => require('../db/repositories').ai.audit.add(g, by, 'aimod_' + action, { case: id }, true, 'staff button on AI moderation case'));
  const fresh = r.cases.get(g, id) || kase;
  const handled = LABEL[action] + (note ? ' — ' + note : '') + ' • <@' + by + '>';
  await interaction.message?.edit?.({ embeds: [reportEmbed(fresh, { deleted: deleted || kase.action === 'auto', handled })], components: [] }).catch(() => {});
  return interaction.followUp({ content: '✅ ' + LABEL[action], flags: MessageFlags.Ephemeral }).catch(() => {});
}

/** Dashboard "test a sentence": prefilter (+ optional Gemini) without posting or storing anything. */
async function testText(guild, text, { useAi = false } = {}) {
  const g = guild.id; const cfg = settings.get(g).aimod || {};
  const pre = prefilter.scan(text, { extraWords: cfg.extraWords, allowWords: cfg.allowWords, falseAlarms: safe(() => repo().exceptions.termCounts(g), {}) });
  let verdict = null; let error = null;
  if (useAi && pre.suspicious) {
    try { verdict = await classifySmart({ cfg, content: text, context: [], rules: cfg.checkRules !== false ? await rulesFor(guild) : '', examples: [], guildId: g, settingsObj: settings.get(g) }); } catch (e) { error = String(e.message).slice(0, 160); }
  }
  return { pre: { score: pre.score, suspicious: pre.suspicious, unambiguous: pre.unambiguous, directed: pre.directed, terms: pre.hits.map((h) => h.term), categories: pre.categories }, verdict, error, decision: decide({ verdict, pre, cfg }) };
}

function stats(g) {
  const r = repo(); const since7 = Date.now() - 7 * 86_400_000;
  return {
    budget: { used: safe(() => r.cases.aiCallsSince(g, dayStart()), 0), limit: Number(settings.get(g).aimod?.dailyBudget ?? 200) },
    week: safe(() => r.cases.stats(g, since7), {}),
    today: safe(() => r.cases.stats(g, dayStart()), {}),
    exceptions: safe(() => r.exceptions.count(g), 0),
  };
}

let lastPrune = 0;
function maybePrune() { if (Date.now() - lastPrune < 12 * 3600_000) return; lastPrune = Date.now(); safe(() => repo().prune()); }

function _reset() { userHits.clear(); chanHits.clear(); scanUserHits.clear(); scanChanHits.clear(); verdictCache.clear(); inflight = 0; }

module.exports = { customIdPrefix: 'aimod', onMessage, handleComponent, decide, planPunishment, thresholds, monitored, exempt, formatWarn, gate, dayStart, reportEmbed, buttons, testText, stats, maybePrune, warnMember, classifySmart, instantWarn, CAT_AR, SEV_AR, _reset };
