'use strict';
/**
 * eFootball (Konami) server ranking.
 * Players submit a screenshot of their division + points → staff approve/reject → one verified rank per player.
 * Ranking: Division 1 is best (lower division number first), then more points, then earliest approval.
 * A persistent leaderboard message is edited after every change, and the #1 player holds the "King" role.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags, PermissionFlagsBits, AttachmentBuilder } = require('discord.js');
const settings = require('../db/repositories/settings');
const { efootball: repo } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const perms = require('../utils/permissions');
const logger = require('../utils/logger');
const games = require('../config/games');

const KING_ROLE_NAME = '👑 eFootball King';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MEDALS = ['🥇', '🥈', '🥉'];

/** Pure: best first. Division asc, points desc, earliest approval first, then user id (stable). */
function sortRanks(rows) {
  return [...rows].sort((a, b) => a.division - b.division || b.points - a.points || a.approved_at - b.approved_at || String(a.user_id).localeCompare(String(b.user_id)));
}

/** Pure: 1-based position of a user in the sorted ranks, or null. */
function positionOf(rows, userId) {
  const i = sortRanks(rows).findIndex((r) => r.user_id === userId);
  return i < 0 ? null : i + 1;
}

/** Staff = Manage Server / Administrator / server owner / bot admin, or the configured staff role. */
function isStaff(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageGuild) || member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (perms.hasLevel(member, 'admin')) return true;
  const staffRole = settings.get(member.guild.id).efootball?.staffRole;
  return Boolean(staffRole && member.roles.cache.has(staffRole));
}

/** Pure: normalize an eFootball user ID (strip spaces/dashes, uppercase). Returns null if it doesn't look like an ID. */
function normalizeGameId(input) {
  const id = String(input || '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{6,24}$/.test(id) ? id : null;
}

/** Link an in-game identity to a Discord account. Throws UserError when the ID/account is already taken. */
function linkAccount(guildId, userId, name, rawId, { by = userId, force = false } = {}) {
  const { UserError } = require('../utils/errors');
  const ingameId = normalizeGameId(rawId);
  if (!ingameId) throw new UserError('efootball.badId');
  const cleanName = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (cleanName.length < 2) throw new UserError('efootball.badName');
  const mine = repo.getLink(guildId, userId);
  if (mine && !force) throw new UserError('efootball.alreadyLinked', { name: mine.ingame_name, id: mine.ingame_id });
  const owner = repo.linkByGameId(guildId, ingameId);
  if (owner && owner.user_id !== userId) throw new UserError('efootball.idTaken');
  if (mine) repo.removeLink(guildId, userId);
  if (!repo.addLink(guildId, { userId, ingameName: cleanName, ingameId, linkedBy: by })) throw new UserError('efootball.idTaken');
  return { name: cleanName, id: ingameId };
}

const line = (g, i, r) => `${MEDALS[i] || `**${i + 1}.**`} <@${r.user_id}> — ${t(g, 'efootball.divisionN', { n: r.division })} • **${r.points.toLocaleString('en-US')}** ${t(g, 'efootball.pts')}`;

/** Embed for the top N (used by /efootball top and the persistent leaderboard). */
function leaderboardEmbed(guildId, rows, { limit = 10, persistent = false } = {}) {
  const sorted = sortRanks(rows).slice(0, limit);
  const game = games.get('efootball');
  const e = embeds.base(guildId).setColor(game.color).setTitle(t(guildId, persistent ? 'efootball.boardTitle' : 'efootball.topTitle', { n: limit }))
    .setDescription(sorted.length ? sorted.map((r, i) => line(guildId, i, r)).join('\n') : t(guildId, 'efootball.empty'));
  e.addFields({ name: t(guildId, 'efootball.howTitle'), value: t(guildId, 'efootball.howValue') });
  e.setFooter({ text: t(guildId, 'efootball.footer', { total: rows.length }) });
  return e;
}

function reviewRow(guildId, id, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('efb', 'approve', id)).setLabel(t(guildId, 'efootball.approve')).setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(cid('efb', 'proof', id)).setLabel(t(guildId, 'efootball.requestProof')).setEmoji('🎥').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(cid('efb', 'reject', id)).setLabel(t(guildId, 'efootball.reject')).setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(disabled),
  );
}

function reviewEmbed(guildId, sub, user, { imageName } = {}) {
  const e = embeds.base(guildId, 'warning').setColor(games.get('efootball').color).setTitle(t(guildId, 'efootball.reviewTitle', { id: sub.id }))
    .addFields(
      { name: t(guildId, 'efootball.player'), value: `<@${sub.user_id}> (${user?.username || sub.user_id})`, inline: true },
      { name: t(guildId, 'efootball.division'), value: t(guildId, 'efootball.divisionN', { n: sub.division }), inline: true },
      { name: t(guildId, 'efootball.points'), value: sub.points.toLocaleString('en-US'), inline: true },
      { name: t(guildId, 'efootball.linkedIdentity'), value: `👤 **${sub.ingame_name || '—'}**\n🆔 \`${sub.ingame_id || '—'}\``, inline: false },
      { name: t(guildId, 'efootball.checkTitle'), value: t(guildId, 'efootball.checkInstruction') },
    );
  if (sub.proof_requested_at) e.addFields({ name: t(guildId, 'efootball.proofRequestedTitle'), value: t(guildId, 'efootball.proofRequestedValue', { when: `<t:${Math.floor(sub.proof_requested_at / 1000)}:R>` }) });
  if (user?.displayAvatarURL) e.setThumbnail(user.displayAvatarURL({ size: 128 }));
  if (imageName) e.setImage(`attachment://${imageName}`); else if (sub.screenshot_url) e.setImage(sub.screenshot_url);
  const current = repo.getRank(sub.guild_id, sub.user_id);
  if (current) e.addFields({ name: t(guildId, 'efootball.currentRank'), value: `${t(guildId, 'efootball.divisionN', { n: current.division })} • ${current.points.toLocaleString('en-US')} ${t(guildId, 'efootball.pts')}` });
  return e;
}

/** Download the screenshot so the proof stays in the review channel (Discord CDN links expire). */
async function downloadProof(att) {
  try {
    const res = await fetch(att.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[att.contentType?.split(';')[0]] || 'png';
    return new AttachmentBuilder(buf, { name: `proof.${ext}` });
  } catch { return null; }
}

/** Validate the attachment. Returns a locale key on failure, else null. */
function attachmentProblem(att) {
  if (!att || !att.contentType?.startsWith('image/')) return 'efootball.notImage';
  if (att.size > MAX_IMAGE_BYTES) return 'efootball.imageTooBig';
  return null;
}

// ---------- King role ----------
async function ensureKingRole(guild) {
  const s = settings.get(guild.id);
  let role = s.efootball.kingRole && guild.roles.cache.get(s.efootball.kingRole);
  if (!role) role = guild.roles.cache.find((r) => r.name === KING_ROLE_NAME);
  if (!role) role = await guild.roles.create({ name: KING_ROLE_NAME, color: 0xf1c40f, permissions: [], mentionable: false, hoist: false, reason: 'eFootball King role' });
  if (s.efootball.kingRole !== role.id) settings.set(guild.id, 'efootball.kingRole', role.id);
  return role;
}

/** Give the King role to the current #1 and remove it from everyone else. Never throws. */
async function syncKing(guild) {
  const result = { kingId: null, added: false, removed: [], problem: null };
  try {
    const s = settings.get(guild.id);
    const roleId = s.efootball.kingRole;
    if (!roleId) return result;
    const leveling = require('./leveling');
    const problem = leveling.roleProblem(guild, roleId);
    if (problem) { result.problem = problem; logger.warn(`[efootball] ${guild.id}: cannot manage King role (${problem})`); return result; }
    const role = guild.roles.cache.get(roleId);
    const top = sortRanks(repo.ranks(guild.id))[0];
    let kingMember = null;
    if (top) kingMember = guild.members.cache.get(top.user_id) || await guild.members.fetch(top.user_id).catch(() => null);
    result.kingId = kingMember ? top.user_id : null;
    const others = new Map(role.members ? [...role.members] : []);
    if (s.efootball.kingUser && !others.has(s.efootball.kingUser)) { const prev = await guild.members.fetch(s.efootball.kingUser).catch(() => null); if (prev) others.set(prev.id, prev); }
    for (const [id, m] of others) {
      if (id === result.kingId) continue;
      try { await m.roles.remove(roleId, 'eFootball King changed'); result.removed.push(id); } catch (e) { logger.warn(`[efootball] remove King from ${id}: ${e.message}`); }
    }
    if (kingMember && !kingMember.roles.cache.has(roleId)) { try { await kingMember.roles.add(roleId, 'eFootball #1'); result.added = true; } catch (e) { logger.warn(`[efootball] add King: ${e.message}`); } }
    if ((s.efootball.kingUser || null) !== result.kingId) settings.set(guild.id, 'efootball.kingUser', result.kingId);
  } catch (e) { logger.warn('[efootball] syncKing', e.message); }
  return result;
}

// ---------- Persistent leaderboard ----------
/** Edit (or create) the persistent leaderboard message. Never throws. */
async function refreshLeaderboard(guild) {
  try {
    const s = settings.get(guild.id);
    const channel = s.efootball.leaderboardChannel && guild.channels.cache.get(s.efootball.leaderboardChannel);
    if (!channel?.isTextBased()) return null;
    const payload = { embeds: [leaderboardEmbed(guild.id, repo.ranks(guild.id), { limit: 10, persistent: true })], allowedMentions: { parse: [] } };
    const old = s.efootball.leaderboardMessage && await channel.messages.fetch(s.efootball.leaderboardMessage).catch(() => null);
    if (old?.editable) return await old.edit(payload);
    const msg = await channel.send(payload);
    settings.set(guild.id, 'efootball.leaderboardMessage', msg.id);
    return msg;
  } catch (e) { logger.warn('[efootball] refreshLeaderboard', e.message); return null; }
}

/** Refresh the leaderboard and the King after any rank change. */
async function afterChange(guild) {
  const king = await syncKing(guild);
  await refreshLeaderboard(guild);
  return king;
}

/** Staff setup (used by /efootball setup and scripts/efootball-setup.js). Throws UserError-like errors with .key. */
async function setup(guild, { leaderboardChannel, reviewChannel, kingRole = null, staffRole = null }) {
  const { UserError } = require('../utils/errors');
  const me = guild.members.me || await guild.members.fetchMe();
  for (const ch of [leaderboardChannel, reviewChannel]) {
    const p = ch.permissionsFor?.(me);
    if (p && !p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles])) throw new UserError('efootball.botCantPost', { channel: `<#${ch.id}>` });
  }
  const g = guild.id;
  settings.set(g, 'efootball.leaderboardChannel', leaderboardChannel.id);
  settings.set(g, 'efootball.reviewChannel', reviewChannel.id);
  if (settings.get(g).efootball.leaderboardMessage && !(await leaderboardChannel.messages.fetch(settings.get(g).efootball.leaderboardMessage).catch(() => null))) settings.set(g, 'efootball.leaderboardMessage', null);
  if (staffRole) settings.set(g, 'efootball.staffRole', staffRole.id);
  let role = kingRole;
  if (role) {
    const problem = require('./leveling').roleProblem(guild, role.id);
    if (problem) throw new UserError(`levels.problem.${problem}`, { role: `<@&${role.id}>` });
    settings.set(g, 'efootball.kingRole', role.id);
  } else role = await ensureKingRole(guild);
  const king = await afterChange(guild);
  return { role, king };
}

// ---------- Submission & review ----------
/** Create a submission and post it to the review channel. Throws UserError on invalid state. */
async function submit(interaction, { division, points, attachment }) {
  const { UserError } = require('../utils/errors');
  const g = interaction.guildId;
  const s = settings.get(g);
  const review = s.efootball.reviewChannel && interaction.guild.channels.cache.get(s.efootball.reviewChannel);
  if (!review?.isTextBased()) throw new UserError('efootball.notSetup');
  const problem = attachmentProblem(attachment);
  if (problem) throw new UserError(problem);
  const link = repo.getLink(g, interaction.user.id);
  if (!link) throw new UserError('efootball.linkFirst');
  if (repo.pendingFor(g, interaction.user.id)) throw new UserError('efootball.alreadyPending');
  const id = repo.addSubmission(g, { userId: interaction.user.id, division, points, screenshotUrl: attachment.url, ingameName: link.ingame_name, ingameId: link.ingame_id });
  try {
    const file = await downloadProof(attachment);
    const sub = repo.submission(id);
    const msg = await review.send({ embeds: [reviewEmbed(g, sub, interaction.user, { imageName: file?.name })], components: [reviewRow(g, id)], files: file ? [file] : [], allowedMentions: { parse: [] } });
    repo.setSubmissionMessage(id, review.id, msg.id);
    // advisory AI pre-check of the screenshot for the reviewers (never approves; dashboard toggle aimedia.efootballPrecheck; never blocks)
    require('./aimedia').efootballPrecheck(msg, { guildId: g, userId: interaction.user.id, url: attachment.url, mime: String(attachment.contentType || 'image/png').split(';')[0], division, points, ingameName: link.ingame_name }).catch(() => {});
  } catch (e) {
    repo.deleteSubmission(id);
    logger.warn('[efootball] review post failed', e.message);
    throw new UserError('efootball.reviewPostFailed');
  }
  return id;
}

async function dm(client, userId, embed) {
  const user = await client.users.fetch(userId).catch(() => null);
  if (!user) return false;
  return user.send({ embeds: [embed] }).then(() => true).catch(() => false);
}

/** Apply approve/reject. Returns { ok:false, key } if already handled; otherwise details. */
async function resolve(interaction, id, approve, reason) {
  const g = interaction.guildId;
  const sub = repo.submission(id);
  if (!sub || sub.guild_id !== g) return { ok: false, key: 'efootball.notFound' };
  if (!repo.handle(id, approve ? 'approved' : 'rejected', interaction.user.id, reason)) return { ok: false, key: 'efootball.alreadyHandled' };
  let position = null; let dmSent = false;
  if (approve) {
    repo.setRank(g, { userId: sub.user_id, division: sub.division, points: sub.points, approvedBy: interaction.user.id, submissionId: id, proofChannelId: sub.channel_id, proofMessageId: sub.message_id });
    position = positionOf(repo.ranks(g), sub.user_id);
    await afterChange(interaction.guild);
    dmSent = await dm(interaction.client, sub.user_id, embeds.success(g, t(g, 'efootball.dmApproved', { server: interaction.guild.name, division: sub.division, points: sub.points.toLocaleString('en-US'), position })));
  } else {
    dmSent = await dm(interaction.client, sub.user_id, embeds.error(g, t(g, reason ? 'efootball.dmRejectedReason' : 'efootball.dmRejected', { server: interaction.guild.name, reason })));
  }
  return { ok: true, sub, position, dmSent };
}

/** Staff asked for a short in-game profile video: DM the player, keep the submission pending. */
async function requestProof(interaction, id) {
  const g = interaction.guildId;
  const sub = repo.submission(id);
  if (!sub || sub.guild_id !== g) return { ok: false, key: 'efootball.notFound' };
  if (sub.status !== 'pending') return { ok: false, key: 'efootball.alreadyHandled' };
  repo.markProofRequested(id);
  const dmSent = await dm(interaction.client, sub.user_id, embeds.warning(g, t(g, 'efootball.dmProofRequest', { server: interaction.guild.name, id, mod: interaction.user.username })));
  return { ok: true, dmSent };
}

async function onMemberLeave(member) {
  if (!repo.getRank(member.guild.id, member.id)) return;
  repo.removeRank(member.guild.id, member.id);
  await afterChange(member.guild);
}

const noPerm = (interaction) => interaction.reply({ embeds: [embeds.error(interaction.guildId, t(interaction.guildId, 'efootball.staffOnly'))], flags: MessageFlags.Ephemeral });

module.exports = {
  customIdPrefix: 'efb', KING_ROLE_NAME, normalizeGameId, linkAccount, requestProof, sortRanks, positionOf, isStaff, leaderboardEmbed, reviewEmbed, reviewRow, attachmentProblem,
  ensureKingRole, syncKing, refreshLeaderboard, afterChange, setup, submit, resolve, onMemberLeave,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    if (!isStaff(interaction.member)) return noPerm(interaction);
    const id = Number(args[0]);
    if (action === 'reject') {
      const modal = new ModalBuilder().setCustomId(cid('efb', 'rejectmodal', id)).setTitle(t(g, 'efootball.rejectModalTitle').slice(0, 45))
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel(t(g, 'efootball.rejectReason').slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300)));
      return interaction.showModal(modal);
    }
    // Role/DM/leaderboard work can exceed Discord's 3 s limit → acknowledge first, then edit the review message.
    const deferred = typeof interaction.deferUpdate === 'function';
    if (deferred) await interaction.deferUpdate();
    const fail = (key) => { const p = { embeds: [embeds.error(g, t(g, key))], flags: MessageFlags.Ephemeral }; return deferred ? interaction.followUp(p) : interaction.reply(p); };
    const finish = (payload) => (deferred ? interaction.editReply(payload) : interaction.update(payload));

    if (action === 'proof') {
      const res = await requestProof(interaction, id);
      if (!res.ok) return fail(res.key);
      const first = EmbedBuilder.from(interaction.message.embeds[0]);
      const title = t(g, 'efootball.proofRequestedTitle');
      first.setFields((first.data.fields || []).filter((f) => f.name !== title));
      first.addFields({ name: title, value: t(g, 'efootball.proofRequestedValue', { when: `<t:${Math.floor(Date.now() / 1000)}:R>` }) + `\n${t(g, 'efootball.proofRequestedBy', { mod: `<@${interaction.user.id}>` })}${res.dmSent ? '' : `\n${t(g, 'efootball.dmFailed')}`}` });
      return finish({ embeds: [first], components: [reviewRow(g, id)] });
    }
    const approve = action === 'approve';
    const reason = action === 'rejectmodal' ? (interaction.fields.getTextInputValue('reason') || '').trim() || null : null;
    const res = await resolve(interaction, id, approve, reason);
    if (!res.ok) return fail(res.key);
    const result = embeds.base(g, approve ? 'success' : 'error').setDescription(t(g, approve ? 'efootball.resultApproved' : 'efootball.resultRejected', { mod: `<@${interaction.user.id}>` }) + (reason ? `\n**${t(g, 'common.reason')}:** ${reason}` : '') + (res.dmSent ? '' : `\n${t(g, 'efootball.dmFailed')}`));
    return finish({ embeds: [...(interaction.message?.embeds || []).slice(0, 1), result], components: [reviewRow(g, id, true)] });
  },
};
