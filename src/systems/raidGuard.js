'use strict';
/**
 * Anti-raid guard: watches join waves. When many accounts join in a short
 * window (especially brand-new accounts), it locks the server down for a
 * while — @everyone loses Send Messages in text channels that were open —
 * alerts staff with a report, and automatically restores the previous
 * overwrites when the lockdown expires. Never bans/kicks anyone.
 */
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const embeds = require('../utils/embeds');
const { t } = require('../utils/i18n');
const logger = require('../utils/logger');

const joins = new Map(); // guildId -> [{ ts, newAccount }]
const lockdowns = new Map(); // guildId -> { until, locked: [{ channelId, prevSend }] }

/** Pure decision: is this join wave a raid? */
function isRaid(recent, cfg, now = Date.now()) {
  const windowMs = (cfg.windowSeconds ?? 60) * 1000;
  const inWindow = recent.filter((j) => now - j.ts <= windowMs);
  const newAccounts = inWindow.filter((j) => j.newAccount).length;
  return {
    raid: inWindow.length >= (cfg.joinThreshold ?? 8) || newAccounts >= (cfg.newAccountThreshold ?? 5),
    joins: inWindow.length,
    newAccounts,
  };
}

async function lock(guild, cfg, report) {
  const everyone = guild.roles.everyone.id;
  const locked = [];
  for (const ch of guild.channels.cache.values()) {
    if (!ch.isTextBased() || ch.isThread?.()) continue;
    const ow = ch.permissionOverwrites?.cache?.get(everyone);
    const prevSend = ow ? (ow.allow.has(PermissionFlagsBits.SendMessages) ? true : ow.deny.has(PermissionFlagsBits.SendMessages) ? false : null) : null;
    if (prevSend === false) continue; // already read-only for @everyone
    try {
      await ch.permissionOverwrites.edit(everyone, { SendMessages: false }, { reason: 'NEXORA anti-raid lockdown' });
      locked.push({ channelId: ch.id, prevSend });
    } catch { /* no perms on this channel — skip */ }
  }
  const until = Date.now() + (cfg.lockdownMinutes ?? 10) * 60_000;
  lockdowns.set(guild.id, { until, locked });
  const s = settings.get(guild.id);
  const alertId = s.channels.modLogs || s.channels.logs;
  const alert = alertId && guild.channels.cache.get(alertId);
  if (alert?.isTextBased()) {
    await alert.send({
      embeds: [embeds.warning(guild.id, t(guild.id, 'raid.alert', {
        joins: report.joins, newAccounts: report.newAccounts,
        seconds: cfg.windowSeconds ?? 60, minutes: cfg.lockdownMinutes ?? 10, channels: locked.length,
      }), t(guild.id, 'raid.title'))],
    }).catch(() => {});
  }
  logger.warn(`[raidGuard] ${guild.id} lockdown: ${report.joins} joins (${report.newAccounts} new), ${locked.length} channels locked`);
  require('./aiadminServer').alertStaff(guild,
    'تنبيه ريد: ' + report.joins + ' عضو دخلوا بسرعة (' + report.newAccounts + ' حساب جديد) — قفلت ' + locked.length + ' قناة مؤقتًا.', 'raid').catch(() => {});
  return locked.length;
}

async function unlock(guild) {
  const state = lockdowns.get(guild.id);
  if (!state) return 0;
  lockdowns.delete(guild.id);
  const everyone = guild.roles.everyone.id;
  let restored = 0;
  for (const { channelId, prevSend } of state.locked) {
    const ch = guild.channels.cache.get(channelId);
    if (!ch) continue;
    try {
      await ch.permissionOverwrites.edit(everyone, { SendMessages: prevSend }, { reason: 'NEXORA anti-raid lockdown ended' });
      restored++;
    } catch { /* channel gone / perms changed */ }
  }
  const s = settings.get(guild.id);
  const alertId = s.channels.modLogs || s.channels.logs;
  const alert = alertId && guild.channels.cache.get(alertId);
  if (alert?.isTextBased()) {
    await alert.send({ embeds: [embeds.success(guild.id, t(guild.id, 'raid.unlocked', { channels: restored }), t(guild.id, 'raid.title'))] }).catch(() => {});
  }
  return restored;
}

/** Called on every guildMemberAdd. Never throws. */
async function onJoin(member) {
  try {
    const guild = member.guild;
    const cfg = settings.get(guild.id).raidGuard;
    if (!cfg?.enabled || member.user.bot) return null;
    const now = Date.now();
    const ageDays = (now - member.user.createdTimestamp) / 864e5;
    const recent = (joins.get(guild.id) || []).filter((j) => now - j.ts <= (cfg.windowSeconds ?? 60) * 1000);
    recent.push({ ts: now, newAccount: ageDays < (cfg.newAccountDays ?? 7) });
    joins.set(guild.id, recent);
    const report = isRaid(recent, cfg, now);
    if (!report.raid || lockdowns.has(guild.id)) return report;
    await lock(guild, cfg, report);
    return { ...report, locked: true };
  } catch (e) { logger.warn('[raidGuard]', e.message); return null; }
}

/** Scheduler tick: lift expired lockdowns. */
async function tick(client) {
  for (const [guildId, state] of [...lockdowns]) {
    if (Date.now() < state.until) continue;
    const guild = client.guilds.cache.get(guildId);
    if (guild) await unlock(guild).catch(() => {});
    else lockdowns.delete(guildId);
  }
}

module.exports = { isRaid, onJoin, lock, unlock, tick, _state: { joins, lockdowns } };
