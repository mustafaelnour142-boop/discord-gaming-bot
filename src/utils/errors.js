'use strict';
const { MessageFlags } = require('discord.js');
const logger = require('./logger');
const { t } = require('./i18n');

/** Expected, user-facing error. Message is a locale key. */
class UserError extends Error {
  constructor(key, vars = {}) { super(key); this.key = key; this.vars = vars; this.isUserError = true; }
}

/** Reply/followUp safely regardless of interaction state. */
async function safeReply(interaction, payload) {
  try {
    if (!interaction.isRepliable()) return null;
    if (interaction.deferred && !interaction.replied) return await interaction.editReply(payload);
    if (interaction.replied) return await interaction.followUp(payload);
    return await interaction.reply(payload);
  } catch (err) {
    logger.warn('[safeReply] failed:', err.code || err.message);
    return null;
  }
}

async function handleInteractionError(interaction, err) {
  const { error } = require('./embeds');
  const g = interaction.guildId;
  let text;
  if (err?.isUserError) text = t(g, err.key, err.vars);
  else if (err?.code === 50013) text = t(g, 'errors.botMissingPermissions');
  else if (err?.code === 10062 || err?.code === 40060) return; // unknown/already-acknowledged interaction
  else {
    logger.error(`[interaction] ${interaction.commandName || interaction.customId}:`, err);
    text = t(g, 'errors.generic');
  }
  await safeReply(interaction, { embeds: [error(g, text)], flags: MessageFlags.Ephemeral, components: [] });
}

module.exports = { UserError, safeReply, handleInteractionError };
