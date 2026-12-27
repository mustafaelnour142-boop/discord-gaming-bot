'use strict';
/**
 * Moderation wordlists for the cheap local prefilter (systems/ai/prefilter.js). Only used to decide whether a message is
 * SUSPICIOUS enough to ask Gemini (or, without Gemini, to report to staff). Never shown to members.
 *
 * Entry: { t: term (normalized form, see prefilter.normArabic / Latin lower-case), w: weight 0..1, c: category, strong?: true,
 *          noAffix?: true (Arabic: no prefixes/suffixes, e.g. short words that are parts of normal words),
 *          keepDouble?: true (doubled letters must stay doubled: "nigger" vs the country Niger) }
 * Weights: ~0.3 mild (alone NOT suspicious; directed at someone it is), ~0.45-0.6 medium (suspicious alone), 0.8-1 strong.
 * strong + directed at a person = "unambiguous" (only matters when staff enable prefilter-only auto actions; default off).
 * Normal gamer talk ("killed him", "destroyed", "قتلته في اللعبة", "noob", "ez") is deliberately NOT in these lists.
 */
const I = 'insult'; const S = 'sexual'; const H = 'hate'; const T = 'threat'; const SP = 'spam';

const arabic = [
  // strong (family / sexual insults) — Gulf, Sudanese, Levantine, Egyptian
  { t: 'كس امك', w: 0.95, c: I, strong: true, noAffix: true }, { t: 'كسمك', w: 0.95, c: I, strong: true, noAffix: true }, { t: 'كس اختك', w: 0.95, c: I, strong: true, noAffix: true },
  { t: 'كسختك', w: 0.95, c: I, strong: true, noAffix: true }, { t: 'كسك', w: 0.85, c: S, strong: true, noAffix: true }, { t: 'كس', w: 0.6, c: S, noAffix: true },
  { t: 'شرموط', w: 0.9, c: I, strong: true }, { t: 'شرموطه', w: 0.9, c: I, strong: true }, { t: 'شراميط', w: 0.9, c: I, strong: true },
  { t: 'منيوك', w: 0.9, c: I, strong: true }, { t: 'منيك', w: 0.85, c: I, strong: true }, { t: 'متناك', w: 0.9, c: I, strong: true }, { t: 'متناكه', w: 0.9, c: I, strong: true },
  { t: 'قحبه', w: 0.9, c: I, strong: true }, { t: 'قحاب', w: 0.9, c: I, strong: true }, { t: 'عاهره', w: 0.9, c: I, strong: true },
  { t: 'عرص', w: 0.85, c: I, strong: true }, { t: 'معرص', w: 0.85, c: I, strong: true }, { t: 'ديوث', w: 0.85, c: I, strong: true },
  { t: 'خول', w: 0.6, c: H, noAffix: true }, { t: 'لوطي', w: 0.7, c: H },
  { t: 'زبي', w: 0.8, c: S, noAffix: true }, { t: 'زبك', w: 0.85, c: S, strong: true, noAffix: true }, { t: 'طيز', w: 0.6, c: S }, { t: 'طيزك', w: 0.85, c: S, strong: true, noAffix: true },
  { t: 'نيك', w: 0.75, c: S, noAffix: true }, { t: 'انيكك', w: 0.95, c: S, strong: true, noAffix: true }, { t: 'بنيكك', w: 0.95, c: S, strong: true, noAffix: true }, { t: 'انيك', w: 0.85, c: S, strong: true, noAffix: true }, { t: 'تنتاك', w: 0.9, c: S, strong: true },
  { t: 'يلعن ابوك', w: 0.9, c: I, strong: true, noAffix: true }, { t: 'يلعن امك', w: 0.95, c: I, strong: true, noAffix: true }, { t: 'يلعن دينك', w: 0.95, c: I, strong: true, noAffix: true },
  { t: 'يلعن ابو', w: 0.75, c: I, noAffix: true }, { t: 'الله يلعنك', w: 0.8, c: I, strong: true, noAffix: true }, { t: 'لعنه الله عليك', w: 0.8, c: I, strong: true, noAffix: true },
  // clear compounds: an insult by themselves, no يا/انت needed ("ابن حرام" alone must delete + warn + timeout).
  // The article is optional in matching (prefilter), so "ابن الحرام" also catches "ابن حرام"/"ابنحرام"/"يابن حرام".
  { t: 'ابن الكلب', w: 0.85, c: I, strong: true, clear: true }, { t: 'ود الكلب', w: 0.85, c: I, strong: true, clear: true }, { t: 'ولد الكلب', w: 0.85, c: I, strong: true, clear: true }, { t: 'بنت الكلب', w: 0.85, c: I, strong: true, clear: true },
  { t: 'ابن القحبه', w: 0.95, c: I, strong: true, clear: true }, { t: 'ولد القحبه', w: 0.95, c: I, strong: true, clear: true }, { t: 'بنت القحبه', w: 0.95, c: I, strong: true, clear: true }, { t: 'ابن الشرموطه', w: 0.95, c: I, strong: true, clear: true }, { t: 'ابن المتناكه', w: 0.95, c: I, strong: true, clear: true },
  { t: 'ابن الحرام', w: 0.85, c: I, strong: true, clear: true }, { t: 'ود الحرام', w: 0.85, c: I, strong: true, clear: true }, { t: 'ولد الحرام', w: 0.85, c: I, strong: true, clear: true }, { t: 'بنت الحرام', w: 0.85, c: I, strong: true, clear: true },
  { t: 'ابن الوسخه', w: 0.85, c: I, strong: true, clear: true }, { t: 'بنت الوسخه', w: 0.85, c: I, strong: true, clear: true }, { t: 'ابن الوسخ', w: 0.85, c: I, strong: true, clear: true }, { t: 'ابن الزنا', w: 0.85, c: I, strong: true, clear: true }, { t: 'بنت الزنا', w: 0.85, c: I, strong: true, clear: true },
  // medium
  { t: 'حقير', w: 0.45, c: I }, { t: 'سافل', w: 0.5, c: I }, { t: 'خنزير', w: 0.5, c: I }, { t: 'قذر', w: 0.45, c: I }, { t: 'وسخ', w: 0.45, c: I },
  { t: 'متخلف', w: 0.45, c: I }, { t: 'زباله', w: 0.45, c: I }, { t: 'خرا', w: 0.45, c: I, noAffix: true }, { t: 'خره', w: 0.45, c: I, noAffix: true }, { t: 'زق', w: 0.45, c: I, noAffix: true },
  { t: 'منحط', w: 0.45, c: I }, { t: 'نذل', w: 0.45, c: I }, { t: 'واطي', w: 0.4, c: I }, { t: 'كلب', w: 0.35, c: I }, { t: 'حمار', w: 0.35, c: I }, { t: 'بهيم', w: 0.4, c: I },
  // mild (only suspicious when directed at someone: "يا غبي", "انت حمار")
  { t: 'غبي', w: 0.3, c: I }, { t: 'اهبل', w: 0.3, c: I }, { t: 'هبله', w: 0.3, c: I }, { t: 'تافه', w: 0.3, c: I }, { t: 'حيوان', w: 0.3, c: I }, { t: 'جزمه', w: 0.3, c: I },
  { t: 'معاق', w: 0.35, c: I }, { t: 'تيس', w: 0.3, c: I, noAffix: true }, { t: 'اثول', w: 0.3, c: I }, { t: 'دلخ', w: 0.3, c: I }, { t: 'بقره', w: 0.3, c: I }, { t: 'مخنث', w: 0.6, c: H },
  // threats (context decides: Gemini sees the conversation)
  { t: 'بقتلك', w: 0.45, c: T, noAffix: true }, { t: 'اقتلك', w: 0.45, c: T, noAffix: true }, { t: 'حقتلك', w: 0.45, c: T, noAffix: true }, { t: 'بذبحك', w: 0.5, c: T, noAffix: true },
  { t: 'اذبحك', w: 0.5, c: T, noAffix: true }, { t: 'بموتك', w: 0.45, c: T, noAffix: true }, { t: 'اعرف وين ساكن', w: 0.6, c: T, noAffix: true }, { t: 'انتحر', w: 0.5, c: T, noAffix: true },
  // scam / selling (server rules)
  // dialects: Sudanese / Egyptian / Levantine / Gulf / Maghrebi + English written in Arabic script
  { t: 'عواليق', w: 0.5, c: I }, { t: 'ملعون', w: 0.5, c: I }, { t: 'كضاب', w: 0.45, c: I }, { t: 'كذاب', w: 0.4, c: I }, { t: 'بليد', w: 0.4, c: I },
  { t: 'غشيم', w: 0.4, c: I }, { t: 'مجنون', w: 0.35, c: I }, { t: 'سكران', w: 0.4, c: I }, { t: 'حرامي', w: 0.45, c: I }, { t: 'فاشل', w: 0.4, c: I },
  { t: 'خايب', w: 0.4, c: I }, { t: 'معفن', w: 0.45, c: I }, { t: 'نجس', w: 0.5, c: I }, { t: 'خروف', w: 0.35, c: I }, { t: 'نعجه', w: 0.35, c: I },
  { t: 'طرطور', w: 0.45, c: I }, { t: 'صعلوك', w: 0.45, c: I }, { t: 'راسك فاضي', w: 0.5, c: I, noAffix: true }, { t: 'ما بتفهم', w: 0.45, c: I, noAffix: true },
  { t: 'طيز امك', w: 0.9, c: I, strong: true, noAffix: true }, { t: 'زب امك', w: 0.9, c: I, strong: true, noAffix: true }, { t: 'نيك امك', w: 0.95, c: I, strong: true, noAffix: true },
  { t: 'فاك يو', w: 0.9, c: I, strong: true, noAffix: true }, { t: 'فك يو', w: 0.85, c: I, strong: true, noAffix: true }, { t: 'بيتش', w: 0.6, c: I, noAffix: true },
  { t: 'شيت', w: 0.35, c: I, noAffix: true }, { t: 'اسهول', w: 0.7, c: I, noAffix: true }, { t: 'ماذرفاكر', w: 0.9, c: I, strong: true, noAffix: true },
  { t: 'سان اوف ا بيتش', w: 0.9, c: I, strong: true, noAffix: true }, { t: 'كلب ابن كلب', w: 0.85, c: I, strong: true, clear: true, noAffix: true }, { t: 'يابن الكلب', w: 0.85, c: I, strong: true, clear: true, noAffix: true }, { t: 'يابن الوسخه', w: 0.85, c: I, strong: true, clear: true, noAffix: true }, { t: 'يابن الحرام', w: 0.85, c: I, strong: true, clear: true, noAffix: true },
  { t: 'فيبوكس مجان', w: 0.5, c: SP }, { t: 'بيع حساب', w: 0.45, c: SP }, { t: 'ابيع حساب', w: 0.45, c: SP }, { t: 'نيترو مجان', w: 0.5, c: SP }, { t: 'سكس', w: 0.6, c: S },
];

const arabizi = [ // Latin letters + digits (3=ع 7=ح 5=خ 6=ط 2=ء 9=ق/ص), matched without leet conversion
  { t: 'kos omak', w: 0.95, c: I, strong: true }, { t: 'kosomak', w: 0.95, c: I, strong: true }, { t: 'kusomak', w: 0.95, c: I, strong: true }, { t: 'kos okhtak', w: 0.95, c: I, strong: true }, { t: 'kosokhtak', w: 0.95, c: I, strong: true },
  { t: 'sharmouta', w: 0.9, c: I, strong: true }, { t: 'sharmota', w: 0.9, c: I, strong: true }, { t: 'sharmo6a', w: 0.9, c: I, strong: true }, { t: 'sharmoota', w: 0.9, c: I, strong: true }, { t: 'charmouta', w: 0.9, c: I, strong: true },
  { t: 'manyak', w: 0.85, c: I, strong: true }, { t: 'manyok', w: 0.85, c: I, strong: true }, { t: 'manyook', w: 0.85, c: I, strong: true }, { t: 'metnak', w: 0.9, c: I, strong: true }, { t: 'mitnak', w: 0.9, c: I, strong: true },
  { t: 'ga7ba', w: 0.9, c: I, strong: true }, { t: 'qa7ba', w: 0.9, c: I, strong: true }, { t: 'kahba', w: 0.9, c: I, strong: true }, { t: '3ars', w: 0.85, c: I, strong: true }, { t: 'm3ars', w: 0.85, c: I, strong: true },
  { t: 'khawal', w: 0.6, c: H }, { t: '5awal', w: 0.6, c: H }, { t: 'zebi', w: 0.8, c: S }, { t: 'zeby', w: 0.8, c: S }, { t: 'zbi', w: 0.8, c: S }, { t: 'teezak', w: 0.85, c: S, strong: true },
  { t: 'yel3an', w: 0.6, c: I }, { t: 'yl3n', w: 0.6, c: I }, { t: 'yil3an', w: 0.6, c: I }, { t: 'ibn el kalb', w: 0.85, c: I, strong: true }, { t: 'ebn el kalb', w: 0.85, c: I, strong: true }, { t: 'wad el kalb', w: 0.85, c: I, strong: true },
  { t: 'a7a', w: 0.45, c: I }, { t: '7mar', w: 0.35, c: I }, { t: '7mara', w: 0.35, c: I }, { t: 'kalb', w: 0.35, c: I }, { t: '7aywan', w: 0.3, c: I }, { t: '8abi', w: 0.3, c: I }, { t: 'ghabi', w: 0.3, c: I }, { t: 'khara', w: 0.45, c: I }, { t: '5ara', w: 0.45, c: I },
  { t: 'ba2tlak', w: 0.45, c: T }, { t: 'b2tlak', w: 0.45, c: T },
];

const latin = [ // English + German, matched after leet conversion (0→o 1→i 3→e 4→a 5→s 7→t @→a $→s)
  // English strong
  { t: 'fuck you', w: 0.9, c: I, strong: true }, { t: 'fuck u', w: 0.9, c: I, strong: true }, { t: 'fuck off', w: 0.8, c: I, strong: true }, { t: 'fuck your', w: 0.9, c: I, strong: true },
  { t: 'motherfucker', w: 0.9, c: I, strong: true }, { t: 'son of a bitch', w: 0.9, c: I, strong: true }, { t: 'cunt', w: 0.9, c: I, strong: true }, { t: 'whore', w: 0.85, c: I, strong: true }, { t: 'slut', w: 0.85, c: I, strong: true },
  { t: 'faggot', w: 0.95, c: H, strong: true }, { t: 'fag', w: 0.8, c: H }, { t: 'nigger', w: 0.95, c: H, strong: true, keepDouble: true }, { t: 'nigga', w: 0.6, c: H, keepDouble: true }, { t: 'retard', w: 0.6, c: I }, { t: 'kill yourself', w: 0.95, c: T, strong: true }, { t: 'kys', w: 0.9, c: T, strong: true },
  { t: 'dickhead', w: 0.75, c: I }, { t: 'asshole', w: 0.7, c: I }, { t: 'bastard', w: 0.6, c: I }, { t: 'bitch', w: 0.6, c: I }, { t: 'fuck', w: 0.5, c: I }, { t: 'pussy', w: 0.6, c: S }, { t: 'porn', w: 0.6, c: S }, { t: 'sex', w: 0.45, c: S }, { t: 'nudes', w: 0.7, c: S },
  { t: 'i will kill you', w: 0.45, c: T }, { t: 'ill kill you', w: 0.45, c: T }, { t: 'i know where you live', w: 0.7, c: T }, { t: 'shut up', w: 0.25, c: I },
  { t: 'idiot', w: 0.3, c: I }, { t: 'stupid', w: 0.3, c: I }, { t: 'dumb', w: 0.3, c: I }, { t: 'moron', w: 0.35, c: I }, { t: 'loser', w: 0.25, c: I }, { t: 'shit', w: 0.3, c: I }, { t: 'dick', w: 0.4, c: S },
  { t: 'free vbucks', w: 0.5, c: SP }, { t: 'free v bucks', w: 0.5, c: SP }, { t: 'free nitro', w: 0.5, c: SP }, { t: 'sell account', w: 0.45, c: SP }, { t: 'selling account', w: 0.45, c: SP },
  // German
  { t: 'hurensohn', w: 0.95, c: I, strong: true }, { t: 'fick dich', w: 0.9, c: I, strong: true }, { t: 'fick deine', w: 0.95, c: I, strong: true }, { t: 'wichser', w: 0.85, c: I, strong: true }, { t: 'wixer', w: 0.85, c: I, strong: true },
  { t: 'fotze', w: 0.9, c: I, strong: true }, { t: 'missgeburt', w: 0.85, c: I, strong: true }, { t: 'schlampe', w: 0.85, c: I, strong: true }, { t: 'hure', w: 0.75, c: I }, { t: 'schwuchtel', w: 0.9, c: H, strong: true }, { t: 'kanake', w: 0.9, c: H, strong: true },
  { t: 'arschloch', w: 0.7, c: I }, { t: 'spast', w: 0.6, c: I }, { t: 'mongo', w: 0.5, c: I }, { t: 'opfer', w: 0.3, c: I }, { t: 'behindert', w: 0.4, c: I }, { t: 'halt die fresse', w: 0.6, c: I }, { t: 'halts maul', w: 0.55, c: I }, { t: 'verpiss dich', w: 0.6, c: I },
  { t: 'ich bring dich um', w: 0.5, c: T }, { t: 'ich toete dich', w: 0.5, c: T }, { t: 'dumm', w: 0.3, c: I }, { t: 'bloed', w: 0.3, c: I }, { t: 'scheisse', w: 0.3, c: I }, { t: 'ficken', w: 0.6, c: S },
  // French / Spanish / Turkish / other languages (Latin script, accents folded by prefilter)
  { t: 'fils de pute', w: 0.95, c: I, strong: true }, { t: 'va te faire foutre', w: 0.9, c: I, strong: true }, { t: 'encule', w: 0.85, c: I, strong: true },
  { t: 'pute', w: 0.7, c: I }, { t: 'connard', w: 0.7, c: I }, { t: 'salope', w: 0.85, c: I, strong: true }, { t: 'merde', w: 0.35, c: I },
  { t: 'hijo de puta', w: 0.95, c: I, strong: true }, { t: 'puta madre', w: 0.85, c: I, strong: true }, { t: 'jodete', w: 0.85, c: I, strong: true },
  { t: 'cabron', w: 0.7, c: I }, { t: 'pendejo', w: 0.6, c: I }, { t: 'mierda', w: 0.35, c: I },
  { t: 'orospu', w: 0.9, c: I, strong: true }, { t: 'siktir', w: 0.85, c: I, strong: true }, { t: 'amk', w: 0.8, c: I, strong: true },
  { t: 'scheiss dich', w: 0.7, c: I }, { t: 'arsch', w: 0.45, c: I },
];

/** Second-person / directed markers (a mild word becomes suspicious when aimed at someone). */
const DIRECTED = {
  arabic: /(^|[^\p{L}])(يا|انت|انتي|انتو|انتم|انتا|انته|ياخي|زول|امك|ابوك|اختك|اهلك|وجهك|عليك)(?=$|[^\p{L}])/u,
  latin: /(^|[^\p{L}])(you|u|ur|your|youre|ya|yo|enta|enti|inta|inti|du|dich|dir|dein|deine|deinem|deiner)(?=$|[^\p{L}])/u,
};

module.exports = { arabic, arabizi, latin, DIRECTED, CATEGORIES: ['insult', 'hate', 'harassment', 'sexual', 'threat', 'spam', 'other'] };
