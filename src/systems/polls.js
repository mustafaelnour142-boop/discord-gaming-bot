'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { polls } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid, chunk } = require('../utils/helpers');
const { ts } = require('../utils/time');

const NUM = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

/** Advanced polls (feature 33): multi-choice, anonymous/hidden results, role-restricted, timed. */
function render(guildId, poll) {
  const ended = !!poll.ended;
  const tally = Object.fromEntries(polls.tally(poll.id).map((r) => [r.option_idx, r.c]));
  const total = Object.values(tally).reduce((a, b) => a + b, 0);
  const voters = polls.voters(poll.id);
  const hide = poll.anonymous && !ended;
  const lines = poll.options.map((o, i) => {
    if (hide) return `${NUM[i]} ${o}`;
    const c = tally[i] || 0; const pct = total ? Math.round((c / total) * 100) : 0;
    return `${NUM[i]} **${o}**\n\`${embeds.bar(c, total)}\` ${pct}% (${c})`;
  });
  const meta = [
    poll.multiple ? t(guildId, 'polls.multiple') : t(guildId, 'polls.single'),
    poll.anonymous ? t(guildId, 'polls.hidden') : null,
    poll.role_id ? t(guildId, 'polls.roleOnly', { role: `<@&${poll.role_id}>` }) : null,
    poll.ends_at ? (ended ? t(guildId, 'polls.endedAt', { time: ts(poll.ends_at, 'f') }) : t(guildId, 'polls.endsAt', { time: ts(poll.ends_at, 'R') })) : null,
    t(guildId, 'polls.voters', { n: voters }),
  ].filter(Boolean).join(' • ');
  const e = embeds.base(guildId, ended ? 'info' : 'primary').setTitle(`📊 ${poll.question}`).setDescription(lines.join('\n\n') + `\n\n${meta}`).setFooter({ text: `Poll #${poll.id}${ended ? ' • ' + t(guildId, 'polls.closed') : ''}` });
  const rows = ended ? [] : chunk(poll.options.map((o, i) => new ButtonBuilder().setCustomId(cid('poll', 'v', poll.id, i)).setEmoji(NUM[i]).setStyle(ButtonStyle.Secondary)), 5).map((c) => new ActionRowBuilder().addComponents(c));
  if (!ended && rows.length < 5) rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid('poll', 'clear', poll.id)).setLabel(t(guildId, 'polls.clearVote')).setStyle(ButtonStyle.Danger)));
  return { embeds: [e], components: rows };
}

async function end(client, pollId) {
  const poll = polls.get(pollId);
  if (!poll || poll.ended) return;
  polls.end(poll.id);
  const guild = client.guilds.cache.get(poll.guild_id);
  const ch = guild?.channels.cache.get(poll.channel_id);
  const msg = ch && poll.message_id && await ch.messages.fetch(poll.message_id).catch(() => null);
  if (msg) await msg.edit(render(poll.guild_id, { ...poll, ended: 1 })).catch(() => {});
}

module.exports = {
  customIdPrefix: 'poll', render, end, NUM,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const poll = polls.get(Number(args[0]));
    const eph = (key, vars, type = 'error') => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
    if (!poll || poll.ended) return eph('polls.notActive');
    if (poll.role_id && !interaction.member.roles.cache.has(poll.role_id)) return eph('polls.needRole', { role: `<@&${poll.role_id}>` });
    const uid = interaction.user.id;
    if (action === 'clear') { polls.unvote(poll.id, uid); await interaction.update(render(g, poll)); return; }
    const idx = Number(args[1]);
    const mine = polls.votesOf(poll.id, uid);
    if (mine.includes(idx)) polls.unvote(poll.id, uid, idx);
    else { if (!poll.multiple) polls.unvote(poll.id, uid); polls.vote(poll.id, uid, idx); }
    await interaction.update(render(g, poll));
    if (poll.anonymous) await interaction.followUp({ embeds: [embeds.success(g, t(g, 'polls.voted'))], flags: MessageFlags.Ephemeral });
  },
};
