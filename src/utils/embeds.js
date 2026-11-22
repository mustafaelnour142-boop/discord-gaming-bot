'use strict';
const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const settings = require('../db/repositories/settings');

function theme(guildId) {
  const name = guildId ? settings.get(guildId).theme : 'dark';
  return config.themes[name] || config.themes.dark;
}

/** Base embed respecting the guild's light/dark theme (feature 42). */
function base(guildId, type = 'primary') {
  const th = theme(guildId);
  return new EmbedBuilder().setColor(th[type] ?? th.primary).setTimestamp();
}
const success = (g, desc, title) => withText(base(g, 'success'), '✅', desc, title);
const error = (g, desc, title) => withText(base(g, 'error'), '❌', desc, title);
const warning = (g, desc, title) => withText(base(g, 'warning'), '⚠️', desc, title);
const info = (g, desc, title) => withText(base(g, 'info'), 'ℹ️', desc, title);

function withText(e, icon, desc, title) {
  if (title) e.setTitle(`${icon} ${title}`);
  if (desc) e.setDescription(title ? desc : `${icon} ${desc}`);
  return e;
}

/** Simple progress bar for polls/levels. */
function bar(value, max, size = 12) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  const filled = Math.round(ratio * size);
  return '█'.repeat(filled) + '░'.repeat(size - filled);
}

module.exports = { base, success, error, warning, info, bar, theme };
