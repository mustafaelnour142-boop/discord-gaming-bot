'use strict';
/**
 * Weekly server summary: most active members, message/voice totals and new
 * members over the last 7 days, posted automatically (settings.weeklySummary)
 * or on demand with /summary now.
 */
const settings = require('../db/repositories/settings');
const { stats } = require('../db/repositories');
const embeds = require('../utils/embeds');
const { t } = require('../utils/i18n');
const { num } = require('../utils/helpers');
const logger = require('../utils/logger');

const dayStr = (d) => d.toISOString().slice(0, 10);

/** Pure-ish stats for the last 7 days (activity_daily + member join dates). */
function collect(guild, now = new Date()) {
  const since = dayStr(new Date(now.getTime() - 7 * 864e5));
  const totals = stats.activePlayers(guild.id, since) || { c: 0, msgs: 0, vm: 0 };
  const top = stats.topActive(guild.id, since, 5) || [];
  const sinceTs = now.getTime() - 7 * 864e5;
  let newMembers = 0;
  for (const m of guild.members?.cache?.values() || []) {
    if (!m.user?.bot && m.joinedTimestamp && m.joinedTimestamp >= sinceTs) newMembers++;
  }
  return {
    since,
    messages: totals.msgs || 0,
    voiceMinutes: totals.vm || 0,
    activeMembers: totals.c || 0,
    newMembers,
    memberCount: guild.memberCount || guild.members?.cache?.size || 0,
    top: top.map((r) => ({ userId: r.user_id, messages: r.msgs || 0, voiceMinutes: r.vm || 0 })),
  };
}

function embed(guild, stats) {
  const g = guild.id;
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
  const topLines = stats.top.length
    ? stats.top.map((r, i) => `${medals[i]} <@${r.userId}> — 💬 ${num(r.messages)} • 🔊 ${num(r.voiceMinutes)} ${t(g, 'summary.minutes')}`).join('\n')
    : t(g, 'summary.noActivity');
  return embeds.base(g).setTitle(t(g, 'summary.title', { server: guild.name }))
    .setDescription(t(g, 'summary.intro'))
    .addFields(
      { name: t(g, 'summary.topActive'), value: topLines },
      { name: t(g, 'summary.messages'), value: `💬 ${num(stats.messages)}`, inline: true },
      { name: t(g, 'summary.voice'), value: `🔊 ${num(stats.voiceMinutes)} ${t(g, 'summary.minutes')}`, inline: true },
      { name: t(g, 'summary.activeMembers'), value: `👥 ${num(stats.activeMembers)}`, inline: true },
      { name: t(g, 'summary.newMembers'), value: `✨ ${num(stats.newMembers)}`, inline: true },
      { name: t(g, 'summary.totalMembers'), value: `🏠 ${num(stats.memberCount)}`, inline: true },
    )
    .setFooter({ text: t(g, 'summary.footer') });
}

async function post(guild, channelId) {
  const channel = channelId && guild.channels.cache.get(channelId);
  if (!channel?.isTextBased()) return false;
  await channel.send({ embeds: [embed(guild, collect(guild))] });
  return true;
}

/** Scheduler tick (hourly): post when the configured weekday/hour arrives, once per week. */
async function tick(client, now = new Date()) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const s = settings.get(guild.id).weeklySummary;
      if (!s?.enabled || !s.channelId) continue;
      if (now.getDay() !== (s.day ?? 5) || now.getHours() < (s.hour ?? 18)) continue;
      const week = `${now.getFullYear()}-W${Math.ceil(((now - new Date(now.getFullYear(), 0, 1)) / 864e5 + 1) / 7)}`;
      if (s.lastWeek === week) continue;
      if (await post(guild, s.channelId)) settings.set(guild.id, 'weeklySummary.lastWeek', week);
    } catch (e) { logger.warn('[weeklySummary]', guild.id, e.message); }
  }
}

module.exports = { collect, embed, post, tick };
