'use strict';
const { autopin } = require('../db/repositories');
const logger = require('../utils/logger');

/** Auto-pin important messages (feature 32): by keyword, by role of author, or by 📌 reaction threshold. */
async function onMessage(message) {
  const rules = autopin.forChannel(message.guild.id, message.channel.id);
  if (!rules.length) return;
  const content = (message.content || '').toLowerCase();
  const match = rules.some((r) => (r.type === 'keyword' && content.includes(r.value.toLowerCase())) || (r.type === 'role' && message.member?.roles.cache.has(r.value)));
  if (match) await pin(message);
}

async function onReaction(reaction) {
  if (reaction.emoji.name !== '📌') return;
  const message = reaction.message;
  if (!message.guild || message.pinned) return;
  const rules = autopin.forChannel(message.guild.id, message.channel.id).filter((r) => r.type === 'reaction');
  if (!rules.length) return;
  const threshold = Math.min(...rules.map((r) => Number(r.value) || 5));
  if (reaction.count >= threshold) await pin(message);
}

async function pin(message) {
  if (message.pinned) return;
  await message.pin().catch((e) => logger.debug('[autopin]', e.message));
}

module.exports = { onMessage, onReaction };
