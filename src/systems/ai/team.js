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

const MEMBERS = {
  gemini: { id: 'gemini', name: 'Gemini الرئيسي', role: 'main-assistant',
    skills: ['chat', 'knowledge', 'media', 'general', 'translate', 'summarize'],
    desc: 'المساعد الرئيسي: محادثة ومعرفة عامة ووسائط وترجمة وتلخيص' },
  gemini2: { id: 'gemini2', name: 'مساعد الإدارة', role: 'admin-assistant',
    skills: ['admin', 'moderation-confirm', 'server-edit', 'parse-command', 'report'],
    desc: 'مساعد الإدارة: أوامر الإدارة وتعديلات السيرفر وتأكيد الرقابة والتقارير' },
  groq: { id: 'groq', name: 'Groq السريع', role: 'insult-moderation',
    skills: ['classify', 'moderation', 'quick-text', 'chat'],
    desc: 'المصنّف السريع: كشف الشتائم والسبام فورًا بكل اللغات ونصوص سريعة' },
  cerebras: { id: 'cerebras', name: 'Cerebras الخاطف', role: 'fast-chat-classify',
    skills: ['classify', 'quick-text', 'chat', 'summarize'],
    desc: 'الأسرع في الرد: محادثة وتصنيف وتلخيص فوري' },
  sambanova: { id: 'sambanova', name: 'SambaNova', role: 'fast-chat-classify',
    skills: ['chat', 'classify', 'quick-text', 'knowledge'],
    desc: 'محادثة وتصنيف سريع بنماذج Llama كبيرة' },
  openrouter: { id: 'openrouter', name: 'OpenRouter', role: 'chat-knowledge',
    skills: ['chat', 'knowledge', 'general', 'translate', 'summarize'],
    desc: 'نماذج مجانية متنوعة: معرفة عامة ومحادثة وترجمة وتلخيص' },
  mistral: { id: 'mistral', name: 'Mistral', role: 'chat-translate',
    skills: ['chat', 'translate', 'summarize', 'knowledge', 'general'],
    desc: 'محادثة وترجمة وتلخيص بلغات كثيرة' },
  huggingface: { id: 'huggingface', name: 'Hugging Face', role: 'chat-translate-classify',
    skills: ['chat', 'translate', 'classify', 'summarize'],
    desc: 'نماذج مفتوحة: محادثة وترجمة وتصنيف' },
};
const IDS = Object.keys(MEMBERS);

/** Pure: who should take this task first (skill match), then the rest as backup. */
function route(task, preferredOrder = IDS) {
  const order = [...new Set([...(preferredOrder || []), ...IDS])].filter((id) => MEMBERS[id]);
  const skilled = order.filter((id) => MEMBERS[id].skills.includes(task));
  return [...skilled, ...order.filter((id) => !skilled.includes(id))];
}

/** Team brief injected into every member's prompt so each knows the others' jobs. */
function teamBrief(selfId) {
  const lines = IDS.map((id) => `- ${MEMBERS[id].name} (${id}): ${MEMBERS[id].desc}`);
  return 'أنت جزء من فريق ذكاء اصطناعي واحد في بوت NEXORA، وزمايلك:\n' + lines.join('\n')
    + (selfId && MEMBERS[selfId] ? `\nدورك أنت: ${MEMBERS[selfId].desc}.` : '')
    + '\nلو مهمة خارج تخصصك أو ما قدرتش تحلها، قول بوضوح إن زميلك الأنسب هيكملها بدل ما تخترع إجابة؛ النظام هيمررها له تلقائيًا مع سياقك.';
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
async function runAsTeam({ guildId = null, task = 'chat', attempts = {}, order = null, note = null }) {
  const chain = route(task, order || IDS).filter((id) => typeof attempts[id] === 'function');
  const handoffs = [];
  let handoff = null;
  for (const id of chain) {
    try {
      const result = await attempts[id](handoff);
      if (result != null && String(result).trim() !== '') {
        if (handoffs.length) logger.info(`[ai-team] task=${task} guild=${guildId} solved by ${id} after handoff from ${handoffs.map((h) => h.from).join('>')}`);
        if (note) share(guildId, id, task, typeof note === 'function' ? note(result, id) : note);
        return { by: id, result, handoffs };
      }
      handoff = { from: id, reason: 'empty' };
    } catch (e) {
      handoff = { from: id, reason: String(e.message || e).slice(0, 160) };
      logger.warn(`[ai-team] ${id} could not solve task=${task} guild=${guildId}: ${handoff.reason} — handing to teammate`);
    }
    handoffs.push(handoff);
  }
  return { by: null, result: null, handoffs };
}

function _reset() { notes.clear(); }
module.exports = { MEMBERS, IDS, route, teamBrief, share, contextFor, runAsTeam, _reset, _notes: notes };
