'use strict';
/**
 * Cheap, offline question classification (no extra API call). The result is a HINT for the model and the source picker:
 *   server  - about this Discord server (channels, roles, rules, tickets, staff, events, shop)
 *   bot     - about the bot itself (commands, how to use a feature)
 *   current - needs live / recent info (news, new releases, today's prices, scores, "latest") → web search
 *   general - general knowledge from the model (science, history, coding, football history, translation, chat ...)
 *   mixed   - combines server/bot with general or current info (e.g. "best protection system for Discord" + this server's config)
 * Also detects the language (ar / de / en) and whether it is about Fortnite (cosmetics, shop, stats tools).
 */
const SERVER = /(سيرفر|السيرفر|سرفر|السرفر|قناة|القناة|قنوات|روم|الروم|رومات|رتبة|الرتبة|رتب|رول|الرول|رولات|قوانين|القوانين|قواعد|تكت|التكت|تذكرة|التذكرة|تذاكر|الإدارة|الادارة|ادارة|مشرف|المشرفين|أدمن|ادمن|الأدمن|ستاف|بطولة|البطولة|بطولات|فعالية|فعاليات|ايفنت|متجر السيرفر|الكوينز|كوينز|عملات|لفل|ليفل|المستوى|ترحيب|حماية|الحماية|سبام|تحذير|تحذيرات|باند|بان|ميوت|كيك|\bserver\b|channel|\broles?\b|\brules?\b|ticket|staff|moderat|\bmods?\b|\badmins?\b|tournament|\bevents?\b|giveaway|\bcoins?\b|\blevel|welcome|protection|anti-?spam|\bwarns?\b|\bkanal|\brolle|regeln|turnier|schutz)/i;
const BOT = /(البوت|بوت|الامر|الأمر|امر|أمر|أوامر|اوامر|كوماند|الاوامر|الأوامر|كيف استخدم|كيف أستخدم|\bbot\b|commands?|slash|befehl|\/[a-z][a-z0-9_-]{1,31}\b)/i;
const CURRENT = /(اليوم|الحين|الحين|هالأيام|هالايام|حاليا|حالياً|الآن|الان|آخر الأخبار|اخر الاخبار|أخبار|اخبار|جديد|الجديد|الجديدة|نزلت|ينزل|تنزل|موعد|متى ينزل|متى تنزل|كم سعر|سعر|أسعار|اسعار|نتيجة|نتائج|مباراة|ماتش|ترتيب|الدوري|هذا الأسبوع|هذا الشهر|هذي السنة|هذه السنة|\b20[2-3]\d\b|latest|\bnews\b|today|tonight|right now|currently|this (week|month|year)|\bnew\b|release(d)?|launch|price|cost|score|result|standings|patch notes|update|aktuell|heute|neu(e|es|en)?\b|preis|nachrichten|ergebnis|tabelle)/i;
const GENERAL_ADVICE = /(أفضل|افضل|احسن|أحسن|مقارنة|قارن|نصائح|نصيحة|ايش الفرق|وش الفرق|best|compare|comparison|vs\.?|versus|tips|recommend|advice|beste|vergleich|tipps)/i;
const FORTNITE = /(فورتنايت|فورت|سكن|سكنات|المتجر|ستاتس|فيباكس|في باكس|v-?bucks|fortnite|\bskin|item shop|battle pass|باتل باس|zero build|زيرو بيلد)/i;
const DE = /[äöüß]|\b(wie|was|warum|wann|wo|ist|sind|der|die|das|und|ich|du|nicht|ein|eine|kannst|bitte|gibt)\b/i;

function language(text) {
  const s = String(text || '');
  const ar = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const lat = (s.match(/[A-Za-z]/g) || []).length;
  if (ar && ar >= lat / 3) return 'ar';
  if (DE.test(s) && !/\b(the|what|how|is it|you)\b/i.test(s)) return 'de';
  return 'en';
}

/** Pure. Returns { kind, lang, fortnite, signals: { server, bot, current, advice } }. */
function classify(question) {
  const q = String(question || '');
  const signals = { server: SERVER.test(q), bot: BOT.test(q), current: CURRENT.test(q), advice: GENERAL_ADVICE.test(q) };
  const fortnite = FORTNITE.test(q);
  const local = signals.server || signals.bot;
  let kind;
  if (local && (signals.advice || signals.current)) kind = 'mixed';
  else if (signals.server) kind = 'server';
  else if (signals.bot) kind = 'bot';
  else if (signals.current) kind = 'current';
  else kind = 'general';
  return { kind, lang: language(q), fortnite, signals };
}

/** Human readable guidance for the prompt. */
function guidance(c) {
  const G = {
    server: 'Server question: answer ONLY from the SERVER KNOWLEDGE / retrieved context and the server tools (find_channel, role_info, read_rules, search_knowledge ...). Never invent channels, roles or rules.',
    bot: 'Bot question: answer from the BOT DOCS (search_knowledge / find_command). Give the exact command syntax and who may use it.',
    current: 'Current-info question: call web_search first, answer from its results and cite the source links. If search is unavailable say so and give what you know as possibly outdated.',
    general: 'General-knowledge question: answer from your own knowledge, clearly and correctly. No server link is needed. Use web_search only if the answer may have changed recently.',
    mixed: 'Mixed question: combine general knowledge / web results WITH this server\'s real data (tools / retrieved context). Keep the two clearly apart (e.g. "in general..." vs "in this server...").',
  };
  return 'QUESTION TYPE (heuristic, may be wrong): ' + c.kind + (c.fortnite ? ' + Fortnite' : '') + ' — ' + G[c.kind];
}

module.exports = { classify, language, guidance };
