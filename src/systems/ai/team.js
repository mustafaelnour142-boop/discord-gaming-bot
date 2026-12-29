'use strict';
/**
 * AI team: every provider knows the others' jobs and they work as one team.
 *  gemini  (main assistant)  — chat, knowledge, media, general questions
 *  gemini2 (admin assistant) — staff orders, server edits, moderation confirm
 *  groq    (fast classifier) — instant insult/spam classification, quick text
 * Shared per-guild context: every member records what it did/learned, so the
 * next one starts informed. runAsTeam() tries the best-suited member first
 * and hands the task to a teammate when it cannot solve it (error, empty,
 * disabled, capped) — with the failure reason passed along. Every handoff
 * is logged. Nothing here holds keys; providers.js still gates usage.
 */
const logger = require('../../utils/logger');
const { MUSTAFA_PERSONALITY } = require('./personality');

const MEMBERS = {
  gemini: { id: 'gemini', name: 'نُور (Gemini الرئيسي)', role: 'main-assistant',
    primary: 'chat', skills: ['chat', 'knowledge', 'media', 'general'],
    desc: 'المساعد الرئيسي: محادثة الأعضاء والمعرفة العامة والوسائط' },
  gemini2: { id: 'gemini2', name: 'حازم (مساعد الإدارة)', role: 'admin-assistant',
    primary: 'admin', skills: ['admin', 'moderation-confirm', 'server-edit', 'parse-command'],
    desc: 'مساعد الإدارة: أوامر الإدارة وتعديلات السيرفر وتأكيد الرقابة' },
  groq: { id: 'groq', name: 'برق (Groq السريع)', role: 'insult-moderation',
    primary: 'classify', skills: ['classify', 'moderation', 'quick-text'],
    desc: 'المصنّف السريع: كشف الشتائم والسبام فورًا بكل اللغات' },
  ovhcloud: { id: 'ovhcloud', name: 'سهم (OVHcloud الخاطف)', role: 'fast-chat-classify',
    primary: 'summarize', skills: ['summarize', 'classify', 'quick-text', 'chat', 'second-opinion'],
    desc: 'الملخّص الخاطف: تلخيص القنوات والمحادثات فورًا + تصنيف احتياطي (مجاني بدون مفتاح)' },
  sambanova: { id: 'sambanova', name: 'بصير (SambaNova)', role: 'fast-chat-classify',
    primary: 'analysis', skills: ['analysis', 'report', 'chat', 'classify', 'knowledge', 'second-opinion'],
    desc: 'المحلّل: تحليل السيرفر والتقارير والاقتراحات (مسار احتياطي مجاني لو حسابه طلب دفع)' },
  openrouter: { id: 'openrouter', name: 'بيان (OpenRouter)', role: 'chat-knowledge',
    primary: 'announce', skills: ['announce', 'knowledge', 'general', 'chat', 'summarize'],
    desc: 'كاتب الإعلانات والمعرفة: صياغة إعلانات جذابة وأسئلة معرفة عامة بنماذج مجانية' },
  mistral: { id: 'mistral', name: 'ترجمان (Mistral)', role: 'chat-translate',
    primary: 'translate', skills: ['translate', 'chat', 'summarize', 'knowledge'],
    desc: 'المترجم: ترجمة دقيقة بلغات كثيرة + محادثة وتلخيص احتياطي (Mistral Small مجانًا عبر OVHcloud)' },
  kilo: { id: 'kilo', name: 'حزّورة (Kilo)', role: 'quiz-general',
    primary: 'quiz', skills: ['quiz', 'general', 'knowledge', 'chat'],
    desc: 'صانع الأسئلة: أسئلة مسابقات ومعرفة عامة بنماذج مجانية (بدون مفتاح)' },
};
const IDS = Object.keys(MEMBERS);

/** Every real job in the bot and who owns it first (nobody idle, everybody backed up). */
const TASKS = {
  chat: { primary: 'gemini', label: 'محادثة الأعضاء' },
  knowledge: { primary: 'gemini', label: 'معرفة عامة' },
  media: { primary: 'gemini', label: 'وسائط' },
  admin: { primary: 'gemini2', label: 'أوامر الإدارة' },
  'moderation-confirm': { primary: 'gemini2', label: 'تأكيد الرقابة' },
  classify: { primary: 'groq', label: 'تصنيف الشتائم' },
  summarize: { primary: 'ovhcloud', label: 'تلخيص' },
  analysis: { primary: 'sambanova', label: 'تحليل وتقارير' },
  report: { primary: 'sambanova', label: 'تقارير' },
  announce: { primary: 'openrouter', label: 'صياغة إعلانات' },
  translate: { primary: 'mistral', label: 'ترجمة' },
  quiz: { primary: 'kilo', label: 'أسئلة ومسابقات' },
  'second-opinion': { primary: 'sambanova', label: 'رأي ثانٍ رقابة' }, // never Kilo: free prompts may be logged upstream
  'quick-text': { primary: 'ovhcloud', label: 'نصوص سريعة' },
  general: { primary: 'openrouter', label: 'أسئلة عامة' },
};

/**
 * Pure: who takes this task, load-balanced. The task's primary owner goes first
 * while fresh; among skilled teammates the least-used today goes first (primary
 * gets a small head-start bonus), so work spreads over the whole team instead of
 * hammering one quota. usage: { providerId: callsToday } or (id) => count.
 */
function route(task, preferredOrder = IDS, usage = null) {
  const order = [...new Set([...(preferredOrder || []), ...IDS])].filter((id) => MEMBERS[id]);
  const used = (id) => Math.max(0, Number(typeof usage === 'function' ? usage(id) : usage?.[id]) || 0);
  const skilled = order.filter((id) => MEMBERS[id].skills.includes(task));
  const score = (id) => used(id) - (TASKS[task]?.primary === id ? 3 : 0) - (MEMBERS[id].primary === task ? 1 : 0);
  const balanced = [...skilled].sort((a, b) => score(a) - score(b) || order.indexOf(a) - order.indexOf(b));
  return [...balanced, ...order.filter((id) => !skilled.includes(id))];
}

/* Work stats per guild/provider/day (in memory): what each teammate actually did. */
const work = new Map(); // guildId -> { providerId: {day,total,ok,fail,handoffs,byTask:{},lastTask,lastAt} }
const dayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function recordWork(guildId, id, task, ok, handedOff = false) {
  if (!MEMBERS[id]) return;
  const g = guildId || 'global';
  const all = work.get(g) || {};
  const today = dayKey();
  if (!all[id] || all[id].day !== today) all[id] = { day: today, total: 0, ok: 0, fail: 0, handoffs: 0, byTask: {}, lastTask: null, lastAt: 0 };
  const w = all[id];
  w.total++; if (ok) w.ok++; else w.fail++;
  if (handedOff) w.handoffs++;
  w.byTask[task] = (w.byTask[task] || 0) + 1;
  w.lastTask = task; w.lastAt = Date.now();
  work.set(g, all);
  if (work.size > 500) work.delete(work.keys().next().value);
}
function workToday(guildId) {
  const all = work.get(guildId || 'global') || {};
  const today = dayKey();
  return Object.fromEntries(IDS.map((id) => [id, all[id]?.day === today
    ? { ...all[id], byTask: { ...all[id].byTask } }
    : { day: today, total: 0, ok: 0, fail: 0, handoffs: 0, byTask: {}, lastTask: null, lastAt: 0 }]));
}

/** Team brief injected into every member's prompt so each knows the others' jobs. */
function teamBrief(selfId) {
  const lines = IDS.map((id) => `- ${MEMBERS[id].name} (${id}): ${MEMBERS[id].desc}`);
  return 'أنت جزء من فريق ذكاء اصطناعي واحد في بوت NEXORA، وزمايلك:\n' + lines.join('\n')
    + (selfId && MEMBERS[selfId] ? `\nدورك أنت: ${MEMBERS[selfId].desc}.` : '')
    + '\nلو مهمة خارج تخصصك أو ما قدرتش تحلها، قول بوضوح إن زميلك الأنسب هيكملها بدل ما تخترع إجابة؛ النظام هيمررها له تلقائيًا مع سياقك.'
    + '\n\n' + MUSTAFA_PERSONALITY;
}

/* Shared context per guild: recent team notes (what happened, who handled it). */
const notes = new Map(); // guildId -> [{at, by, task, text}]
const MAX_NOTES = 30;
function share(guildId, by, task, text) {
  if (!guildId || !text) return;
  const list = notes.get(guildId) || [];
  list.push({ at: Date.now(), by: MEMBERS[by] ? by : 'system', task: String(task || ''), text: String(text).slice(0, 300) });
  while (list.length > MAX_NOTES) list.shift();
  notes.set(guildId, list);
  if (notes.size > 500) notes.delete(notes.keys().next().value);
}
function contextFor(guildId, limit = 6) {
  const list = (notes.get(guildId) || []).slice(-limit);
  if (!list.length) return '';
  return 'آخر ما عمله فريق الـAI في السيرفر ده:\n'
    + list.map((n) => `- [${MEMBERS[n.by]?.name || n.by}] ${n.text}`).join('\n');
}

/**
 * Run a task as a team. attempts: { gemini: async (handoff) => result, ... }
 * A member "cannot solve it" by throwing or returning null/'' — the next
 * teammate gets { from, reason } so it knows what already failed.
 * Returns { by, result, handoffs } or { by: null, result: null, handoffs }.
 */
async function runAsTeam({ guildId = null, task = 'chat', attempts = {}, order = null, note = null, usage = null }) {
  const chain = route(task, order || IDS, usage).filter((id) => typeof attempts[id] === 'function');
  const handoffs = [];
  let handoff = null;
  // «غرفة-الفريق»: report the conversation (ask/solved/failed; routine done
  // only at verbosity 'all'). Lazy require avoids a load cycle (teamRoom
  // requires this module lazily too); report() itself no-ops without a room,
  // dedupes and caps, and never throws.
  const report = (event) => { try { require('./teamRoom').report(guildId, event); } catch { /* room must never break the task */ } };
  for (let i = 0; i < chain.length; i++) {
    const id = chain[i];
    try {
      const result = await attempts[id](handoff);
      if (result != null && String(result).trim() !== '') {
        recordWork(guildId, id, task, true, handoffs.length > 0);
        if (handoffs.length) {
          logger.info(`[ai-team] task=${task} guild=${guildId} solved by ${id} after handoff from ${handoffs.map((h) => h.from).join('>')}`);
          report({ kind: 'solved', by: id, task, from: handoffs[handoffs.length - 1].from });
        } else {
          report({ kind: 'done', by: id, task });
        }
        if (note) share(guildId, id, task, typeof note === 'function' ? note(result, id) : note);
        return { by: id, result, handoffs };
      }
      recordWork(guildId, id, task, false);
      handoff = { from: id, reason: 'empty' };
    } catch (e) {
      recordWork(guildId, id, task, false);
      handoff = { from: id, reason: String(e.message || e).slice(0, 160) };
      logger.warn(`[ai-team] ${id} could not solve task=${task} guild=${guildId}: ${handoff.reason} — handing to teammate`);
    }
    handoffs.push(handoff);
    if (i + 1 < chain.length) report({ kind: 'ask', from: id, to: chain[i + 1], task, reason: handoff.reason });
  }
  if (chain.length) report({ kind: 'failed', task, chain });
  return { by: null, result: null, handoffs };
}

function _reset() { notes.clear(); work.clear(); }
module.exports = { MEMBERS, IDS, TASKS, route, teamBrief, share, contextFor, runAsTeam, recordWork, workToday, _reset, _notes: notes };
