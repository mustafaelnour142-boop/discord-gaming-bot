'use strict';
/**
 * Feedback on AI answers: 👍 / 👎 / "report wrong answer" buttons under every answer (component prefix "aifb").
 * 👎 and reports also record the question as a knowledge gap so staff see it in the dashboard (and can approve a KB entry for it).
 * One vote per member per answer. Replies are ephemeral.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const logger = require('../../utils/logger');

const answers = new Map(); // reply message id -> { guildId, question, answer, askerId, kind, at }
const MAX = 800;

function rememberAnswer(messageId, data) {
  answers.set(messageId, { ...data, at: Date.now() });
  if (answers.size > MAX) answers.delete(answers.keys().next().value);
}

function buttons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('aifb:up').setEmoji('👍').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('aifb:down').setEmoji('👎').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('aifb:report').setLabel('إبلاغ عن إجابة خاطئة').setEmoji('🚩').setStyle(ButtonStyle.Secondary),
  );
}

/** Pure: normalised form of a question for gap de-duplication. */
function normQuestion(q) {
  return require('./rag').tokens(q).sort().join(' ').slice(0, 200);
}

function record(guildId, userId, messageId, rating, note = null) {
  const repo = require('../../db/repositories').ai;
  if (repo.feedback.byUserMessage(guildId, userId, messageId)) return 'dup';
  const a = answers.get(messageId) || {};
  repo.feedback.add(guildId, userId, messageId, a.question || null, a.answer || null, rating, note);
  if (rating < 0 && a.question) { const n = normQuestion(a.question); if (n) repo.gaps.hit(guildId, a.question, n, a.kind || 'feedback'); }
  return 'ok';
}

async function handleComponent(interaction, parsed) {
  const g = interaction.guildId; const msgId = parsed.action === 'rs' ? parsed.args[0] : interaction.message?.id;
  const eph = (content) => (interaction.replied || interaction.deferred ? interaction.followUp({ content, flags: MessageFlags.Ephemeral }) : interaction.reply({ content, flags: MessageFlags.Ephemeral })).catch(() => {});
  try {
    if (parsed.action === 'report') {
      const modal = new ModalBuilder().setCustomId('aifb:rs:' + msgId).setTitle('إبلاغ عن إجابة خاطئة')
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note').setLabel('وش الغلط؟ (اختياري)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300)));
      return await interaction.showModal(modal);
    }
    if (parsed.action === 'rs') {
      const note = (interaction.fields?.getTextInputValue('note') || '').trim() || '(no details)';
      const r = record(g, interaction.user.id, msgId, -1, note);
      return eph(r === 'dup' ? 'سجّلنا رأيك على هذي الإجابة من قبل 👍' : '🚩 شكراً! وصل البلاغ للإدارة وبيراجعونه.');
    }
    if (parsed.action === 'up' || parsed.action === 'down') {
      const r = record(g, interaction.user.id, msgId, parsed.action === 'up' ? 1 : -1);
      return eph(r === 'dup' ? 'سجّلنا رأيك على هذي الإجابة من قبل 👍' : parsed.action === 'up' ? 'شكراً على تقييمك 💜' : 'شكراً، بنحسّن الإجابات 🙏');
    }
  } catch (e) { logger.warn('[ai/feedback] ' + e.message); return eph('😅 ما قدرت أسجل التقييم الحين.'); }
}

function _reset() { answers.clear(); }

module.exports = { customIdPrefix: 'aifb', handleComponent, buttons, rememberAnswer, record, normQuestion, _reset };
