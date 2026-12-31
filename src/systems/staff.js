'use strict';
/**
 * Staff management (ZMN parity): recruitment/promotion/warnings/termination
 * with an audit log, staff applications with review buttons, and attendance
 * clock-in/out shifts.
 *
 * Tables (migration 021): zmn_staff_log, zmn_applications, zmn_attendance.
 * Settings (defaults merged in config/defaults by the integrator):
 *   s.staff        { enabled, logChannelId, managerRoles: [] }
 *   s.applications { enabled, questions: [], reviewChannelId, acceptRoleId, minScore }
 *   s.attendance   { enabled, logChannelId, staffRoles: [] }
 * Every accessor below falls back to safe defaults when a section is absent,
 * so the system stays inert (disabled) until configured.
 *
 * Application review buttons + the /apply modal use customId prefix 'app'
 * (app:accept:<id>, app:reject:<id>, app:modal), so they survive restarts.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const { one, all, run, now, parse } = require('../db/repositories/_base');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid, truncate } = require('../utils/helpers');
const { UserError } = require('../utils/errors');
const perms = require('../utils/permissions');
const logger = require('../utils/logger');

const MAX_QUESTIONS = 5; // Discord modal limit

// ---------- settings ----------
const staffConfig = (guildId) => ({ enabled: false, logChannelId: null, managerRoles: [], ...(settings.get(guildId).staff || {}) });
const applicationsConfig = (guildId) => ({ enabled: false, questions: [], reviewChannelId: null, acceptRoleId: null, minScore: 0, ...(settings.get(guildId).applications || {}) });
const attendanceConfig = (guildId) => ({ enabled: false, logChannelId: null, staffRoles: [], ...(settings.get(guildId).attendance || {}) });

const idOf = (x) => (typeof x === 'string' ? x : x?.id || x?.user?.id || null);

/** Pure: the configured "staff roles" removed on termination (accept role + attendance staff roles; manager roles are NOT staff roles). */
function configuredStaffRoles(s = {}) {
  return [...new Set([s.applications?.acceptRoleId, ...(s.attendance?.staffRoles || [])].filter(Boolean))];
}

/** Manager = bot admin level or a configured manager role. */
function isManager(member) {
  if (!member?.guild) return false;
  if (perms.hasLevel(member, 'admin')) return true;
  const roles = staffConfig(member.guild.id).managerRoles || [];
  return roles.some((id) => member.roles?.cache?.has(id));
}

/** Staff member = manager, attendance staff role, or the application accept role. */
function isStaffMember(member) {
  if (!member?.guild) return false;
  if (isManager(member)) return true;
  const roles = configuredStaffRoles(settings.get(member.guild.id));
  return roles.length > 0 && roles.some((id) => member.roles?.cache?.has(id));
}

// ---------- pure helpers ----------
/** Pure: normalize answers (string[] | {answer}[] | {question: answer}) to a string[] aligned with questions. */
function normalizeAnswers(answers, questions = []) {
  if (Array.isArray(answers)) return answers.map((a) => (typeof a === 'string' ? a : String(a?.answer ?? '')));
  if (answers && typeof answers === 'object') {
    return questions.length ? questions.map((q) => String(answers[q] ?? '')) : Object.values(answers).map((v) => String(v ?? ''));
  }
  return [];
}

/**
 * Pure: completeness/length score 0–100. Each answered question earns
 * 0.4 base + up to 0.6 scaled by trimmed length (full at 150+ chars);
 * unanswered questions earn 0. Averaged over the question count.
 */
function scoreAnswers(answers, questions = []) {
  const qs = Array.isArray(questions) ? questions : [];
  const list = normalizeAnswers(answers, qs);
  const total = Math.max(qs.length, list.length);
  if (!total) return 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const len = String(list[i] || '').trim().length;
    if (len) sum += 0.4 + 0.6 * Math.min(1, len / 150);
  }
  return Math.max(0, Math.min(100, Math.round((100 * sum) / total)));
}

/** Pure: milliseconds → "2h 5m" / "2h" / "45m" / "0m" (invalid or ≤0 → "0m"). */
function formatHours(ms) {
  const totalMinutes = Math.floor(Number(ms) / 60000);
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return '0m';
  const h = Math.floor(totalMinutes / 60); const m = totalMinutes % 60;
  if (h && m) return `${h}h ${m}m`;
  return h ? `${h}h` : `${m}m`;
}

/**
 * Pure: aggregate attendance rows into per-user totals inside a window.
 * Open shifts (clock_out null) count up to nowMs; every shift is clipped
 * to [since, nowMs]. Returns [{ userId, ms, shifts }] sorted by ms desc.
 */
function shiftTotals(rows, { since = 0, nowMs = Date.now() } = {}) {
  const map = new Map();
  for (const r of rows || []) {
    const end = r.clock_out ?? nowMs;
    if (end <= since || r.clock_in > nowMs) continue; // outside the window
    const ms = Math.max(0, Math.min(end, nowMs) - Math.max(r.clock_in, since));
    const cur = map.get(r.user_id) || { userId: r.user_id, ms: 0, shifts: 0 };
    cur.ms += ms; cur.shifts += 1;
    map.set(r.user_id, cur);
  }
  return [...map.values()].sort((a, b) => b.ms - a.ms || String(a.userId).localeCompare(String(b.userId)));
}

// ---------- staff log ----------
function logEmbed(guildId, row, extraFields = []) {
  const e = embeds.base(guildId)
    .setTitle(t(guildId, 'staff.logTitle', { action: t(guildId, `staff.actions.${row.action}`) }))
    .addFields(
      { name: t(guildId, 'staff.member'), value: `<@${row.user_id}>`, inline: true },
      { name: t(guildId, 'staff.by'), value: row.by_id ? `<@${row.by_id}>` : '—', inline: true },
    );
  if (row.role_id) e.addFields({ name: t(guildId, 'staff.role'), value: `<@&${row.role_id}>`, inline: true });
  if (row.reason) e.addFields({ name: t(guildId, 'staff.reason'), value: truncate(row.reason, 1024) });
  if (extraFields.length) e.addFields(...extraFields);
  return e;
}

async function sendToChannel(guild, channelId, payload, what) {
  if (!guild || !channelId) return false;
  const ch = guild.channels?.cache?.get(channelId);
  if (!ch?.isTextBased?.()) return false;
  try { await ch.send(payload); return true; }
  catch (err) { logger.warn(`[staff] ${what} failed guild=${guild.id}: ${err.message}`); return false; }
}

/** Insert a zmn_staff_log row and post it to s.staff.logChannelId (best effort). Returns the row. */
async function logAction(guild, { userId, action, roleId = null, byId = null, reason = null }, extraFields = []) {
  const id = Number(run(
    'INSERT INTO zmn_staff_log (guild_id, user_id, action, role_id, by_id, reason, created_at) VALUES (?,?,?,?,?,?,?)',
    guild.id, userId, action, roleId, byId, reason || null, now(),
  ).lastInsertRowid);
  const row = one('SELECT * FROM zmn_staff_log WHERE id = ?', id);
  await sendToChannel(guild, staffConfig(guild.id).logChannelId,
    { embeds: [logEmbed(guild.id, row, extraFields)], allowedMentions: { parse: [] } }, 'staff log');
  return row;
}

function requireStaffEnabled(guildId) {
  if (!staffConfig(guildId).enabled) throw new UserError('staff.disabled');
}

/** Recruit: give the staff role, audit-log it, post to the log channel. role/by accept objects or ids. */
async function recruit(guild, member, role, by, reason) {
  requireStaffEnabled(guild.id);
  if (!member?.roles?.add) throw new UserError('errors.memberNotFound');
  const roleId = idOf(role);
  await member.roles.add(roleId, reason || undefined);
  return logAction(guild, { userId: member.id, action: 'recruit', roleId, byId: idOf(by), reason });
}

/** Promote/demote: add the new role; opts.fromRole (or opts.removeRole) is removed when given. */
async function changeRole(action, guild, member, role, by, reason, opts = {}) {
  requireStaffEnabled(guild.id);
  if (!member?.roles?.add) throw new UserError('errors.memberNotFound');
  const roleId = idOf(role);
  const fromRoleId = idOf(opts.fromRole || opts.removeRole);
  await member.roles.add(roleId, reason || undefined);
  if (fromRoleId && fromRoleId !== roleId && member.roles.cache.has(fromRoleId)) {
    await member.roles.remove(fromRoleId, reason || undefined).catch(() => {});
  }
  const extra = fromRoleId ? [{ name: t(guild.id, 'staff.fromRole'), value: `<@&${fromRoleId}>`, inline: true }] : [];
  return logAction(guild, { userId: member.id, action, roleId, byId: idOf(by), reason }, extra);
}
const promote = (guild, member, role, by, reason, opts) => changeRole('promote', guild, member, role, by, reason, opts);
const demote = (guild, member, role, by, reason, opts) => changeRole('demote', guild, member, role, by, reason, opts);

/** Warn a staff member: audit log + DM (best effort). */
async function warnStaff(guild, member, by, reason) {
  requireStaffEnabled(guild.id);
  const row = await logAction(guild, { userId: member.id, action: 'warn', byId: idOf(by), reason });
  await member.send?.({ embeds: [embeds.warning(guild.id, t(guild.id, 'staff.warnDm', { guild: guild.name, reason: reason || '—' }))] }).catch(() => {});
  return row;
}

/** Terminate: remove every configured staff role the member holds, audit-log, DM (best effort). Returns the log row + removedRoleIds. */
async function terminate(guild, member, by, reason) {
  requireStaffEnabled(guild.id);
  const present = configuredStaffRoles(settings.get(guild.id)).filter((id) => member.roles?.cache?.has(id));
  for (const roleId of present) await member.roles.remove(roleId, reason || undefined).catch(() => {});
  const extra = present.length
    ? [{ name: t(guild.id, 'staff.removedRoles'), value: present.map((id) => `<@&${id}>`).join(' ') }]
    : [];
  const row = await logAction(guild, { userId: member.id, action: 'terminate', byId: idOf(by), reason }, extra);
  await member.send?.({ embeds: [embeds.error(guild.id, t(guild.id, 'staff.terminateDm', { guild: guild.name, reason: reason || '—' }))] }).catch(() => {});
  return { ...row, removedRoleIds: present };
}

/** Audit history for one member, newest first. */
function staffHistory(guildId, userId, limit = 25) {
  return all('SELECT * FROM zmn_staff_log WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?', guildId, userId, limit);
}

// ---------- applications ----------
function getApplication(id) {
  return one('SELECT * FROM zmn_applications WHERE id = ?', Number(id)) || null;
}

function listApplications(guildId, status = 'pending', limit = 25) {
  return status && status !== 'all'
    ? all('SELECT * FROM zmn_applications WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT ?', guildId, status, limit)
    : all('SELECT * FROM zmn_applications WHERE guild_id = ? ORDER BY id DESC LIMIT ?', guildId, limit);
}

function applicationEmbed(guildId, row) {
  const pairs = parse(row.answers, []);
  const e = embeds.base(guildId)
    .setTitle(t(guildId, 'applications.reviewTitle', { id: row.id }))
    .addFields(
      { name: t(guildId, 'applications.applicant'), value: `<@${row.user_id}>`, inline: true },
      { name: t(guildId, 'applications.score'), value: row.score === null || row.score === undefined ? '—' : String(row.score), inline: true },
      { name: t(guildId, 'applications.statusLabel'), value: t(guildId, `applications.status.${row.status}`), inline: true },
    );
  for (const p of Array.isArray(pairs) ? pairs.slice(0, MAX_QUESTIONS) : []) {
    e.addFields({ name: truncate(String(p?.question || '—'), 256), value: truncate(String(p?.answer || '—'), 1024) });
  }
  if (row.reviewer_id) {
    e.addFields({ name: t(guildId, 'applications.reviewer'), value: `<@${row.reviewer_id}>`, inline: true });
  }
  return e;
}

function reviewComponents(guildId, id) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('app', 'accept', id)).setLabel(t(guildId, 'applications.accept')).setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(cid('app', 'reject', id)).setLabel(t(guildId, 'applications.reject')).setEmoji('❌').setStyle(ButtonStyle.Danger),
  )];
}

/** /apply modal: up to 5 configured questions, inputs q0..q4, submits as app:modal. */
function buildApplyModal(guildId) {
  const questions = (applicationsConfig(guildId).questions || []).slice(0, MAX_QUESTIONS);
  const modal = new ModalBuilder().setCustomId(cid('app', 'modal'))
    .setTitle(truncate(t(guildId, 'applications.modalTitle'), 45));
  questions.forEach((q, i) => {
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(`q${i}`).setLabel(truncate(String(q), 45))
        .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
        .setPlaceholder(truncate(t(guildId, 'applications.answerPlaceholder'), 100)),
    ));
  });
  return modal;
}

/**
 * Save an application (auto-scored) and post it to the review channel with
 * accept/reject buttons. answers: string[] aligned with the questions.
 * Returns the stored row.
 */
async function submitApplication(guild, user, answers) {
  const cfg = applicationsConfig(guild.id);
  if (!cfg.enabled) throw new UserError('applications.disabled');
  const questions = (cfg.questions || []).slice(0, MAX_QUESTIONS);
  const list = normalizeAnswers(answers, questions);
  const pairs = questions.map((question, i) => ({ question, answer: list[i] || '' }));
  const score = scoreAnswers(list, questions);
  const id = Number(run(
    'INSERT INTO zmn_applications (guild_id, user_id, form, answers, status, score, created_at) VALUES (?,?,?,?,?,?,?)',
    guild.id, idOf(user), JSON.stringify(questions), JSON.stringify(pairs), 'pending', score, now(),
  ).lastInsertRowid);
  const row = getApplication(id);
  await sendToChannel(guild, cfg.reviewChannelId,
    { embeds: [applicationEmbed(guild.id, row)], components: reviewComponents(guild.id, id), allowedMentions: { parse: [] } },
    'application review');
  return row;
}

/**
 * Decide a pending application. reviewer should be a GuildMember (its guild
 * is used for the accept role + DM); pass guildOverride when it is not.
 * An explicit score replaces the auto score. Accepting below
 * s.applications.minScore is refused (UserError applications.belowMinScore) —
 * a reviewer can still pass an explicit score ≥ minScore to override.
 * On accept: grants acceptRoleId, audit-logs a 'recruit' staff entry, DMs the
 * applicant (all best effort). Returns the row + { roleGiven, dmSent }.
 */
async function decideApplication(id, reviewer, accept, score, guildOverride) {
  const row = getApplication(id);
  if (!row) throw new UserError('applications.notFound', { id });
  const guild = guildOverride || reviewer?.guild || null;
  if (guild && row.guild_id !== guild.id) throw new UserError('applications.notFound', { id });
  if (row.status !== 'pending') throw new UserError('applications.alreadyDecided', { id, status: row.status });
  const cfg = applicationsConfig(row.guild_id);
  const finalScore = Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : row.score;
  if (accept && cfg.minScore > 0 && (finalScore ?? 0) < cfg.minScore) {
    throw new UserError('applications.belowMinScore', { score: finalScore ?? 0, minScore: cfg.minScore });
  }
  run('UPDATE zmn_applications SET status = ?, score = ?, reviewer_id = ?, decided_at = ? WHERE id = ?',
    accept ? 'accepted' : 'rejected', finalScore, idOf(reviewer), now(), row.id);
  let roleGiven = false; let dmSent = false;
  if (guild) {
    const member = guild.members.cache.get(row.user_id)
      || await guild.members.fetch(row.user_id).catch(() => null);
    if (accept && cfg.acceptRoleId && member) {
      roleGiven = await member.roles.add(cfg.acceptRoleId).then(() => true).catch((err) => {
        logger.warn(`[staff] accept role failed guild=${guild.id} app=${row.id}: ${err.message}`);
        return false;
      });
    }
    if (accept) {
      await logAction(guild, {
        userId: row.user_id, action: 'recruit', roleId: cfg.acceptRoleId || null,
        byId: idOf(reviewer), reason: t(guild.id, 'applications.viaApplication', { id: row.id }),
      }).catch(() => {});
    }
    const target = member || await guild.client?.users?.fetch(row.user_id).catch(() => null);
    if (target?.send) {
      const key = accept ? 'applications.acceptedDm' : 'applications.rejectedDm';
      dmSent = await target.send({ embeds: [(accept ? embeds.success : embeds.error)(guild.id, t(guild.id, key, { guild: guild.name }))] })
        .then(() => true).catch(() => false);
    }
  }
  return { ...getApplication(row.id), roleGiven, dmSent };
}

// ---------- attendance ----------
function requireAttendanceEnabled(guildId) {
  if (!attendanceConfig(guildId).enabled) throw new UserError('attendance.disabled');
}

function openShift(guildId, userId) {
  return one('SELECT * FROM zmn_attendance WHERE guild_id = ? AND user_id = ? AND clock_out IS NULL ORDER BY id DESC', guildId, userId) || null;
}

/** Start a shift. Throws UserError attendance.alreadyIn when one is already open. Returns the row. */
function clockIn(guildId, userId, note) {
  requireAttendanceEnabled(guildId);
  if (openShift(guildId, userId)) throw new UserError('attendance.alreadyIn');
  const id = Number(run('INSERT INTO zmn_attendance (guild_id, user_id, clock_in, note) VALUES (?,?,?,?)',
    guildId, userId, now(), note || null).lastInsertRowid);
  return one('SELECT * FROM zmn_attendance WHERE id = ?', id);
}

/** End the open shift. Throws UserError attendance.notIn when none is open. Returns the row + durationMs. */
function clockOut(guildId, userId, note) {
  requireAttendanceEnabled(guildId);
  const open = openShift(guildId, userId);
  if (!open) throw new UserError('attendance.notIn');
  const at = now();
  run('UPDATE zmn_attendance SET clock_out = ?, note = COALESCE(?, note) WHERE id = ?', at, note || null, open.id);
  const row = one('SELECT * FROM zmn_attendance WHERE id = ?', open.id);
  return { ...row, durationMs: row.clock_out - row.clock_in };
}

/** Per-member totals for the last `days` days: [{ userId, ms, shifts, hours }] sorted by ms desc. Open shifts count up to now. */
function shiftReport(guildId, days = 7) {
  const nowMs = now();
  const since = nowMs - Math.max(1, Number(days) || 7) * 864e5;
  const rows = all(
    'SELECT * FROM zmn_attendance WHERE guild_id = ? AND clock_in <= ? AND (clock_out IS NULL OR clock_out >= ?)',
    guildId, nowMs, since,
  );
  return shiftTotals(rows, { since, nowMs }).map((r) => ({ ...r, hours: formatHours(r.ms) }));
}

/** Post a clock in/out line to s.attendance.logChannelId (best effort). action: 'in' | 'out'. */
async function logAttendance(guild, userId, action, row) {
  const g = guild.id;
  const desc = action === 'out'
    ? t(g, 'attendance.logOut', { user: `<@${userId}>`, duration: formatHours(row?.durationMs ?? ((row?.clock_out || 0) - (row?.clock_in || 0))) })
    : t(g, 'attendance.logIn', { user: `<@${userId}>` });
  return sendToChannel(guild, attendanceConfig(g).logChannelId,
    { embeds: [embeds.info(g, desc)], allowedMentions: { parse: [] } }, 'attendance log');
}

// ---------- components (prefix 'app') ----------
async function handleComponent(interaction, { action, args }) {
  const g = interaction.guildId;
  const ephError = (key, vars) => interaction.reply({ embeds: [embeds.error(g, t(g, key, vars))], flags: MessageFlags.Ephemeral });

  if (action === 'modal') {
    const cfg = applicationsConfig(g);
    if (!cfg.enabled) return ephError('applications.disabled');
    const questions = (cfg.questions || []).slice(0, MAX_QUESTIONS);
    const answers = questions.map((_, i) => interaction.fields.getTextInputValue(`q${i}`));
    try {
      const row = await submitApplication(interaction.guild, interaction.user, answers);
      return interaction.reply({ embeds: [embeds.success(g, t(g, 'applications.submitted', { id: row.id }))], flags: MessageFlags.Ephemeral });
    } catch (err) {
      if (err?.isUserError) return ephError(err.key, err.vars);
      throw err;
    }
  }

  if (action === 'accept' || action === 'reject') {
    if (!isManager(interaction.member)) return ephError('staff.managerOnly');
    try {
      const row = await decideApplication(Number(args[0]), interaction.member, action === 'accept');
      return interaction.update({ embeds: [applicationEmbed(g, row)], components: [] });
    } catch (err) {
      if (err?.key === 'applications.alreadyDecided') {
        const row = getApplication(Number(args[0]));
        if (row) return interaction.update({ embeds: [applicationEmbed(g, row)], components: [] });
      }
      if (err?.isUserError) return ephError(err.key, err.vars);
      throw err;
    }
  }
  return undefined;
}

module.exports = {
  customIdPrefix: 'app', handleComponent,
  // config + roles
  staffConfig, applicationsConfig, attendanceConfig, configuredStaffRoles, isManager, isStaffMember,
  // pure
  normalizeAnswers, scoreAnswers, formatHours, shiftTotals,
  // staff log / recruitment
  recruit, promote, demote, warnStaff, terminate, staffHistory, logAction,
  // applications
  submitApplication, decideApplication, getApplication, listApplications,
  applicationEmbed, reviewComponents, buildApplyModal, MAX_QUESTIONS,
  // attendance
  clockIn, clockOut, openShift, shiftReport, logAttendance,
};
