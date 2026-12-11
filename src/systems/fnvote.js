'use strict';
/**
 * Fortnite server voting (/fnvote): members vote for 🎯 Best Aim and ⚡ Best Edit.
 * One vote per member per category (re-voting changes it), no self-votes, no bots.
 * A persistent leaderboard message is edited after every vote and the current #1 of each category holds a champion role.
 */
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { fnvotes: repo } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const games = require('../config/games');
const kalja = require('./kalja');

const MEDALS = ['🥇', '🥈', '🥉'];
const CATEGORIES = {
  aim: { id: 'aim', emoji: '🎯', roleName: '🎯 Fortnite Best Aim', color: 0xe74c3c, roleKey: 'aimRoleId', userKey: 'aimUser' },
  edit: { id: 'edit', emoji: '⚡', roleName: '⚡ Fortnite Best Edit', color: 0x3498db, roleKey: 'editRoleId', userKey: 'editUser' },
};
const IDS = Object.keys(CATEGORIES);
const isStaff = kalja.isAdmin; // Manage Server / Administrator / server owner / bot admin

/** Pure: "aim" | "edit" | "all"/null → list of category ids. Throws on anything else. */
function categoriesOf(value) {
  const { UserError } = require('../utils/errors');
  if (!value || value === 'all') return [...IDS];
  if (!CATEGORIES[value]) throw new UserError('fnvote.badCategory');
  return [value];
}

/** Pure: 1-based position of a user in tally rows, or null. */
function positionOf(rows, userId) {
  const i = rows.findIndex((r) => r.target_id === userId);
  return i < 0 ? null : i + 1;
}

/** Pure: the clear #1 of a tally — needs ≥ 1 vote and strictly more votes than the runner-up. Otherwise null. */
function championOf(rows) {
  if (!rows.length || rows[0].votes < 1) return null;
  if (rows[1] && rows[1].votes === rows[0].votes) return null;
  return rows[0].target_id;
}

const rowsFor = (g, category, limit = 1000) => repo.tally(g, category, limit);

function categoryField(g, cat, rows, limit = 10) {
  const top = rows.slice(0, limit);
  const champion = championOf(rows);
  const tiedFirst = rows.length > 1 && rows[0].votes === rows[1].votes;
  const lines = top.map((r, i) => {
    const mark = champion === r.target_id ? ' 👑' : (tiedFirst && r.votes === rows[0].votes ? ' 🤝' : '');
    return `${MEDALS[i] || `**${i + 1}.**`} <@${r.target_id}> — **${r.votes}** ${t(g, r.votes === 1 ? 'fnvote.vote' : 'fnvote.votes')}${mark}`;
  });
  return { name: t(g, `fnvote.${cat.id}Title`), value: lines.length ? lines.join('\n') : t(g, 'fnvote.empty'), inline: false };
}

/** Embed with the top 10 of one or both categories (used by /fnvote top and the persistent board). */
function leaderboardEmbed(g, { categories = IDS, persistent = false } = {}) {
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, persistent ? 'fnvote.boardTitle' : 'fnvote.topTitle'));
  for (const id of categories) e.addFields(categoryField(g, CATEGORIES[id], rowsFor(g, id)));
  e.addFields({ name: t(g, 'fnvote.howTitle'), value: t(g, 'fnvote.howValue') });
  e.setFooter({ text: t(g, 'fnvote.footer', { total: repo.total(g) }) });
  return e;
}

/** Embed with a member's votes received (+ rank per category) and who they voted for. */
function statusEmbed(g, user) {
  const received = new Map(repo.votesFor(g, user.id).map((r) => [r.category, r.votes]));
  const mine = new Map(repo.votesBy(g, user.id).map((r) => [r.category, r.target_id]));
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'fnvote.statusTitle', { user: user.username }));
  if (user.displayAvatarURL) e.setThumbnail(user.displayAvatarURL({ size: 128 }));
  for (const id of IDS) {
    const rows = rowsFor(g, id);
    const pos = positionOf(rows, user.id);
    const n = received.get(id) || 0;
    const rank = pos ? t(g, 'fnvote.rankN', { n: pos }) + (championOf(rows) === user.id ? ' 👑' : '') : t(g, 'fnvote.unranked');
    e.addFields({
      name: t(g, `fnvote.${id}Title`),
      value: t(g, 'fnvote.statusValue', { n, rank, voted: mine.get(id) ? `<@${mine.get(id)}>` : t(g, 'fnvote.notVoted') }),
      inline: true,
    });
  }
  return e;
}

// ---------- Champion roles ----------
async function ensureRole(guild, cat) {
  const s = settings.get(guild.id).fnvote;
  let role = s[cat.roleKey] && guild.roles.cache.get(s[cat.roleKey]);
  if (!role) role = guild.roles.cache.find((r) => r.name === cat.roleName);
  if (!role) role = await guild.roles.create({ name: cat.roleName, color: cat.color, permissions: [], mentionable: true, hoist: false, reason: 'Fortnite voting champion role' });
  if (s[cat.roleKey] !== role.id) settings.set(guild.id, `fnvote.${cat.roleKey}`, role.id);
  return role;
}

/** Give a category's champion role to the current clear #1 and take it from everyone else. Never throws. */
async function syncChampion(guild, categoryId) {
  const cat = CATEGORIES[categoryId];
  const result = { championId: null, added: false, removed: [], problem: null };
  try {
    const s = settings.get(guild.id).fnvote;
    const roleId = s[cat.roleKey];
    if (!roleId) return result;
    const problem = require('./leveling').roleProblem(guild, roleId);
    if (problem) { result.problem = problem; logger.warn(`[fnvote] ${guild.id}: cannot manage ${cat.id} role (${problem})`); return result; }
    const role = guild.roles.cache.get(roleId);
    const top = championOf(rowsFor(guild.id, cat.id));
    let member = null;
    if (top) member = guild.members.cache.get(top) || await guild.members.fetch(top).catch(() => null);
    result.championId = member ? top : null;
    const others = new Map(role.members ? [...role.members] : []);
    if (s[cat.userKey] && !others.has(s[cat.userKey])) { const prev = await guild.members.fetch(s[cat.userKey]).catch(() => null); if (prev) others.set(prev.id, prev); }
    for (const [id, m] of others) {
      if (id === result.championId) continue;
      try { await m.roles.remove(roleId, `Fortnite ${cat.id} champion changed`); result.removed.push(id); } catch (e) { logger.warn(`[fnvote] remove ${cat.id} role from ${id}: ${e.message}`); }
    }
    if (member && !member.roles.cache.has(roleId)) { try { await member.roles.add(roleId, `Fortnite best ${cat.id} (#1)`); result.added = true; } catch (e) { logger.warn(`[fnvote] add ${cat.id} role: ${e.message}`); } }
    if ((s[cat.userKey] || null) !== result.championId) settings.set(guild.id, `fnvote.${cat.userKey}`, result.championId);
  } catch (e) { logger.warn('[fnvote] syncChampion', e.message); }
  return result;
}

// ---------- Persistent leaderboard ----------
/** Edit (or create + pin) the persistent leaderboard message. Never throws. */
async function refreshLeaderboard(guild) {
  try {
    const s = settings.get(guild.id).fnvote;
    const channel = s.channelId && (guild.channels.cache.get(s.channelId) || await guild.channels.fetch(s.channelId).catch(() => null));
    if (!channel?.isTextBased()) return null;
    const payload = { embeds: [leaderboardEmbed(guild.id, { persistent: true })], allowedMentions: { parse: [] } };
    const old = s.messageId && await channel.messages.fetch(s.messageId).catch(() => null);
    if (old && old.editable !== false) return await old.edit(payload);
    const msg = await channel.send(payload);
    settings.set(guild.id, 'fnvote.messageId', msg.id);
    await msg.pin?.().catch((e) => logger.warn('[fnvote] pin', e.message));
    return msg;
  } catch (e) { logger.warn('[fnvote] refreshLeaderboard', e.message); return null; }
}

/** Refresh champions + the live board after any change. */
async function afterChange(guild) {
  const champions = {};
  for (const id of IDS) champions[id] = await syncChampion(guild, id);
  const message = await refreshLeaderboard(guild);
  return { champions, message };
}

// ---------- Voting ----------
/**
 * Cast / change a vote. Throws UserError on self-vote, bots, non-members and bad categories.
 * Returns { category, target, previous, changed, isNew, same, rank, votes }.
 */
async function vote(interaction, { category, user }) {
  const { UserError } = require('../utils/errors');
  const g = interaction.guildId;
  if (!CATEGORIES[category]) throw new UserError('fnvote.badCategory');
  const cat = category;
  if (!user) throw new UserError('fnvote.noPlayer');
  if (user.bot) throw new UserError('fnvote.botTarget');
  if (user.id === interaction.user.id) throw new UserError('fnvote.selfVote');
  const member = interaction.guild.members.cache.get(user.id) || await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) throw new UserError('fnvote.notMember');
  const res = repo.vote(g, interaction.user.id, cat, user.id);
  if (!res.same) await afterChange(interaction.guild);
  const rows = rowsFor(g, cat);
  const row = rows.find((r) => r.target_id === user.id);
  return { category: cat, target: user.id, ...res, rank: positionOf(rows, user.id), votes: row ? row.votes : 0 };
}

/** Staff setup: channel + champion roles + posted & pinned live board. */
async function setup(guild, channel, { aimRole = null, editRole = null } = {}) {
  const { UserError } = require('../utils/errors');
  if (!channel || !channel.isTextBased?.()) throw new UserError('fnvote.badChannel');
  const me = guild.members.me || await guild.members.fetchMe?.();
  const p = me && channel.permissionsFor?.(me);
  if (p && !p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new UserError('fnvote.botCantPost', { channel: `<#${channel.id}>` });
  const g = guild.id;
  const leveling = require('./leveling');
  const roles = {};
  for (const [cat, given] of [[CATEGORIES.aim, aimRole], [CATEGORIES.edit, editRole]]) {
    if (given) {
      const problem = leveling.roleProblem(guild, given.id);
      if (problem) throw new UserError(`levels.problem.${problem}`, { role: `<@&${given.id}>` });
      settings.set(g, `fnvote.${cat.roleKey}`, given.id);
      roles[cat.id] = given;
    } else roles[cat.id] = await ensureRole(guild, cat);
  }
  const prev = settings.get(g).fnvote;
  if (prev.channelId !== channel.id) settings.set(g, 'fnvote.messageId', null); // new channel → new board message
  settings.set(g, 'fnvote.channelId', channel.id);
  if (settings.get(g).fnvote.messageId && !(await channel.messages.fetch(settings.get(g).fnvote.messageId).catch(() => null))) settings.set(g, 'fnvote.messageId', null);
  const { champions, message } = await afterChange(guild);
  return { roles, champions, message };
}

/** Staff: clear votes for a new round, take the champion roles off the previous holders and refresh the board. */
async function reset(guild, category) {
  const ids = categoriesOf(category);
  let deleted = 0;
  if (ids.length === IDS.length) deleted = repo.reset(guild.id); else for (const id of ids) deleted += repo.reset(guild.id, id);
  const res = await afterChange(guild);
  return { deleted, categories: ids, ...res };
}

/** A member left: drop their votes (cast and received) and refresh. */
async function onMemberLeave(member) {
  const g = member.guild.id;
  if (!repo.purgeUser(g, member.id)) return;
  await afterChange(member.guild);
}

module.exports = {
  CATEGORIES, IDS, isStaff, categoriesOf, positionOf, championOf, leaderboardEmbed, statusEmbed,
  ensureRole, syncChampion, refreshLeaderboard, afterChange, vote, setup, reset, onMemberLeave,
};
