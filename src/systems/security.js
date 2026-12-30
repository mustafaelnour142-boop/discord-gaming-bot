'use strict';
/**
 * ZMN-parity security suite: Anti-Nuke + Join Guard + Watchlist.
 *
 * Anti-Nuke: the event layer feeds every relevant audit-log entry to
 * onAuditAction(); mass bans/kicks/channel or role deletions inside a
 * sliding window trigger a punishment (timeout / strip dangerous roles /
 * ban), while adding a bot, granting Administrator or changing the vanity
 * URL can punish instantly. The guild owner, the bot itself and members
 * holding a trusted role are exempt.
 *
 * Join Guard: onJoinGuard() checks account age and avatar on join and
 * quarantines / kicks / just alerts. NOTE: there is deliberately no web
 * Captcha and no VPN/proxy detection here — both need a paid external
 * service (and a hosted verification page), which this bot does not have;
 * account-age + avatar + quarantine is the free equivalent.
 *
 * Watchlist: staff can flag users (zmn_watchlist); notifyWatch() pings the
 * log channel whenever a watched user does something noteworthy (join,
 * message, ... — the event layer decides what to report).
 *
 * Settings (settings.get(guildId), dashboard-editable):
 *   security:  { enabled, windowSeconds, banThreshold, kickThreshold,
 *                channelDeleteThreshold, roleDeleteThreshold,
 *                punishment: 'timeout'|'stripRoles'|'ban', timeoutMinutes,
 *                alertChannelId, trustedRoles: [], protectBotAdd,
 *                protectAdminGrant, protectVanity }
 *   joinGuard: { enabled, minAccountDays, requireAvatar, quarantineRoleId,
 *                action: 'quarantine'|'kick'|'alert', alertChannelId }
 * Both fall back to the DEFAULTS below until defaults.js carries them.
 */
const { PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const { one, all, run, now } = require('../db/repositories/_base');
const embeds = require('../utils/embeds');
const perms = require('../utils/permissions');
const logger = require('../utils/logger');

const DEFAULTS = {
  enabled: true, windowSeconds: 60,
  banThreshold: 3, kickThreshold: 5, channelDeleteThreshold: 3, roleDeleteThreshold: 3,
  punishment: 'stripRoles', timeoutMinutes: 60,
  alertChannelId: null, trustedRoles: [],
  protectBotAdd: true, protectAdminGrant: true, protectVanity: true,
};
const JOIN_DEFAULTS = {
  enabled: false, minAccountDays: 7, requireAvatar: false,
  quarantineRoleId: null, action: 'alert', alertChannelId: null,
};

const THRESHOLD_KEY = {
  ban: 'banThreshold', kick: 'kickThreshold',
  channelDelete: 'channelDeleteThreshold', roleDelete: 'roleDeleteThreshold',
};
const INSTANT_KEY = { botAdd: 'protectBotAdd', adminGrant: 'protectAdminGrant', vanityChange: 'protectVanity' };
const ACTION_LABEL = {
  ban: 'حظر جماعي', kick: 'طرد جماعي', channelDelete: 'حذف قنوات', roleDelete: 'حذف رولات',
  botAdd: 'إضافة بوت', adminGrant: 'منح صلاحية Administrator', vanityChange: 'تغيير رابط السيرفر (vanity)',
};
const PUNISHMENT_LABEL = { timeout: 'تايم آوت', stripRoles: 'سحب الرولات الخطيرة', ban: 'حظر' };
const DANGEROUS = [
  PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels, PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.MentionEveryone, PermissionFlagsBits.ModerateMembers,
];

const state = new Map(); // `${guildId}:${executorId}:${actionType}` -> [timestamps]
const pendingUndos = new Map(); // `${guildId}:${userId}` -> { type, roles, at }

const securityCfg = (guildId) => ({ ...DEFAULTS, ...(settings.get(guildId).security || {}) });
const joinCfg = (guildId) => ({ ...JOIN_DEFAULTS, ...(settings.get(guildId).joinGuard || {}) });

/** Pure sliding-window counter: record one action, return count inside the window. */
function recordAction(stateMap, key, ts, windowMs) {
  const recent = (stateMap.get(key) || []).filter((t) => ts - t <= windowMs);
  recent.push(ts);
  stateMap.set(key, recent);
  return recent.length;
}

/** Pure join evaluation: returns reason codes ([] = clean). */
function evaluateJoin(user, cfg, ts = Date.now()) {
  const reasons = [];
  const minDays = cfg.minAccountDays ?? 0;
  if (minDays > 0 && user?.createdTimestamp && (ts - user.createdTimestamp) / 864e5 < minDays) reasons.push('newAccount');
  if (cfg.requireAvatar && !user?.avatar) reasons.push('noAvatar');
  return reasons;
}
const REASON_LABEL = { newAccount: 'حساب جديد', noAvatar: 'بدون صورة شخصية' };

function isExempt(guild, executorId, cfg, member) {
  if (!executorId) return true;
  if (executorId === guild.ownerId) return true;
  const selfId = guild.members?.me?.id || guild.client?.user?.id;
  if (selfId && executorId === selfId) return true;
  const trusted = cfg.trustedRoles || [];
  if (member && trusted.length) return trusted.some((r) => member.roles?.cache?.has?.(r));
  return false;
}

async function alert(guild, preferredId, embed, components = []) {
  const s = settings.get(guild.id);
  const channelId = preferredId || s.channels?.modLogs || s.channels?.logs;
  const channel = channelId && (guild.channels.cache.get(channelId)
    || await guild.channels.fetch(channelId).catch(() => null));
  if (channel?.isTextBased()) {
    await channel.send({ embeds: [embed], components }).catch((e) => logger.debug('[security] alert failed', e.message));
    return true;
  }
  return false;
}

async function punish(guild, member, cfg, reason) {
  const type = ['timeout', 'stripRoles', 'ban'].includes(cfg.punishment) ? cfg.punishment : 'stripRoles';
  const result = { punishment: type, ok: false, stripped: [] };
  if (!member) return result;
  try {
    if (type === 'timeout') {
      const minutes = Math.max(1, Math.min(40320, Number(cfg.timeoutMinutes) || 60)); // Discord cap: 28 days
      await member.timeout(minutes * 60_000, reason);
      result.ok = true;
    } else if (type === 'ban') {
      if (typeof member.ban === 'function') await member.ban({ reason });
      else await guild.members.ban(member.id, { reason });
      result.ok = true;
    } else {
      const dangerous = [...(member.roles?.cache?.values() || [])]
        .filter((r) => r.id !== guild.id && r.permissions?.has?.(DANGEROUS));
      for (const role of dangerous) {
        await member.roles.remove(role.id, reason).then(() => result.stripped.push(role.id)).catch(() => {});
      }
      result.ok = result.stripped.length > 0;
    }
  } catch (e) { logger.warn('[security] punishment failed', e.message); }
  if (result.ok) pendingUndos.set(`${guild.id}:${member.id}`, { type, roles: result.stripped, at: Date.now() });
  return result;
}

/**
 * Feed one audit-log action. entry: { actionType, executorId, targetId }
 * actionType: ban|kick|channelDelete|roleDelete|botAdd|adminGrant|vanityChange
 * Returns { triggered, count?, punishment? } — never throws.
 */
async function onAuditAction(guild, entry) {
  try {
    if (!guild || !entry?.actionType || !entry?.executorId) return { triggered: false };
    const cfg = securityCfg(guild.id);
    if (!cfg.enabled) return { triggered: false };
    const { actionType, executorId, targetId } = entry;
    if (!THRESHOLD_KEY[actionType] && !INSTANT_KEY[actionType]) return { triggered: false };

    const member = guild.members.cache.get(executorId)
      || await guild.members.fetch(executorId).catch(() => null);
    if (isExempt(guild, executorId, cfg, member)) return { triggered: false, exempt: true };

    let count = 1;
    let triggered = false;
    if (INSTANT_KEY[actionType]) {
      triggered = cfg[INSTANT_KEY[actionType]] !== false;
    } else {
      const windowMs = Math.max(5, Number(cfg.windowSeconds) || 60) * 1000;
      const key = `${guild.id}:${executorId}:${actionType}`;
      count = recordAction(state, key, Date.now(), windowMs);
      triggered = count >= Math.max(1, Number(cfg[THRESHOLD_KEY[actionType]]) || 3);
      if (triggered) state.delete(key); // fresh window after punishment, no repeat spam
    }
    if (!triggered) return { triggered: false, count };

    const label = ACTION_LABEL[actionType] || actionType;
    const reason = `NEXORA Anti-Nuke: ${label} ×${count}`;
    const res = await punish(guild, member, cfg, reason);
    const embed = embeds.warning(guild.id, [
      `المنفّذ: <@${executorId}>`,
      `الإجراء: **${label}**${INSTANT_KEY[actionType] ? ' (حماية فورية)' : ` — ${count} مرات خلال ${cfg.windowSeconds ?? 60} ثانية`}`,
      targetId ? `الهدف: \`${targetId}\`` : null,
      `العقوبة: **${PUNISHMENT_LABEL[res.punishment]}**${res.ok ? ' ✅ تم تنفيذها' : ' ❌ فشلت (رتبته أعلى من البوت أو غادر السيرفر)'}`,
      res.stripped.length ? `الرولات المسحوبة: ${res.stripped.map((r) => `<@&${r}>`).join(' ')}` : null,
    ].filter(Boolean).join('\n'), '🛡️ Anti-Nuke');
    const components = res.ok
      ? [new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`sec:undo:${executorId}`).setLabel('إلغاء العقوبة').setEmoji('↩️').setStyle(ButtonStyle.Secondary))]
      : [];
    await alert(guild, cfg.alertChannelId, embed, components);
    logger.warn(`[security] ${guild.id} anti-nuke: ${actionType} x${count} by ${executorId} -> ${res.punishment} ok=${res.ok}`);
    return { triggered: true, count, punishment: res.punishment, ok: res.ok };
  } catch (e) { logger.warn('[security] onAuditAction', e.message); return { triggered: false }; }
}

/** Join Guard on guildMemberAdd. Returns { ok, reasons, action? } — never throws. */
async function onJoinGuard(member) {
  try {
    const guild = member?.guild;
    if (!guild || member.user?.bot) return { ok: true, reasons: [] };
    const cfg = joinCfg(guild.id);
    if (!cfg.enabled) return { ok: true, reasons: [] };
    const reasons = evaluateJoin(
      { createdTimestamp: member.user.createdTimestamp, avatar: member.user.avatar }, cfg);
    if (!reasons.length) return { ok: true, reasons: [] };

    let action = ['quarantine', 'kick', 'alert'].includes(cfg.action) ? cfg.action : 'alert';
    let done = action === 'alert';
    if (action === 'quarantine') {
      if (cfg.quarantineRoleId) {
        done = await member.roles.add(cfg.quarantineRoleId, 'NEXORA Join Guard quarantine')
          .then(() => true).catch(() => false);
      }
      if (!done) action = 'alert'; // no role configured / no perms: alert only, never silently drop
    } else if (action === 'kick') {
      await member.send?.({ content: `إدارة ${guild.name}: تم طردك مؤقتًا بواسطة حماية الدخول (${reasons.map((r) => REASON_LABEL[r]).join('، ')}). جرّب الدخول لاحقًا.` }).catch(() => {});
      done = await member.kick('NEXORA Join Guard: ' + reasons.join(', ')).then(() => true).catch(() => false);
    }
    const ageDays = Math.floor((Date.now() - member.user.createdTimestamp) / 864e5);
    const embed = embeds.warning(guild.id, [
      `العضو: <@${member.id}> (\`${member.id}\`)`,
      `عمر الحساب: ${ageDays} يوم`,
      `الأسباب: ${reasons.map((r) => REASON_LABEL[r] || r).join('، ')}`,
      `الإجراء: **${{ quarantine: 'حجر (رول)', kick: 'طرد', alert: 'تنبيه فقط' }[action]}**${done ? ' ✅' : ' ❌ فشل'}`,
    ].join('\n'), '🚪 Join Guard');
    await alert(guild, cfg.alertChannelId || securityCfg(guild.id).alertChannelId, embed);
    return { ok: false, reasons, action, done };
  } catch (e) { logger.warn('[security] onJoinGuard', e.message); return { ok: true, reasons: [] }; }
}

/* ---------------- Watchlist (zmn_watchlist) ---------------- */

function addWatch(guildId, userId, addedBy, reason) {
  run('INSERT OR REPLACE INTO zmn_watchlist (guild_id, user_id, added_by, reason, created_at) VALUES (?, ?, ?, ?, ?)',
    guildId, userId, addedBy || null, reason || null, now());
  return one('SELECT * FROM zmn_watchlist WHERE guild_id = ? AND user_id = ?', guildId, userId);
}
function removeWatch(guildId, userId) {
  return run('DELETE FROM zmn_watchlist WHERE guild_id = ? AND user_id = ?', guildId, userId).changes > 0;
}
function listWatch(guildId) {
  return all('SELECT * FROM zmn_watchlist WHERE guild_id = ? ORDER BY created_at DESC', guildId);
}
function isWatched(guildId, userId) {
  try { return !!one('SELECT 1 AS x FROM zmn_watchlist WHERE guild_id = ? AND user_id = ?', guildId, userId); }
  catch { return false; }
}

/** Alert the log channel if this user is watchlisted. Returns true if sent. */
async function notifyWatch(guild, userId, what) {
  try {
    if (!guild || !isWatched(guild.id, userId)) return false;
    const row = one('SELECT * FROM zmn_watchlist WHERE guild_id = ? AND user_id = ?', guild.id, userId);
    const embed = embeds.info(guild.id, [
      `العضو المراقب: <@${userId}> (\`${userId}\`)`,
      `النشاط: ${what}`,
      row?.reason ? `سبب المراقبة: ${row.reason}` : null,
      row?.added_by ? `أضافه: <@${row.added_by}>` : null,
    ].filter(Boolean).join('\n'), '👁️ Watchlist');
    return await alert(guild, securityCfg(guild.id).alertChannelId, embed);
  } catch (e) { logger.warn('[security] notifyWatch', e.message); return false; }
}

/* ---------------- Component: undo punishment ---------------- */

async function handleComponent(interaction, { action, args }) {
  const deny = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (action !== 'undo') return deny('زر غير معروف.');
  if (!perms.hasLevel(interaction.member, 'admin')) return deny('⛔ هذا الزر للإدارة فقط.');
  const userId = args[0];
  const guild = interaction.guild;
  const pending = pendingUndos.get(`${guild.id}:${userId}`);
  if (!pending) return deny('ما في عقوبة مسجّلة لإلغائها (يمكن أُلغيت من قبل أو أعيد تشغيل البوت).');
  await interaction.deferUpdate().catch(() => {});
  let note = '';
  try {
    if (pending.type === 'ban') {
      await guild.members.unban(userId, `NEXORA Anti-Nuke undo by ${interaction.user.id}`);
      note = 'أُلغي الحظر';
    } else {
      const member = await guild.members.fetch(userId).catch(() => null);
      if (!member) note = 'العضو غادر السيرفر، ما قدرت ألغي العقوبة';
      else if (pending.type === 'timeout') {
        await member.timeout(null, `NEXORA Anti-Nuke undo by ${interaction.user.id}`);
        note = 'أُلغي التايم آوت';
      } else {
        for (const roleId of pending.roles) await member.roles.add(roleId, 'NEXORA Anti-Nuke undo').catch(() => {});
        note = `أُعيدت ${pending.roles.length} رولات`;
      }
    }
  } catch (e) { note = 'فشل الإلغاء: ' + e.message; }
  pendingUndos.delete(`${guild.id}:${userId}`);
  await interaction.editReply({ components: [] }).catch(() => {});
  await interaction.followUp({ content: `↩️ <@${userId}>: ${note} (بواسطة <@${interaction.user.id}>)`, flags: MessageFlags.Ephemeral }).catch(() => {});
}

module.exports = {
  customIdPrefix: 'sec', handleComponent,
  onAuditAction, onJoinGuard, evaluateJoin, recordAction,
  addWatch, removeWatch, listWatch, isWatched, notifyWatch,
  securityCfg, joinCfg, DEFAULTS, JOIN_DEFAULTS, _state: { state, pendingUndos },
};
