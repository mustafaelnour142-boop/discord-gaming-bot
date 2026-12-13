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

// ---------- Voting panel (no typing: one button per player) ----------
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const BUTTON_MAX = 25; // 5 rows x 5 buttons
const SELECT_SIZE = 25; // options per select menu
const PANEL_MAX = SELECT_SIZE * 5; // 5 select menus per message
const MSG_KEY = { aim: 'messageId', edit: 'editMessageId' };

/**
 * Candidates for the panel: members with the Fortnite game role (unless settings.fnvote.useGameRole is false) plus the staff-managed
 * "include" list, minus the "exclude" list. Bots and people who left are never candidates. Sorted by display name.
 * Returns [{ id, name }].
 */
function candidates(guild) {
  const s = settings.get(guild.id);
  const found = new Map();
  const put = (m) => { if (m && !m.user?.bot) found.set(m.id, m.displayName || m.user?.username || m.id); };
  const roleId = s.gameRoles?.fortnite;
  if (s.fnvote.useGameRole !== false && roleId) { const role = guild.roles.cache.get(roleId); if (role?.members) for (const m of role.members.values()) put(m); }
  for (const row of repo.players(guild.id)) {
    if (row.mode === 'exclude') { found.delete(row.user_id); continue; }
    put(guild.members.cache.get(row.user_id));
  }
  return [...found].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ar') || a.id.localeCompare(b.id));
}

const clip = (str, n) => (str.length > n ? str.slice(0, n - 1) + '…' : str);

/** Pure: the component rows for one category. ≤ 25 players → buttons; more → select menus of 25 (max 125 players). */
function panelComponents(cat, players, votesById, championId) {
  if (!players.length) return [];
  if (players.length <= BUTTON_MAX) {
    const rows = [];
    for (let i = 0; i < players.length; i += 5) {
      rows.push(new ActionRowBuilder().addComponents(players.slice(i, i + 5).map((p) => {
        const n = votesById.get(p.id) || 0;
        return new ButtonBuilder().setCustomId(`fnv:v:${cat.id}:${p.id}`).setEmoji(cat.emoji).setLabel(clip(n ? `${p.name} • ${n}` : p.name, 80))
          .setStyle(championId === p.id ? ButtonStyle.Success : ButtonStyle.Secondary);
      })));
    }
    return rows;
  }
  const rows = [];
  const shown = players.slice(0, PANEL_MAX);
  for (let i = 0; i < shown.length; i += SELECT_SIZE) {
    const part = shown.slice(i, i + SELECT_SIZE);
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`fnv:sel:${cat.id}:${i / SELECT_SIZE}`)
      .setPlaceholder(clip(`${cat.emoji} ${part[0].name} … ${part[part.length - 1].name}`, 150))
      .addOptions(part.map((p) => { const n = votesById.get(p.id) || 0; return { label: clip(p.name, 100), value: p.id, description: `${n}`, emoji: cat.emoji }; }))));
  }
  return rows;
}

/** The panel embed of one category: how to vote + live top 5. */
function panelEmbed(g, cat, rows, playersCount) {
  const field = categoryField(g, cat, rows, 5);
  const e = embeds.base(g).setColor(cat.color).setTitle(t(g, `fnvote.panel${cat.id === 'aim' ? 'Aim' : 'Edit'}Title`))
    .setDescription(playersCount ? t(g, 'fnvote.panelHow') : t(g, 'fnvote.panelEmpty'))
    .addFields({ name: t(g, 'fnvote.panelTop'), value: field.value, inline: false });
  if (playersCount > PANEL_MAX) e.addFields({ name: '\u200b', value: t(g, 'fnvote.panelMore', { max: PANEL_MAX }) });
  e.setFooter({ text: t(g, 'fnvote.panelFooter', { total: repo.total(g, cat.id), players: playersCount }) });
  return e;
}

/** Post/edit the panel messages once. Never throws. Returns [aimMessage, editMessage] (null where unavailable). */
async function renderPanel(guild) {
  try {
    const s = settings.get(guild.id).fnvote;
    const channel = s.channelId && (guild.channels.cache.get(s.channelId) || await guild.channels.fetch(s.channelId).catch(() => null));
    if (!channel?.isTextBased()) return [null, null];
    const players = candidates(guild);
    const out = [];
    for (const id of IDS) {
      const cat = CATEGORIES[id];
      const rows = rowsFor(guild.id, id);
      const votes = new Map(rows.map((r) => [r.target_id, r.votes]));
      const payload = { embeds: [panelEmbed(guild.id, cat, rows, players.length)], components: panelComponents(cat, players, votes, championOf(rows)), allowedMentions: { parse: [] } };
      const key = MSG_KEY[id];
      const old = settings.get(guild.id).fnvote[key] && await channel.messages.fetch(settings.get(guild.id).fnvote[key]).catch(() => null);
      if (old) { try { out.push(await old.edit(payload)); continue; } catch (e) { logger.warn(`[fnvote] panel edit failed (${e.message}), re-posting`); } }
      const msg = await channel.send(payload);
      settings.set(guild.id, `fnvote.${key}`, msg.id);
      await msg.pin?.().catch((e) => logger.warn('[fnvote] pin', e.message));
      out.push(msg);
    }
    return out;
  } catch (e) { logger.warn('[fnvote] refreshPanel', e.message); return [null, null]; }
}

const inflight = new Map();
/** Refresh the panel. Overlapping calls are coalesced: a call during a refresh triggers exactly one more render afterwards. Never throws. */
function refreshPanel(guild) {
  const cur = inflight.get(guild.id);
  if (cur) { cur.dirty = true; return cur.promise; }
  const state = { dirty: false, promise: null };
  state.promise = (async () => {
    try { let result; do { state.dirty = false; result = await renderPanel(guild); } while (state.dirty); return result; } finally { inflight.delete(guild.id); }
  })();
  inflight.set(guild.id, state);
  return state.promise;
}
const refreshLeaderboard = refreshPanel; // backwards-compatible name

/** Refresh champions + the live panel after any change. */
async function afterChange(guild) {
  const champions = {};
  for (const id of IDS) champions[id] = await syncChampion(guild, id);
  const messages = await refreshPanel(guild);
  return { champions, message: messages[0], messages };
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
  if (prev.channelId !== channel.id) for (const key of Object.values(MSG_KEY)) settings.set(g, `fnvote.${key}`, null); // new channel → new panel messages
  settings.set(g, 'fnvote.channelId', channel.id);
  for (const key of Object.values(MSG_KEY)) { // an existing message (e.g. the old pinned leaderboard) is edited into the panel; a deleted one is re-posted
    const id = settings.get(g).fnvote[key];
    if (id && !(await channel.messages.fetch(id).catch(() => null))) settings.set(g, `fnvote.${key}`, null);
  }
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

/** A member left: drop their votes (cast and received) and candidate override, then refresh champions + panel. */
async function onMemberLeave(member) {
  const g = member.guild.id;
  const purged = repo.purgeUser(g, member.id);
  if (purged) await afterChange(member.guild);
  else if (settings.get(g).fnvote.channelId) await refreshPanel(member.guild);
}

/** Role / nickname changes that alter the candidate list or a button label → refresh the panel. Never throws. */
async function onMemberUpdate(oldMember, newMember) {
  try {
    const guild = newMember.guild; const s = settings.get(guild.id);
    if (!s.fnvote.channelId || newMember.user?.bot) return false;
    const roleId = s.gameRoles?.fortnite;
    const roleChanged = Boolean(roleId) && oldMember.roles.cache.has(roleId) !== newMember.roles.cache.has(roleId);
    const nameChanged = oldMember.nickname !== newMember.nickname && candidates(guild).some((p) => p.id === newMember.id);
    if (!roleChanged && !nameChanged) return false;
    await refreshPanel(guild);
    return true;
  } catch (e) { logger.warn('[fnvote] onMemberUpdate', e.message); return false; }
}

/** The ephemeral confirmation embed for a cast vote (shared by /fnvote vote and the panel). */
function voteEmbed(g, res) {
  const cat = CATEGORIES[res.category];
  const vars = { emoji: cat.emoji, category: t(g, `fnvote.${res.category}Name`), player: `<@${res.target}>`, previous: res.previous ? `<@${res.previous}>` : '', votes: res.votes, rank: res.rank };
  return embeds.success(g, t(g, res.same ? 'fnvote.votedSame' : (res.changed ? 'fnvote.votedChanged' : 'fnvote.voted'), vars));
}

// ---------- Candidate list (staff) ----------
/** Staff: make a member a candidate (also undoes an earlier removal of a game-role holder). */
async function addPlayer(guild, user, by) {
  const { UserError } = require('../utils/errors');
  if (!user) throw new UserError('fnvote.noPlayer');
  if (user.bot) throw new UserError('fnvote.botTarget');
  const member = guild.members.cache.get(user.id) || await guild.members.fetch(user.id).catch(() => null);
  if (!member) throw new UserError('fnvote.notMember');
  if (candidates(guild).some((p) => p.id === user.id)) throw new UserError('fnvote.alreadyPlayer', { player: `<@${user.id}>` });
  repo.setPlayer(guild.id, user.id, 'include', by);
  await refreshPanel(guild);
  return { count: candidates(guild).length };
}

/** Staff: take a member off the panel (their received votes are deleted). Game-role holders are put on the exclude list instead. */
async function removePlayer(guild, user) {
  const { UserError } = require('../utils/errors');
  if (!user) throw new UserError('fnvote.noPlayer');
  if (!candidates(guild).some((p) => p.id === user.id)) throw new UserError('fnvote.notPlayer', { player: `<@${user.id}>` });
  const roleId = settings.get(guild.id).gameRoles?.fortnite;
  const member = guild.members.cache.get(user.id);
  const viaRole = settings.get(guild.id).fnvote.useGameRole !== false && Boolean(roleId) && Boolean(member?.roles.cache.has(roleId));
  if (viaRole) repo.setPlayer(guild.id, user.id, 'exclude', null); else repo.deletePlayer(guild.id, user.id);
  const votesRemoved = repo.purgeTarget(guild.id, user.id);
  await afterChange(guild);
  return { viaRole, votesRemoved, count: candidates(guild).length };
}

function playersEmbed(g, guild) {
  const list = candidates(guild);
  const manual = new Set(repo.players(g).filter((r) => r.mode === 'include').map((r) => r.user_id));
  const lines = list.slice(0, 60).map((p) => `• <@${p.id}>${manual.has(p.id) ? ' ✋' : ''}`);
  return embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'fnvote.playersTitle', { n: list.length }))
    .setDescription(lines.length ? lines.join('\n') + (list.length > 60 ? `\n… +${list.length - 60}` : '') : t(g, 'fnvote.panelEmpty'))
    .setFooter({ text: t(g, 'fnvote.playersFooter') });
}

// ---------- Panel clicks ----------
/** Buttons `fnv:v:<category>:<userId>` and select menus `fnv:sel:<category>:<n>`. Ids carry all data, so the panel survives restarts. */
async function handleComponent(interaction, { action, args }) {
  const { UserError, safeReply } = require('../utils/errors');
  const g = interaction.guildId;
  const category = args[0];
  const targetId = action === 'sel' ? interaction.values?.[0] : args[1];
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!CATEGORIES[category] || !targetId) throw new UserError('fnvote.badCategory');
  const guild = interaction.guild;
  if (!candidates(guild).some((p) => p.id === targetId)) { refreshPanel(guild); throw new UserError('fnvote.notCandidate'); }
  const member = guild.members.cache.get(targetId) || await guild.members.fetch(targetId).catch(() => null);
  if (!member) throw new UserError('fnvote.notMember');
  const res = await vote(interaction, { category, user: member.user });
  await safeReply(interaction, { embeds: [voteEmbed(g, res)] });
}

module.exports = {
  customIdPrefix: 'fnv', handleComponent, candidates, panelComponents, panelEmbed, renderPanel, refreshPanel, onMemberUpdate, voteEmbed, addPlayer, removePlayer, playersEmbed, BUTTON_MAX, PANEL_MAX,
  CATEGORIES, IDS, isStaff, categoriesOf, positionOf, championOf, leaderboardEmbed, statusEmbed,
  ensureRole, syncChampion, refreshLeaderboard, afterChange, vote, setup, reset, onMemberLeave,
};
