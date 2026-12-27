'use strict';
/**
 * Cheap local moderation prefilter (no network). Decides whether a message is suspicious enough to spend a Gemini call on it.
 * Handles Arabic (all dialects, diacritics, tatweel, letter variants), Arabizi, English, German and obfuscation:
 * repeated letters (كلبببب, fuuuck), spaced / dotted letters (f.u.c.k, ك ل ب), leetspeak (sh1t, b!tch), masked vowels (f*ck),
 * zero-width characters and look-alike Cyrillic letters. Pure and synchronous: everything here is unit-tested.
 */
const W = require('./wordlists');

const ZW = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\uFE0F]/g;
const AR_DIAC = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g; // harakat, Quranic marks, tatweel
const CYR = { 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'к': 'k', 'м': 'm', 'т': 't', 'в': 'b', 'н': 'h' };
const LEET = { '0': 'o', '1': 'i', '!': 'i', '|': 'i', '3': 'e', '4': 'a', '@': 'a', '$': 's', '5': 's', '7': 't', '€': 'e', '¡': 'i' };

function base(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(ZW, '')
    .replace(/<a?:[\w~]+:\d+>/g, ' ') // custom emoji
    .replace(/https?:\/\/\S+/g, ' ') // links are AutoMod's job
    .replace(/[а-яі]/g, (ch) => CYR[ch] || ch);
}
function normArabic(s) {
  return String(s).replace(AR_DIAC, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/گ/g, 'ك').replace(/ڤ/g, 'ف').replace(/چ/g, 'ج').replace(/پ/g, 'ب').replace(/ک/g, 'ك').replace(/ی/g, 'ي');
}
function normGerman(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/ı/g, 'i'); }
function leet(s) { return s.replace(/[013457!|@$€¡]/g, (ch) => LEET[ch]); }

/** Pure: the three normalized views of a message. */
function views(text) {
  const b = base(text);
  return { arabic: normArabic(b), arabizi: normGerman(b), latin: leet(normGerman(b)) };
}

const esc = (c) => c.replace(/[.*+?^$\{}()|[\]\\]/g, '\\$&');
const SEP = '[^\\p{L}]{0,2}'; // between letters of one word: "f.u.c.k", "ك ل ب", "ك1س2م3ك" (digits/symbols as separators)
const WSEP = '[^\\p{L}\\p{N}]{0,4}'; // between words of a phrase ("fuckyou" too)
const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);
const AR_PRE = '(?:وال|بال|فال|يال|لل|ال|يا|و|ف|ب|ل)?';
const AR_SUF = '(?:ها|هم|كم|كي|ين|ون|ات|ه|ك|ي|و)?';
const LAT_SUF = '(?:s|es|er|ers|ed|ing|in|y|ies|en|e|z)?';

/** Pure: regex for one term. Letters may repeat; words of >= 4 letters (3 in Arabic) may be spaced/dotted; Latin vowels may be masked with * or #. */
function termRegex(term, kind, noAffix = false, keepDouble = false, prefix = null) {
  const words = term.split(' ').filter(Boolean);
  const word = (w) => {
    const letters = keepDouble ? [...w] : [...w].filter((ch, i, a) => i === 0 || ch !== a[i - 1]); // collapse doubled letters: "ass" → a+s+
    const spaced = kind === 'arabic' ? letters.length >= 3 : letters.length >= 4;
    return letters.map((ch) => (kind === 'latin' && VOWELS.has(ch) ? '(?:' + esc(ch) + '+|[*#])' : esc(ch) + '+')).join(spaced ? SEP : '');
  };
  // Arabic compounds are written with and without the article: "ابن الحرام" = "ابن حرام", "ابن الكلب" = "ابن كلب".
  // Make ال optional on every word after the first so one list entry covers both spellings.
  const body = kind === 'arabic'
    ? words.map((w, i) => (i === 0 ? word(w) : '(?:ا+ل+)?' + word(w.startsWith('ال') && w.length > 3 ? w.slice(2) : w))).join(WSEP)
    : words.map(word).join(WSEP);
  if (kind === 'arabic') return new RegExp('(?<![\\p{L}\\p{N}])' + (prefix || (noAffix ? '' : AR_PRE)) + body + (noAffix ? '' : AR_SUF) + '(?![\\p{L}\\p{N}])', 'u');
  return new RegExp('(?<![\\p{L}\\p{N}])' + body + (noAffix ? '' : LAT_SUF) + '(?![\\p{L}\\p{N}])', 'u');
}

const compiled = { arabic: null, arabizi: null, latin: null };
function lists() {
  if (!compiled.arabic) for (const k of Object.keys(compiled)) compiled[k] = W[k].map((e) => ({ ...e, re: termRegex(e.t, k, e.noAffix, e.keepDouble), reYa: k === 'arabic' && !e.noAffix ? termRegex(e.t, k, false, false, 'يا') : null }));
  return compiled;
}

/** Pure: a normalized key of a message (used for false-alarm exceptions and dedupe). */
function key(text) {
  const v = views(text);
  return (/[\u0600-\u06FF]/.test(v.arabic) ? v.arabic : v.latin).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/(\p{L})\1+/gu, '$1').trim().slice(0, 200);
}

const isArabic = (s) => /[\u0600-\u06FF]/.test(s);
const SUSPICIOUS = 0.45;

/**
 * Pure: scan a message.
 * opts.extraWords: staff list (weight 0.7, category "other"); opts.allowWords: staff allowlist (terms never counted);
 * opts.falseAlarms: { term: count } learned from "False alarm" clicks (non-strong terms with >= 3 lose half their weight).
 * Returns { suspicious, score, unambiguous, directed, hits: [{ term, c, w, strong }], categories, key }.
 */
function scan(text, opts = {}) {
  const v = views(text);
  const allow = new Set((opts.allowWords || []).map((w) => key(w)).filter(Boolean));
  const fa = opts.falseAlarms || {};
  const hits = [];
  const L = lists();
  const take = (e, view) => {
    if (allow.size && allow.has(key(e.t))) return;
    if (!e.re.test(view)) return;
    let w = e.w;
    if (!e.strong && (fa[e.t] || 0) >= 3) w = w / 2;
    hits.push({ term: e.t, c: e.c, w, strong: Boolean(e.strong), clear: Boolean(e.clear), ya: Boolean(e.reYa && e.reYa.test(view)) });
  };
  for (const e of L.arabic) take(e, v.arabic);
  for (const e of L.arabizi) take(e, v.arabizi);
  for (const e of L.latin) take(e, v.latin);
  for (const raw of opts.extraWords || []) {
    const t = String(raw || '').trim().toLowerCase(); if (!t || t.length > 60 || allow.has(key(t))) continue;
    const ar = isArabic(t);
    let re; try { re = termRegex(ar ? normArabic(t) : leet(normGerman(t)), ar ? 'arabic' : 'latin'); } catch { continue; }
    if (re.test(ar ? v.arabic : v.latin)) hits.push({ term: t, c: 'other', w: 0.7, strong: false, custom: true });
  }
  // a phrase hit also matches its own words ("ابن الكلب" ⊃ "كلب"): drop hits whose term is inside a longer hit
  const k2 = (t) => key(t).replace(/ /g, '');
  const dedup = hits.filter((h, i) => !hits.some((o, j) => o !== h && ((k2(o.term).length > k2(h.term).length && k2(o.term).includes(k2(h.term))) || (j < i && k2(o.term) === k2(h.term)))));
  const directed = W.DIRECTED.arabic.test(v.arabic) || W.DIRECTED.latin.test(v.latin) || /<@!?\d+>/.test(String(text || '')) || dedup.some((h) => h.ya);
  const top = dedup.reduce((m, h) => Math.max(m, h.w), 0);
  let score = top ? top + (directed ? 0.3 : 0) + Math.min(0.2, (dedup.length - 1) * 0.1) : 0;
  score = Math.round(Math.min(1, score) * 100) / 100;
  const selfDirected = /امك|ابوك|اختك|دينك|كسك|زبك|طيزك|انيكك|بنيكك|omak|okhtak|teezak|you|dich|deine|yourself/;
  // clear = a compound phrase that is an insult by itself ("ابن حرام" needs no يا/انت to be aimed at someone)
  const unambiguous = dedup.some((h) => h.strong && h.w >= 0.85 && (directed || h.clear || selfDirected.test(h.term)));
  return { suspicious: score >= SUSPICIOUS, score, unambiguous, directed, hits: dedup, categories: [...new Set(dedup.map((h) => h.c))], key: key(text) };
}

module.exports = { scan, views, key, termRegex, normArabic, SUSPICIOUS };
