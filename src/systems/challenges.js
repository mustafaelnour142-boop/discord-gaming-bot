'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const pool = require('../data/challenges');
const { challenges, members } = require('../db/repositories');
const { dayKey, weekKey } = require('../utils/time');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');

const periodKey = (period, d = new Date()) => (period === 'daily' ? `d:${dayKey(d)}` : `w:${weekKey(d)}`);

function seededPick(arr, n, seedStr) {
  let h = 2166136261; for (const c of seedStr) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; const j = h % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

/** Active challenges for a guild+period: deterministic rotation from the pool + admin custom ones. */
function active(guildId, period) {
  const pk = periodKey(period);
  const base = seededPick(pool[period], pool.perPeriod[period], `${guildId}:${pk}`);
  const custom = challenges.listCustom(guildId, period).map((c) => ({ key: `c${c.id}`, title: c.title, kind: c.kind, target: c.target, reward: c.reward, game: c.game }));
  return { periodKey: pk, list: [...base, ...custom] };
}

/** Increment progress for every active challenge of this kind (called by systems). */
function track(guildId, userId, kind, n = 1, game = null) {
  try {
    for (const period of ['daily', 'weekly']) {
      const { periodKey: pk, list } = active(guildId, period);
      for (const c of list) if (c.kind === kind && (!c.game || !game || c.game === game)) challenges.addProgress(guildId, userId, pk, c.key, n);
    }
  } catch { /* never break callers */ }
}

function status(guildId, userId, period) {
  const { periodKey: pk, list } = active(guildId, period);
  return list.map((c) => {
    const p = challenges.getProgress(guildId, userId, pk, c.key);
    const progress = p?.progress || 0;
    const st = p?.status || 'active';
    return { ...c, periodKey: pk, progress, status: st, done: c.kind !== 'manual' ? progress >= c.target : st === 'approved' };
  });
}

/** Claim all completed challenges. Returns { claimed: [], coins }. */
function claimAll(guildId, userId) {
  let coins = 0; const claimed = [];
  for (const period of ['daily', 'weekly']) {
    for (const c of status(guildId, userId, period)) {
      if (c.done && c.status !== 'claimed') { challenges.setStatus(guildId, userId, c.periodKey, c.key, 'claimed'); coins += c.reward; claimed.push(c); }
    }
  }
  if (coins) members.addCoins(guildId, userId, coins);
  return { claimed, coins };
}

function reviewButtons(guildId, userId, pk, key) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('chal', 'ok', userId, pk, key)).setLabel(t(guildId, 'common.approve')).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(cid('chal', 'no', userId, pk, key)).setLabel(t(guildId, 'common.reject')).setStyle(ButtonStyle.Danger),
  );
}

module.exports = {
  customIdPrefix: 'chal', periodKey, active, track, status, claimAll, reviewButtons, seededPick,
  async handleComponent(interaction, { action, args }) {
    const perms = require('../utils/permissions');
    const g = interaction.guildId;
    if (!perms.hasLevel(interaction.member, 'mod')) return interaction.reply({ embeds: [embeds.error(g, t(g, 'errors.noPermission', { level: t(g, 'permissions.levels.mod') }))], flags: MessageFlags.Ephemeral });
    const [userId, pk, key] = [args[0], `${args[1]}:${args[2]}`, args[3]];
    const approved = action === 'ok';
    challenges.setStatus(g, userId, pk, key, approved ? 'approved' : 'rejected');
    await interaction.update({ components: [], embeds: [embeds.base(g, approved ? 'success' : 'error').setDescription(t(g, approved ? 'challenges.approved' : 'challenges.rejected', { user: `<@${userId}>`, mod: `<@${interaction.user.id}>` }))] });
    const user = await interaction.client.users.fetch(userId).catch(() => null);
    await user?.send({ embeds: [embeds.info(g, t(g, approved ? 'challenges.dmApproved' : 'challenges.dmRejected', { server: interaction.guild.name }))] }).catch(() => {});
  },
};
