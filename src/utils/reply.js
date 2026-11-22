'use strict';
const { MessageFlags } = require('discord.js');
const embeds = require('./embeds');
const { t } = require('./i18n');
const { safeReply, UserError } = require('./errors');
const perms = require('./permissions');

const send = (i, type, key, vars, ephemeral) => safeReply(i, { embeds: [embeds[type](i.guildId, t(i.guildId, key, vars))], ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}) });

module.exports = {
  ok: (i, key, vars = {}, ephemeral = false) => send(i, 'success', key, vars, ephemeral),
  info: (i, key, vars = {}, ephemeral = false) => send(i, 'info', key, vars, ephemeral),
  warn: (i, key, vars = {}, ephemeral = false) => send(i, 'warning', key, vars, ephemeral),
  fail: (i, key, vars = {}) => send(i, 'error', key, vars, true),
  embed: (i, embed, ephemeral = false, extra = {}) => safeReply(i, { embeds: [embed], ...extra, ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}) }),
  /** Throw a friendly error unless the member has the level. */
  requireLevel(i, level) {
    if (!perms.hasLevel(i.member, level)) throw new UserError('errors.noPermission', { level: t(i.guildId, `permissions.levels.${level}`) });
  },
  Ephemeral: MessageFlags.Ephemeral,
};
