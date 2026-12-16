'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, AttachmentBuilder } = require('discord.js');
const { tournaments, matches, members } = require('../db/repositories');
const settings = require('../db/repositories/settings');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid, shuffle } = require('../utils/helpers');
const games = require('../config/games');
const { UserError } = require('../utils/errors');

/**
 * Standard single-elimination seed order for a bracket of `size` (power of two):
 * returns seed numbers (1-based) per slot so seed 1 and 2 can only meet in the final, e.g. size 8 → [1,8,4,5,2,7,3,6].
 */
function seedOrder(size) {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

/**
 * Single-elimination bracket generation (feature 17). Pure function, tested.
 * `players` is in seed order (index 0 = seed 1). Pads to the next power of two; byes go to the top
 * seeds, are spread across the bracket, and auto-advance to round 2.
 */
function generateBracket(players) {
  const n = players.length;
  if (n < 2) throw new Error('NEED_2');
  let size = 1; while (size < n) size *= 2;
  const rounds = Math.log2(size);
  const order = seedOrder(size);
  const slot = (seed) => (seed <= n ? players[seed - 1] : null);
  const out = [];
  for (let i = 0; i < size / 2; i++) {
    const a = slot(order[i * 2]); const b = slot(order[i * 2 + 1]);
    const bye = !a || !b;
    out.push({ round: 1, position: i, p1: a || b, p2: a && b ? b : null, winner: bye ? (a || b) : null, status: bye ? 'bye' : 'pending' });
  }
  for (let r = 2; r <= rounds; r++) for (let i = 0; i < size / 2 ** r; i++) out.push({ round: r, position: i, p1: null, p2: null, status: 'pending' });
  // propagate byes to round 2
  for (const m of out.filter((x) => x.round === 1 && x.status === 'bye')) {
    const next = out.find((x) => x.round === 2 && x.position === Math.floor(m.position / 2));
    if (next) next[m.position % 2 === 0 ? 'p1' : 'p2'] = m.winner;
  }
  return { rounds, matches: out };
}

/**
 * Order participants for the bracket. mode: 'random' (shuffle) | 'seeded' (manual seeds first, then join order)
 * | 'level' (highest server level first). Pure apart from shuffle.
 * @param {{user_id:string, seed:number|null, joined_at:number, level?:number}[]} parts
 */
function orderParticipants(parts, mode = 'random') {
  if (mode === 'seeded') {
    return [...parts].sort((a, b) => (a.seed ?? Infinity) - (b.seed ?? Infinity) || (a.joined_at ?? 0) - (b.joined_at ?? 0)).map((p) => p.user_id);
  }
  if (mode === 'level') return [...parts].sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || (a.joined_at ?? 0) - (b.joined_at ?? 0)).map((p) => p.user_id);
  return shuffle(parts.map((p) => p.user_id));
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

function start(tour, mode = 'random') {
  const parts = tournaments.participants(tour.id);
  if (parts.length < 2) throw new UserError('tournaments.notEnough');
  const withLevel = mode === 'level' ? parts.map((p) => ({ ...p, level: members.get(tour.guild_id, p.user_id).level })) : parts;
  const { matches: list } = generateBracket(orderParticipants(withLevel, mode));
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

/** Render the bracket PNG; resolves member display names from the guild. Throws on render failure. */
async function bracketImage(guild, tour) {
  const list = tournaments.matches(tour.id);
  if (!list.length) return null;
  const ids = [...new Set(list.flatMap((m) => [m.p1, m.p2]).filter(Boolean))];
  const names = {};
  if (guild) {
    const fetched = await guild.members.fetch({ user: ids }).catch(() => null);
    for (const id of ids) { const m = fetched?.get?.(id) || guild.members.cache.get(id); names[id] = m?.displayName || m?.user?.username || id.slice(-4); }
  }
  const game = games.get(tour.game);
  return require('./cards').bracketImage({
    title: `${tour.name}${game ? ` — ${game.name.en}` : ''}`, matches: list, name: (id) => names[id] || `#${String(id).slice(-4)}`,
    roundLabel: (r, rounds) => roundName(guild?.id ?? tour.guild_id, r, rounds), champion: tour.winner_id || null, accent: game?.color,
  });
}

/** Message payload with the bracket image (embed + attachment), falling back to the text bracket. */
async function bracketPayload(guild, tour, title) {
  const g = guild?.id ?? tour.guild_id;
  const e = embeds.base(g).setTitle(title || `📊 ${tour.name}`).setDescription(bracketText(g, tour.id));
  try {
    const png = await bracketImage(guild, tour);
    if (png) { e.setImage('attachment://bracket.png'); return { embeds: [e], files: [new AttachmentBuilder(png, { name: 'bracket.png' })] }; }
  } catch (err) { require('../utils/logger').warn('[tournaments] bracket image failed, using text', err.message); }
  return { embeds: [e] };
}

/** Locally rendered poster for a new tournament (aimedia.tournamentImages, default on). Resolves null on failure or after maxMs. */
async function posterFile(guild, tour, maxMs = 2000) {
  if (settings.get(guild.id).aimedia?.tournamentImages === false) return null;
  const lang = settings.get(guild.id).language; const game = games.get(tour.game);
  const work = require('./cards').tournamentPoster({
    name: tour.name, game: game ? game.name[lang] || game.name.en : tour.game, prize: tour.prize || '—', players: (tournaments.participants(tour.id).length) + '/' + tour.max_players,
    starts: tour.starts_at ? new Date(tour.starts_at).toLocaleString('ar', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'قريبًا',
    serverName: guild.name, accent: game?.color, iconURL: guild.iconURL?.({ extension: 'png', size: 256 }) || null,
  }).then((png) => new AttachmentBuilder(png, { name: 'poster.png' })).catch(() => null);
  return Promise.race([work, new Promise((r) => setTimeout(() => r(null), maxMs).unref?.())]);
}

/** Locally rendered champion card for a finished tournament (aimedia.tournamentImages). Resolves null on failure. */
async function championFile(guild, tour, championId, runnerUpId) {
  if (settings.get(guild.id).aimedia?.tournamentImages === false) return null;
  try {
    const [champ, runner] = await Promise.all([guild.members.fetch(championId).catch(() => null), runnerUpId ? guild.members.fetch(runnerUpId).catch(() => null) : null]);
    const lang = settings.get(guild.id).language; const game = games.get(tour.game);
    const png = await require('./cards').championCard({
      name: champ?.displayName || champ?.user?.username || 'Champion', avatarURL: champ?.user?.displayAvatarURL?.({ extension: 'png', size: 256, forceStatic: true }) || null,
      tournament: tour.name, prize: tour.prize || null, runnerUp: runner ? runner.displayName || runner.user?.username : null, game: game ? game.name[lang] || game.name.en : null, serverName: guild.name, accent: 0xf5c542,
    });
    return new AttachmentBuilder(png, { name: 'champion.png' });
  } catch (e) { require('../utils/logger').warn('[tournaments] champion card failed', e.message); return null; }
}

module.exports = {
  customIdPrefix: 'tour', posterFile, championFile, generateBracket, seedOrder, orderParticipants, bracketText, bracketImage, bracketPayload, card, refresh, start, reportResult, roundName,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const tour = tournaments.get(Number(args[0]));
    const eph = (key, vars, type = 'error') => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
    if (!tour) return eph('tournaments.notFound');
    if (action === 'bracket') { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); return interaction.editReply(await bracketPayload(interaction.guild, tour)); }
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
