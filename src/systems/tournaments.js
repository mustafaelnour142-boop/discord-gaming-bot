'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { tournaments, matches, members } = require('../db/repositories');
const settings = require('../db/repositories/settings');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid, shuffle } = require('../utils/helpers');
const games = require('../config/games');
const { UserError } = require('../utils/errors');

/**
 * Single-elimination bracket generation (feature 17). Pure function, tested.
 * Pads to the next power of two with byes; byes auto-advance.
 */
function generateBracket(players) {
  const n = players.length;
  if (n < 2) throw new Error('NEED_2');
  let size = 1; while (size < n) size *= 2;
  const rounds = Math.log2(size);
  const seeded = [...players, ...Array(size - n).fill(null)];
  // spread byes: pair seed i with seed size-1-i
  const firstRound = [];
  for (let i = 0; i < size / 2; i++) firstRound.push([seeded[i], seeded[size - 1 - i]]);
  const out = [];
  firstRound.forEach(([p1, p2], i) => {
    const bye = !p1 || !p2;
    out.push({ round: 1, position: i, p1: p1 || p2, p2: p1 && p2 ? p2 : null, winner: bye ? (p1 || p2) : null, status: bye ? 'bye' : 'pending' });
  });
  for (let r = 2; r <= rounds; r++) for (let i = 0; i < size / 2 ** r; i++) out.push({ round: r, position: i, p1: null, p2: null, status: 'pending' });
  // propagate byes to round 2
  for (const m of out.filter((x) => x.round === 1 && x.status === 'bye')) {
    const next = out.find((x) => x.round === 2 && x.position === Math.floor(m.position / 2));
    if (next) next[m.position % 2 === 0 ? 'p1' : 'p2'] = m.winner;
  }
  return { rounds, matches: out };
}

function roundName(guildId, round, rounds) {
  const fromEnd = rounds - round;
  if (fromEnd === 0) return t(guildId, 'tournaments.final');
  if (fromEnd === 1) return t(guildId, 'tournaments.semi');
  if (fromEnd === 2) return t(guildId, 'tournaments.quarter');
  return t(guildId, 'tournaments.round', { n: round });
}

function bracketText(guildId, tid) {
  const list = tournaments.matches(tid);
  if (!list.length) return t(guildId, 'tournaments.noBracket');
  const rounds = Math.max(...list.map((m) => m.round));
  const p = (id) => (id ? `<@${id}>` : '`TBD`');
  let out = '';
  for (let r = 1; r <= rounds; r++) {
    out += `\n**${roundName(guildId, r, rounds)}**\n`;
    for (const m of list.filter((x) => x.round === r)) {
      if (m.status === 'bye') { out += `\`#${m.id}\` ${p(m.p1)} — BYE ✅\n`; continue; }
      const score = m.status === 'done' ? ` **${m.score1}-${m.score2}**` : '';
      out += `\`#${m.id}\` ${p(m.p1)}${m.winner && m.winner === m.p1 ? ' 🏅' : ''} 🆚 ${p(m.p2)}${m.winner && m.winner === m.p2 ? ' 🏅' : ''}${score}\n`;
    }
  }
  return out.slice(0, 4000);
}

function card(guildId, tour) {
  const parts = tournaments.participants(tour.id);
  const lang = settings.get(guildId).language;
  const game = games.get(tour.game);
  const e = embeds.base(guildId).setColor(game?.color ?? 0xf1c40f).setTitle(`🏆 ${tour.name}`)
    .addFields(
      { name: t(guildId, 'tournaments.game'), value: game ? `${game.emoji} ${game.name[lang]}` : tour.game, inline: true },
      { name: t(guildId, 'tournaments.players'), value: `${parts.length}/${tour.max_players}`, inline: true },
      { name: t(guildId, 'tournaments.status'), value: t(guildId, `tournaments.statuses.${tour.status}`), inline: true },
      { name: t(guildId, 'tournaments.prize'), value: tour.prize || '—', inline: true },
      { name: t(guildId, 'tournaments.start'), value: tour.starts_at ? `<t:${Math.floor(tour.starts_at / 1000)}:F>` : '—', inline: true },
    ).setFooter({ text: `ID: ${tour.id}` });
  if (tour.rules) e.setDescription(tour.rules);
  if (tour.winner_id) e.addFields({ name: t(guildId, 'tournaments.champion'), value: `👑 <@${tour.winner_id}>` });
  const open = tour.status === 'registration';
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('tour', 'join', tour.id)).setLabel(t(guildId, 'tournaments.register')).setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(!open),
    new ButtonBuilder().setCustomId(cid('tour', 'leave', tour.id)).setLabel(t(guildId, 'tournaments.unregister')).setStyle(ButtonStyle.Secondary).setDisabled(!open),
    new ButtonBuilder().setCustomId(cid('tour', 'bracket', tour.id)).setLabel(t(guildId, 'tournaments.bracket')).setEmoji('📊').setStyle(ButtonStyle.Primary),
  );
  return { embeds: [e], components: [row] };
}

async function refresh(guild, tour) {
  const ch = guild.channels.cache.get(tour.channel_id);
  const msg = ch && tour.message_id && await ch.messages.fetch(tour.message_id).catch(() => null);
  if (msg) await msg.edit(card(guild.id, tour)).catch(() => {});
}

function start(tour) {
  const parts = tournaments.participants(tour.id).map((p) => p.user_id);
  if (parts.length < 2) throw new UserError('tournaments.notEnough');
  const { matches: list } = generateBracket(shuffle(parts));
  tournaments.insertMatches(tour.id, list);
  tournaments.update(tour.id, { status: 'running' });
}

/** Report a bracket match result; advances winner; returns { champion } when final is decided. */
function reportResult(guildId, tour, matchId, score1, score2) {
  const m = tournaments.match(matchId);
  if (!m || m.tournament_id !== tour.id) throw new UserError('tournaments.matchNotFound');
  if (m.status !== 'pending' || !m.p1 || !m.p2) throw new UserError('tournaments.matchNotReady');
  if (score1 === score2) throw new UserError('tournaments.noDraws');
  const winner = score1 > score2 ? m.p1 : m.p2; const loser = winner === m.p1 ? m.p2 : m.p1;
  tournaments.setMatchResult(m.id, score1, score2, winner);
  matches.create({ guildId, game: tour.game, type: 'tournament', p1: m.p1, p2: m.p2, score1, score2, winner, refId: tour.id, createdBy: null });
  members.recordResult(guildId, winner, 'win'); members.recordResult(guildId, loser, 'loss');
  const rounds = Math.max(...tournaments.matches(tour.id).map((x) => x.round));
  if (m.round === rounds) {
    tournaments.update(tour.id, { status: 'finished', winner_id: winner });
    return { champion: winner, runnerUp: loser };
  }
  const next = tournaments.findMatch(tour.id, m.round + 1, Math.floor(m.position / 2));
  tournaments.setMatchSlot(next.id, m.position % 2 === 0 ? 1 : 2, winner);
  return { champion: null, winner };
}

module.exports = {
  customIdPrefix: 'tour', generateBracket, bracketText, card, refresh, start, reportResult, roundName,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const tour = tournaments.get(Number(args[0]));
    const eph = (key, vars, type = 'error') => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
    if (!tour) return eph('tournaments.notFound');
    if (action === 'bracket') return interaction.reply({ embeds: [embeds.base(g).setTitle(`📊 ${tour.name}`).setDescription(bracketText(g, tour.id))], flags: MessageFlags.Ephemeral });
    if (tour.status !== 'registration') return eph('tournaments.closed');
    if (action === 'join') {
      if (tournaments.participants(tour.id).length >= tour.max_players) return eph('tournaments.full');
      if (!tournaments.join(tour.id, interaction.user.id)) return eph('tournaments.alreadyRegistered');
      await interaction.update(card(g, tour));
      return interaction.followUp({ embeds: [embeds.success(g, t(g, 'tournaments.registered', { name: tour.name }))], flags: MessageFlags.Ephemeral });
    }
    if (action === 'leave') {
      if (!tournaments.leave(tour.id, interaction.user.id)) return eph('tournaments.notRegistered');
      await interaction.update(card(g, tour));
      return interaction.followUp({ embeds: [embeds.info(g, t(g, 'tournaments.unregistered'))], flags: MessageFlags.Ephemeral });
    }
  },
};
