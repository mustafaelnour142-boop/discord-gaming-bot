'use strict';
/**
 * Challenge pool (feature 20). kind:
 *  - messages / voice / lfg / match / match_win / daily : tracked automatically
 *  - manual : player submits proof (screenshot link) → staff approves
 * game: null = any game
 */
module.exports = {
  daily: [
    { key: 'd_msg_30', title: 'أرسل 30 رسالة في السيرفر', kind: 'messages', target: 30, reward: 60, game: null },
    { key: 'd_voice_30', title: 'اقضِ 30 دقيقة في الرومات الصوتية', kind: 'voice', target: 30, reward: 80, game: null },
    { key: 'd_lfg_1', title: 'أنشئ منشور LFG واحد', kind: 'lfg', target: 1, reward: 40, game: null },
    { key: 'd_daily', title: 'استلم مكافأتك اليومية', kind: 'daily', target: 1, reward: 20, game: null },
    { key: 'd_match_1', title: 'سجّل مباراة واحدة', kind: 'match', target: 1, reward: 50, game: null },
    { key: 'd_fn_win', title: 'احصل على Victory Royale في فورت نايت', kind: 'manual', target: 1, reward: 150, game: 'fortnite' },
    { key: 'd_fn_elims', title: 'اقتل 10 لاعبين في مباراة واحدة (فورت نايت)', kind: 'manual', target: 1, reward: 120, game: 'fortnite' },
    { key: 'd_ef_cleansheet', title: 'حافظ على شباكك نظيفة في مباراة eFootball', kind: 'manual', target: 1, reward: 100, game: 'efootball' },
    { key: 'd_ef_3goals', title: 'سجّل 3 أهداف في مباراة eFootball واحدة', kind: 'manual', target: 1, reward: 110, game: 'efootball' },
    { key: 'd_fc_rivals', title: 'اربح مباراة Division Rivals في EA FC', kind: 'manual', target: 1, reward: 110, game: 'fc' },
    { key: 'd_gta_heist', title: 'خلّص هايست أو مهمة مع الكرو في GTA Online', kind: 'manual', target: 1, reward: 120, game: 'gta' },
    { key: 'd_skate_combo', title: 'سجّل كليب لكومبو 3 تريكات في skate.', kind: 'manual', target: 1, reward: 100, game: 'skate' },
    { key: 'd_ff_booyah', title: 'احصل على Booyah في فري فاير', kind: 'manual', target: 1, reward: 150, game: 'freefire' },
  ],
  weekly: [
    { key: 'w_msg_300', title: 'أرسل 300 رسالة هذا الأسبوع', kind: 'messages', target: 300, reward: 400, game: null },
    { key: 'w_voice_300', title: 'اقضِ 5 ساعات في الرومات الصوتية', kind: 'voice', target: 300, reward: 500, game: null },
    { key: 'w_win_5', title: 'افز بـ 5 مباريات مسجلة', kind: 'match_win', target: 5, reward: 600, game: null },
    { key: 'w_lfg_5', title: 'أنشئ 5 منشورات LFG', kind: 'lfg', target: 5, reward: 300, game: null },
    { key: 'w_fn_5wins', title: 'احصل على 5 Victory Royale في فورت نايت', kind: 'manual', target: 1, reward: 800, game: 'fortnite' },
    { key: 'w_ef_division', title: 'ارتقِ لدرجة (Division) أعلى في eFootball', kind: 'manual', target: 1, reward: 700, game: 'efootball' },
    { key: 'w_fc_champs', title: 'تأهل لـ FUT Champions أو ارتقِ ديفيجن في EA FC', kind: 'manual', target: 1, reward: 750, game: 'fc' },
    { key: 'w_ff_rank', title: 'ارتقِ لرانك أعلى في فري فاير', kind: 'manual', target: 1, reward: 700, game: 'freefire' },
    { key: 'w_daily_5', title: 'استلم المكافأة اليومية 5 مرات', kind: 'daily', target: 5, reward: 250, game: null },
  ],
  perPeriod: { daily: 3, weekly: 3 },
};
