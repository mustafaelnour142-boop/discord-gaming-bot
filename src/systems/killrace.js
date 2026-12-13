'use strict';
/**
 * Kill race (/killrace): two teams race for the most kills. Staff create it, members join a side with buttons, each team submits its kills +
 * a screenshot (/killrace submit), staff confirm with a button → the bot announces the winner and pays coins to every member of the winning team
 * (a tie splits the reward between both teams). Buttons are `kr:<action>:<raceId>[:<side>]` so they survive restarts.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const config = require('../config');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const games = require('../config/games');
const kalja = require('./kalja');
const { UserError } = require('../utils/errors');

const MAX_KILLS = 500; const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const isStaff = kalja.isAdmin;
const SIDES = ['a', 'b'];
const teamName = (race, side) => (side === 'a' ? race.team_a : race.team_b);

/** Pure: decide the outcome from the two submissions → { winner: 'a' | 'b' | 'tie', a, b }. Throws UserError('killrace.needBoth') unless both exist. */
function outcome(subs) {
  const a = subs.find((s) => s.side === 'a'); const b = subs.find((s) => s.side === 'b');
  if (!a || !b) throw new UserError('killrace.needBoth');
  return { winner: a.kills === b.kills ? 'tie' : (a.kills > b.kills ? 'a' : 'b'), a: a.kills, b: b.kills };
}

/** Pure: who gets what. Winner side members get the full reward each; a tie gives both sides floor(reward / 2) each. */
function payouts(members, result, reward) {
  if (reward <= 0) return [];
  if (result.winner === 'tie') return members.map((m) => ({ userId: m.user_id, coins: Math.floor(reward / 2) })).filter((p) => p.coins > 0);
  return members.filter((m) => m.side === result.winner).map((m) => ({ userId: m.user_id, coins: reward }));
}

// ---------- Message ----------
function raceEmbed(g, race, members, subs) {
  const cur = config.economy?.currency || '🪙';
  const status = race.status === 'open' ? t(g, 'killrace.statusOpen') : race.status === 'done' ? t(g, 'killrace.statusDone') : t(g, 'killrace.statusCancelled');
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'killrace.title', { id: race.id, a: race.team_a, b: race.team_b }));
  const lineFor = (side) => {
    const mine = members.filter((m) => m.side === side).map((m) => `<@${m.user_id}>`);
    const sub = subs.find((s) => s.side === side);
    return `${mine.length ? mine.join(' ') : t(g, 'killrace.noPlayers')}\n${sub ? t(g, 'killrace.submitted', { kills: sub.kills, user: `<@${sub.user_id}>`, proof: sub.proof_url ? `[${t(g, 'killrace.proof')}](${sub.proof_url})` : '—' }) : t(g, 'killrace.notSubmitted')}`;
  };
  e.addFields({ name: `🅰️ ${race.team_a}`, value: lineFor('a'), inline: true }, { name: `🅱️ ${race.team_b}`, value: lineFor('b'), inline: true });
  e.setDescription(t(g, 'killrace.desc', { reward: race.reward, currency: cur, status }));
  if (race.status === 'done') {
    const label = race.winner === 'tie' ? t(g, 'killrace.tie') : t(g, 'killrace.winnerLabel', { team: teamName(race, race.winner) });
    e.addFields({ name: '🏁', value: label });
  }
  return e;
}

function raceRows(race) {
  if (race.status !== 'open') return [];
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`kr:join:${race.id}:a`).setLabel(`🅰️ ${race.team_a}`.slice(0, 80)).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`kr:join:${race.id}:b`).setLabel(`🅱️ ${race.team_b}`.slice(0, 80)).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`kr:leave:${race.id}`).setLabel('🚪').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`kr:confirm:${race.id}`).setLabel('✅ تأكيد (إدارة)').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`kr:cancel:${race.id}`).setLabel('❌ إلغاء (إدارة)').setStyle(ButtonStyle.Secondary),
  )];
}

const payload = (g, race) => ({ embeds: [raceEmbed(g, race, repo.fnpack.races.members(race.id), repo.fnpack.races.subs(race.id))], components: raceRows(race), allowedMentions: { parse: [] } });

/** Re-render the race message (best effort). */
async function refresh(guild, race) {
  try {
    const fresh = repo.fnpack.races.get(guild.id, race.id);
    const ch = fresh.channel_id && (guild.channels.cache.get(fresh.channel_id) || await guild.channels.fetch(fresh.channel_id).catch(() => null));
    const msg = ch && fresh.message_id && await ch.messages.fetch(fresh.message_id).catch(() => null);
    if (msg) await msg.edit(payload(guild.id, fresh));
    return Boolean(msg);
  } catch (e) { logger.warn(`[killrace] refresh: ${e.message}`); return false; }
}

// ---------- Commands ----------
/** Staff: open a race and post its message (Fortnite channel from settings, else the current channel). */
async function create(interaction, { teamA, teamB, reward }) {
  const g = interaction.guildId;
  const a = String(teamA || '').trim(); const b = String(teamB || '').trim();
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) throw new UserError('killrace.badTeams');
  const max = settings.get(g).fnpack.killrace.maxReward;
  const coins = reward ?? 0;
  if (!Number.isInteger(coins) || coins < 0 || coins > max) throw new UserError('killrace.badReward', { max });
  const s = settings.get(g).fnpack;
  const channel = (s.channelId && (interaction.guild.channels.cache.get(s.channelId))) || interaction.channel;
  const id = repo.fnpack.races.create(g, { channelId: channel.id, teamA: a, teamB: b, reward: coins, createdBy: interaction.user.id });
  const race = repo.fnpack.races.get(g, id);
  const msg = await channel.send(payload(g, race));
  repo.fnpack.races.setMessage(id, channel.id, msg.id);
  return { race: repo.fnpack.races.get(g, id), channel, message: msg };
}

function openRace(g, id) {
  const race = repo.fnpack.races.get(g, id);
  if (!race) throw new UserError('killrace.notFound', { id });
  if (race.status !== 'open') throw new UserError('killrace.closed', { id });
  return race;
}

/** Download the screenshot so the proof stays in the channel (Discord CDN links of slash attachments expire). */
async function downloadProof(att, fetchFn = fetch) {
  try {
    const res = await fetchFn(att.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })[String(att.contentType).split(';')[0]] || 'png';
    return new AttachmentBuilder(buf, { name: `killrace-proof.${ext}` });
  } catch { return null; }
}

/** A team member submits their team's kills + screenshot (can be re-submitted until staff confirm). */
async function submit(interaction, { id, kills, screenshot }, { fetchFn } = {}) {
  const g = interaction.guildId;
  const race = openRace(g, id);
  const side = repo.fnpack.races.sideOf(race.id, interaction.user.id);
  if (!side) throw new UserError('killrace.notMember');
  if (!Number.isInteger(kills) || kills < 0 || kills > MAX_KILLS) throw new UserError('killrace.badKills', { max: MAX_KILLS });
  if (!screenshot || !String(screenshot.contentType || '').startsWith('image/')) throw new UserError('killrace.notImage');
  if (screenshot.size > MAX_IMAGE_BYTES) throw new UserError('killrace.imageTooBig');
  const channel = interaction.guild.channels.cache.get(race.channel_id) || interaction.channel;
  const file = await downloadProof(screenshot, fetchFn);
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'killrace.proofTitle', { id: race.id, team: teamName(race, side) }))
    .setDescription(t(g, 'killrace.proofDesc', { user: `<@${interaction.user.id}>`, kills }));
  if (file) e.setImage(`attachment://${file.name}`); else e.setImage(screenshot.url);
  const sent = await channel.send({ embeds: [e], files: file ? [file] : [], allowedMentions: { parse: [] } });
  const proofUrl = sent.attachments?.first?.()?.url || sent.embeds?.[0]?.image?.url || screenshot.url;
  repo.fnpack.races.submit(race.id, side, interaction.user.id, kills, proofUrl, sent.id);
  await refresh(interaction.guild, race);
  return { race, side, kills };
}

/** Staff confirm: decide the winner, pay coins, announce. Returns { result, paid }. Idempotent: a second confirm throws killrace.closed. */
async function confirm(guild, id, byMember) {
  const g = guild.id;
  if (!isStaff(byMember)) throw new UserError('killrace.staffOnly');
  const race = openRace(g, id);
  const result = outcome(repo.fnpack.races.subs(race.id));
  if (!repo.fnpack.races.finish(race.id, 'done', result.winner)) throw new UserError('killrace.closed', { id });
  const paid = payouts(repo.fnpack.races.members(race.id), result, race.reward);
  for (const p of paid) repo.members.addCoins(g, p.userId, p.coins);
  const fresh = repo.fnpack.races.get(g, race.id);
  await refresh(guild, fresh);
  const ch = guild.channels.cache.get(race.channel_id);
  if (ch?.isTextBased?.()) {
    const cur = config.economy?.currency || '🪙';
    const text = result.winner === 'tie'
      ? t(g, 'killrace.announceTie', { id: race.id, a: race.team_a, b: race.team_b, kills: result.a, coins: Math.floor(race.reward / 2), currency: cur })
      : t(g, 'killrace.announceWin', { id: race.id, team: teamName(race, result.winner), ka: result.winner === 'a' ? result.a : result.b, other: teamName(race, result.winner === 'a' ? 'b' : 'a'), kb: result.winner === 'a' ? result.b : result.a, coins: race.reward, currency: cur, players: paid.map((p) => `<@${p.userId}>`).join(' ') || '—' });
    await ch.send({ content: text, allowedMentions: { users: paid.map((p) => p.userId) } }).catch((e) => logger.warn(`[killrace] announce: ${e.message}`));
  }
  return { race: fresh, result, paid };
}

async function cancel(guild, id, byMember) {
  if (!isStaff(byMember)) throw new UserError('killrace.staffOnly');
  const race = openRace(guild.id, id);
  repo.fnpack.races.finish(race.id, 'cancelled', null);
  await refresh(guild, repo.fnpack.races.get(guild.id, race.id));
  return race;
}

function listEmbed(g, rows) {
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(t(g, 'killrace.listTitle'));
  e.setDescription(rows.length ? rows.map((r) => `**#${r.id}** ${r.team_a} 🆚 ${r.team_b} — ${r.status === 'open' ? '🟢' : r.status === 'done' ? '🏁' : '⛔'} ${r.reward ? `(+${r.reward})` : ''}`).join('\n') : t(g, 'killrace.empty'));
  return e;
}

// ---------- Buttons ----------
async function handleComponent(interaction, { action, args }) {
  const g = interaction.guildId; const id = Number(args[0]);
  const reply = (type, key, vars) => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
  if (!Number.isInteger(id)) return reply('error', 'killrace.notFound', { id: args[0] });
  if (action === 'join' || action === 'leave') {
    const race = openRace(g, id);
    if (action === 'leave') {
      if (repo.fnpack.races.subs(race.id).some((s) => s.user_id === interaction.user.id)) throw new UserError('killrace.alreadySubmittedLeave');
      repo.fnpack.races.leave(race.id, interaction.user.id); await refresh(interaction.guild, race); return reply('success', 'killrace.left', { id });
    }
    const side = args[1];
    if (!SIDES.includes(side)) return reply('error', 'killrace.notFound', { id });
    if (repo.fnpack.races.subs(race.id).some((s) => s.side !== side && s.user_id === interaction.user.id)) throw new UserError('killrace.alreadySubmittedOther');
    const res = repo.fnpack.races.join(race.id, interaction.user.id, side);
    await refresh(interaction.guild, race);
    return reply('success', res === 'same' ? 'killrace.joinedSame' : 'killrace.joined', { team: teamName(race, side), id });
  }
  if (action === 'confirm') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await confirm(interaction.guild, id, interaction.member);
    return interaction.editReply({ embeds: [embeds.success(g, t(g, 'killrace.confirmed', { id, n: res.paid.length }))] });
  }
  if (action === 'cancel') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await cancel(interaction.guild, id, interaction.member);
    return interaction.editReply({ embeds: [embeds.success(g, t(g, 'killrace.cancelled', { id }))] });
  }
  return reply('error', 'killrace.notFound', { id });
}

module.exports = { customIdPrefix: 'kr', isStaff, outcome, payouts, raceEmbed, raceRows, create, submit, confirm, cancel, refresh, listEmbed, handleComponent, openRace, MAX_KILLS };
