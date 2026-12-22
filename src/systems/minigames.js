'use strict';
/**
 * Small in-server games: number guessing, quick quiz and a coin wheel.
 * Sessions live in memory (short-lived); coin rewards/payouts go through the
 * members repository so balances stay consistent with the economy.
 */
const { members } = require('../db/repositories');

const QUIZ = [
  { q: 'كم عدد لاعبي فريق Free Fire في وضع Clash Squad؟', options: ['3', '4', '5', '6'], answer: 1 },
  { q: 'ما اسم الخريطة الأصلية في Fortnite؟', options: ['Erangel', 'Battle Royale Island', 'Kings Canyon', 'Verdansk'], answer: 1 },
  { q: 'في GTA Online، ما اسم المدينة الرئيسية؟', options: ['Liberty City', 'Vice City', 'Los Santos', 'San Fierro'], answer: 2 },
  { q: 'كم دقيقة مدة مباراة كرة قدم رسمية؟', options: ['80', '90', '100', '120'], answer: 1 },
  { q: 'ما أكبر كوكب في المجموعة الشمسية؟', options: ['زحل', 'المشتري', 'نبتون', 'الأرض'], answer: 1 },
  { q: 'كم عدد ألوان قوس قزح؟', options: ['5', '6', '7', '8'], answer: 2 },
  { q: 'ما عاصمة اليابان؟', options: ['سيول', 'بكين', 'طوكيو', 'بانكوك'], answer: 2 },
  { q: 'كم يساوي 15 × 4؟', options: ['45', '55', '60', '75'], answer: 2 },
  { q: 'أي حيوان يُلقّب بملك الغابة؟', options: ['النمر', 'الفيل', 'الأسد', 'الذئب'], answer: 2 },
  { q: 'كم عدد قارات العالم؟', options: ['5', '6', '7', '8'], answer: 2 },
];

const WHEEL = [
  { label: '🪙 10', coins: 10, weight: 30 },
  { label: '🪙 25', coins: 25, weight: 25 },
  { label: '🪙 50', coins: 50, weight: 18 },
  { label: '🪙 100', coins: 100, weight: 12 },
  { label: '🪙 250', coins: 250, weight: 7 },
  { label: '💎 500', coins: 500, weight: 4 },
  { label: '👑 1000', coins: 1000, weight: 2 },
  { label: '💨 لا شيء', coins: 0, weight: 12 },
];

const sessions = new Map(); // `${guildId}:${userId}:${kind}` -> session
const WHEEL_COST = 20;
const WHEEL_COOLDOWN_MS = 60_000;
const lastWheel = new Map();

function spinWheel(rand = Math.random) {
  const total = WHEEL.reduce((a, s) => a + s.weight, 0);
  let roll = rand() * total;
  for (const seg of WHEEL) { roll -= seg.weight; if (roll <= 0) return seg; }
  return WHEEL[0];
}

/** Spin the wheel: costs coins, pays out the segment. Returns { ok, reason?, segment?, balance? }. */
function playWheel(guildId, userId, now = Date.now()) {
  const key = `${guildId}:${userId}`;
  if (now - (lastWheel.get(key) || 0) < WHEEL_COOLDOWN_MS) return { ok: false, reason: 'cooldown' };
  if (!members.spendCoins(guildId, userId, WHEEL_COST)) return { ok: false, reason: 'coins', cost: WHEEL_COST };
  lastWheel.set(key, now);
  const segment = spinWheel();
  if (segment.coins) members.addCoins(guildId, userId, segment.coins);
  return { ok: true, segment, cost: WHEEL_COST, balance: members.get(guildId, userId).coins };
}

function startGuess(guildId, userId) {
  const session = { kind: 'guess', answer: 1 + Math.floor(Math.random() * 100), tries: 0, maxTries: 7, expires: Date.now() + 5 * 60_000 };
  sessions.set(`${guildId}:${userId}:guess`, session);
  return session;
}

/** Returns { state: 'none'|'higher'|'lower'|'win'|'lose', tries, left, reward? }. */
function guess(guildId, userId, n) {
  const key = `${guildId}:${userId}:guess`;
  const s = sessions.get(key);
  if (!s || s.expires < Date.now()) { sessions.delete(key); return { state: 'none' }; }
  s.tries++;
  if (n === s.answer) {
    sessions.delete(key);
    const reward = Math.max(20, 120 - (s.tries - 1) * 15);
    members.addCoins(guildId, userId, reward);
    return { state: 'win', tries: s.tries, reward, answer: s.answer };
  }
  if (s.tries >= s.maxTries) { sessions.delete(key); return { state: 'lose', tries: s.tries, answer: s.answer }; }
  return { state: n < s.answer ? 'higher' : 'lower', tries: s.tries, left: s.maxTries - s.tries };
}

function startQuiz(guildId, userId) {
  const item = QUIZ[Math.floor(Math.random() * QUIZ.length)];
  const session = { kind: 'quiz', item, expires: Date.now() + 60_000 };
  sessions.set(`${guildId}:${userId}:quiz`, session);
  return session;
}

/** Returns { state: 'none'|'win'|'lose', reward?, correct? }. */
function answerQuiz(guildId, userId, choice) {
  const key = `${guildId}:${userId}:quiz`;
  const s = sessions.get(key);
  if (!s || s.expires < Date.now()) { sessions.delete(key); return { state: 'none' }; }
  sessions.delete(key);
  if (choice === s.item.answer) {
    const reward = 50;
    members.addCoins(guildId, userId, reward);
    return { state: 'win', reward, correct: s.item.options[s.item.answer] };
  }
  return { state: 'lose', correct: s.item.options[s.item.answer] };
}

module.exports = { QUIZ, WHEEL, WHEEL_COST, spinWheel, playWheel, startGuess, guess, startQuiz, answerQuiz, _sessions: sessions };
