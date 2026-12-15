'use strict';
const { MessageFlags } = require('discord.js');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const perms = require('../utils/permissions');
const cooldowns = require('../utils/cooldowns');
const { handleInteractionError, safeReply } = require('../utils/errors');
const settings = require('../db/repositories/settings');
const { stats } = require('../db/repositories');
const { parseCid } = require('../utils/helpers');
const logger = require('../utils/logger');
const modules = require('../config/modules');

async function handleCommand(client, interaction) {
  const command = client.commands.get(interaction.commandName);
  if (!command) return;
  const g = interaction.guildId;
  const deny = (key, vars) => safeReply(interaction, { embeds: [embeds.error(g, t(g, key, vars))], flags: MessageFlags.Ephemeral });

  if (!interaction.inGuild()) return deny('errors.guildOnly');
  const s = settings.get(g);
  if (s.disabledCommands?.includes(command.data.name) && command.data.name !== 'config') return deny('errors.commandDisabled');
  const mod = modules.forCommand(command.data.name);
  if (mod && !modules.isEnabled(s, mod)) return deny('errors.moduleDisabled', { module: `${mod.emoji} ${mod.name}` });

  const member = interaction.member;
  const level = perms.levelOf(member);
  let need = perms.requiredLevel(g, command);
  // Per-subcommand permissions, e.g. subPermissions: { create: 'mod', admin: 'admin' } (key = subcommand or group name)
  if (command.subPermissions) {
    const sub = interaction.options.getSubcommand(false); const group = interaction.options.getSubcommandGroup(false);
    const lvl = command.subPermissions[group] ?? command.subPermissions[sub];
    if (lvl) need = Math.max(need, perms.LEVELS[lvl] ?? 0);
  }
  if (level < need) {
    const levelName = Object.keys(perms.LEVELS).find((k) => perms.LEVELS[k] === need);
    return deny('errors.noPermission', { level: t(g, `permissions.levels.${levelName}`) });
  }
  if (command.botPermissions?.length) {
    const missing = interaction.guild.members.me.permissionsIn(interaction.channel).missing(command.botPermissions);
    if (missing.length) return deny('errors.botMissingPermissionsList', { perms: missing.join(', ') });
  }
  const remaining = cooldowns.check(g, interaction.user.id, command, level >= perms.LEVELS.admin);
  if (remaining) return deny('errors.cooldown', { seconds: remaining });

  try { stats.commandUsed(g, command.data.name); } catch (e) { logger.debug(e); }
  await command.execute(interaction, client);
}

async function handleAutocomplete(client, interaction) {
  const command = client.commands.get(interaction.commandName);
  if (!command?.autocomplete) return interaction.respond([]).catch(() => {});
  try { await command.autocomplete(interaction, client); } catch (err) {
    logger.warn('[autocomplete]', err.message);
    await interaction.respond([]).catch(() => {});
  }
}

async function handleComponent(client, interaction) {
  const parsed = parseCid(interaction.customId);
  const handler = client.components.get(parsed.system);
  if (!handler) return;
  if (!interaction.inGuild()) return;
  const mod = modules.forComponent(parsed.system);
  if (mod && !modules.isEnabled(settings.get(interaction.guildId), mod)) {
    const g = interaction.guildId;
    return safeReply(interaction, { embeds: [embeds.error(g, t(g, 'errors.moduleDisabled', { module: `${mod.emoji} ${mod.name}` }))], flags: MessageFlags.Ephemeral });
  }
  await handler.handleComponent(interaction, parsed, client);
}

async function route(client, interaction) {
  if (interaction.isChatInputCommand()) logger.info(`[cmd] /${interaction.commandName} by ${interaction.user.id} (+${Date.now() - interaction.createdTimestamp}ms)`);
  try {
    if (interaction.isAutocomplete()) return await handleAutocomplete(client, interaction);
    if (interaction.isChatInputCommand()) return await handleCommand(client, interaction);
    if (interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit()) return await handleComponent(client, interaction);
  } catch (err) {
    if (!interaction.isAutocomplete()) await handleInteractionError(interaction, err);
  }
}

module.exports = { route };
