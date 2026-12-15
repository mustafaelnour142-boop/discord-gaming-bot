'use strict';
/**
 * "Who is playing Fortnite now" live panel.
 *
 * - One pinned panel message (embed + 2 buttons) in the Fortnite channel, edited by itself every ~90 s and ONLY when something changed
 *   (who is playing / the detection mode). Durations use Discord's relative timestamps (<t:..:R>), so they stay fresh without edits.
 * - Auto-detect: members whose Discord presence activity is Fortnite (needs the privileged GUILD_PRESENCES intent: only available when the
 *   intent is enabled in the Developer Portal, see src/index.js resolveIntents).
 * - Manual fallback (always available): the toggle button "أنا ألعب الحين / خلصت". Manual entries expire after 4 hours.
 * - Button "🎮 أبغى ألعب": pings everyone currently playing (public reply in the channel), with per-user and per-server cooldowns.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ActivityType, GatewayIntentBits, MessageFlags, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

const MANUAL_TTL = 4 * 3600_000;
const MIN_EDIT_GAP = 15_000;
const ASK_USER_COOLDOWN = 3 * 60_000;
const ASK_GUILD_COOLDOWN = 60_000;
const MAX_LISTED = 20;
const MAX_PINGED = 15;
const COLOR = 0x7d3cff;

const lastSig = new Map(); // guildId -> signature of the last rendered state
const lastEdit = new Map(); // guildId -> ms
const timers = new Map(); // guildId -> timeout (debounced refresh)
const askUser = new Map(); // guild:user -> ms
const askGuild = new Map(); // guildId -> ms
const inflight = new Set();

// ---------- detection ----------
const isFortniteActivity = (a) => Boolean(a) && a.type === ActivityType.Playing && /fortnite/i.test(String(a.name || ''));
const fortniteActivity = (presence) => (presence?.activities || []).find(isFortniteActivity) || null;
const activitySince = (a) => a.timestamps?.start?.getTime?.() ?? (a.timestamps?.start ? new Date(a.timestamps.start).getTime() : null) ?? a.createdTimestamp ?? Date.now();
/** Is the GuildPresences intent part of this client's gateway connection? */
const presenceOn = (client) => Boolean(client?.options?.intents?.has?.(GatewayIntentBits.GuildPresences));

function manualMap(g, now = Date.now()) {
  const raw = settings.get(g).playing.manual || {};
  const live = {};
  for (const [id, ts] of Object.entries(raw)) if (now - Number(ts) < MANUAL_TTL) live[id] = Number(ts);
  return { live, changed: Object.keys(live).length !== Object.keys(raw).length };
}

/** Pure-ish: [{ id, since, source:'auto'|'manual' }] sorted by start time. */
function playersOf(guild, client, now = Date.now()) {
  const out = new Map();
  if (presenceOn(client)) {
    for (const m of guild.members.cache.values()) {
      if (m.user?.bot) continue;
      const a = fortniteActivity(m.presence);
      if (a) out.set(m.id, { id: m.id, since: activitySince(a), source: 'auto' });
    }
  }
  const { live } = manualMap(guild.id, now);
  for (const [id, ts] of Object.entries(live)) {
    if (!guild.members.cache.has(id)) continue;
    const cur = out.get(id);
    if (cur) cur.since = Math.min(cur.since, ts); else out.set(id, { id, since: ts, source: 'manual' });
  }
  return [...out.values()].sort((a, b) => a.since - b.since);
}

const signature = (players, auto) => JSON.stringify([auto ? 1 : 0, players.map((p) => [p.id, Math.floor(p.since / 60_000), p.source === 'auto' ? 1 : 0])]);

// ---------- panel ----------
function panelEmbed(g, players, auto) {
  const lines = players.slice(0, MAX_LISTED).map((p) => '🟢 <@' + p.id + '> — بدأ <t:' + Math.floor(p.since / 1000) + ':R>' + (p.source === 'manual' ? ' ✋' : ''));
  if (players.length > MAX_LISTED) lines.push('… و **' + (players.length - MAX_LISTED) + '** غيرهم');
  const e = embeds.base(g).setColor(COLOR).setTimestamp(null)
    .setTitle('🎮 مين يلعب فورتنايت الحين؟ | Who is playing Fortnite?')
    .setDescription(lines.length ? lines.join('\n') : 'ما فيه أحد يلعب الحين 😴\nلو بتلعب اضغط **«أنا ألعب الحين»** وخلي ربعك يعرفون! | Nobody is playing right now.')
    .addFields({ name: 'اللاعبين | Playing', value: '**' + players.length + '**', inline: true });
  e.setFooter({ text: auto ? 'الكشف التلقائي شغّال • ✋ = سجّل نفسه يدويًا' : 'الكشف التلقائي مطفي — اضغط «أنا ألعب الحين» عشان تظهر • ✋ = يدوي' });
  return e;
}

function panelComponents() {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('fnp:ask').setLabel('أبغى ألعب').setEmoji('🎮').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('fnp:toggle').setLabel('أنا ألعب الحين / خلصت').setEmoji('🟢').setStyle(ButtonStyle.Secondary),
  )];
}

const payloadFor = (g, players, auto) => ({ embeds: [panelEmbed(g, players, auto)], components: panelComponents(), allowedMentions: { parse: [] } });

async function getChannel(guild, id) {
  if (!id) return null;
  return guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
}

/** Edit the panel (re-post when it was deleted). Skips when nothing changed unless force. Never throws. Returns 'edited'|'posted'|'same'|'none'|'error'. */
async function refresh(guild, client, { force = false } = {}) {
  const g = guild.id;
  if (inflight.has(g)) { scheduleRefresh(guild, client, 5_000); return 'busy'; }
  inflight.add(g);
  try {
    const s = settings.get(g).playing;
    if (!s.enabled || !s.channelId) return 'none';
    const m = manualMap(g);
    if (m.changed) settings.set(g, 'playing.manual', m.live);
    const players = playersOf(guild, client);
    const auto = presenceOn(client);
    const sig = signature(players, auto);
    if (!force && lastSig.get(g) === sig) return 'same';
    const wait = MIN_EDIT_GAP - (Date.now() - (lastEdit.get(g) || 0));
    if (!force && wait > 0) { scheduleRefresh(guild, client, wait + 500); return 'later'; }
    const channel = await getChannel(guild, s.channelId);
    if (!channel?.isTextBased?.()) return 'none';
    const payload = payloadFor(g, players, auto);
    lastEdit.set(g, Date.now());
    if (s.messageId) {
      try {
        if (channel.messages.edit) await channel.messages.edit(s.messageId, payload); else await (await channel.messages.fetch(s.messageId)).edit(payload);
        lastSig.set(g, sig);
        return 'edited';
      } catch (e) {
        if (e.code !== 10008 && !/unknown message/i.test(e.message || '')) { logger.warn('[fnplaying] edit failed: ' + e.message); return 'error'; }
      }
    }
    const msg = await channel.send(payload);
    settings.set(g, 'playing.messageId', msg.id);
    await msg.pin?.().catch((e) => logger.warn('[fnplaying] pin: ' + e.message));
    lastSig.set(g, sig);
    return 'posted';
  } catch (e) { logger.warn('[fnplaying] refresh: ' + e.message); return 'error'; } finally { inflight.delete(g); }
}

/** Debounced refresh (bursts of clicks/presence changes become one edit). */
function scheduleRefresh(guild, client, delay = 4_000) {
  if (timers.has(guild.id)) return;
  const tm = setTimeout(() => { timers.delete(guild.id); refresh(guild, client).catch(() => {}); }, delay);
  tm.unref?.();
  timers.set(guild.id, tm);
}

/** Staff: choose the channel and post the panel (pinned). Throws UserError. */
async function setup(guild, channel, client) {
  const { UserError } = require('../utils/errors');
  if (!channel?.isTextBased?.()) throw new UserError('fnshop.badChannel');
  const me = guild.members.me || await guild.members.fetchMe?.();
  const p = me && channel.permissionsFor?.(me);
  if (p && !p.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new UserError('fnshop.botCantPost', { channel: '<#' + channel.id + '>' });
  const g = guild.id;
  const prev = settings.get(g).playing;
  if (prev.channelId !== channel.id) settings.set(g, 'playing.messageId', null);
  settings.set(g, 'playing.channelId', channel.id);
  settings.set(g, 'playing.enabled', true);
  settings.set(g, 'playing.bootstrapped', true);
  const result = await refresh(guild, client, { force: true });
  return { result, messageId: settings.get(g).playing.messageId };
}

/** Staff: remove the panel and stop auto-posting. */
async function remove(guild) {
  const g = guild.id; const s = settings.get(g).playing;
  try { const ch = await getChannel(guild, s.channelId); if (ch && s.messageId) await (ch.messages.delete ? ch.messages.delete(s.messageId) : (await ch.messages.fetch(s.messageId)).delete()); } catch { /* already gone */ }
  settings.set(g, 'playing.messageId', null); settings.set(g, 'playing.channelId', null); settings.set(g, 'playing.enabled', false); settings.set(g, 'playing.bootstrapped', true);
  lastSig.delete(g);
}

// ---------- buttons ----------
const eph = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

async function onAsk(interaction, client) {
  const g = interaction.guildId; const uid = interaction.user.id; const now = Date.now();
  const players = playersOf(interaction.guild, client || interaction.client).filter((p) => p.id !== uid);
  if (!players.length) return interaction.reply(eph('ما فيه أحد غيرك يلعب فورتنايت الحين 😴 اضغط «أنا ألعب الحين» وخلي الباقين يشوفونك، أو جرّب بعد شوي.'));
  const uWait = ASK_USER_COOLDOWN - (now - (askUser.get(g + ':' + uid) || 0));
  if (uWait > 0) return interaction.reply(eph('⏳ انتظر ' + Math.ceil(uWait / 1000) + ' ثانية قبل ما تنادي مرة ثانية.'));
  const gWait = ASK_GUILD_COOLDOWN - (now - (askGuild.get(g) || 0));
  if (gWait > 0) return interaction.reply(eph('⏳ فيه نداء قبل شوي، جرّب بعد ' + Math.ceil(gWait / 1000) + ' ثانية.'));
  askUser.set(g + ':' + uid, now); askGuild.set(g, now);
  const ids = players.slice(0, MAX_PINGED).map((p) => p.id);
  return interaction.reply({
    content: '🎮 <@' + uid + '> يبغى يلعب فورتنايت معكم!\n' + ids.map((id) => '<@' + id + '>').join(' '),
    allowedMentions: { users: [uid, ...ids], parse: [] },
  });
}

async function onToggle(interaction, client) {
  const g = interaction.guildId; const uid = interaction.user.id; const now = Date.now();
  const auto = fortniteActivity(interaction.member?.presence || interaction.guild.members.cache.get(uid)?.presence);
  const { live } = manualMap(g, now);
  if (auto && presenceOn(client || interaction.client) && !live[uid]) return interaction.reply(eph('البوت شايفك تلعب فورتنايت تلقائيًا ✅ ما تحتاج تضغط.'));
  let text;
  if (live[uid]) { delete live[uid]; text = 'خلصت 👋 شلتك من القائمة. GG!'; } else { live[uid] = now; text = 'تمام 🟢 سجلتك لاعب فورتنايت الحين. اضغط الزر مرة ثانية لما تخلص.'; }
  settings.set(g, 'playing.manual', live);
  await interaction.reply(eph(text));
  scheduleRefresh(interaction.guild, client || interaction.client);
}

async function handleComponent(interaction, { action }, client) {
  if (action === 'ask') return onAsk(interaction, client);
  if (action === 'toggle') return onToggle(interaction, client);
}

// ---------- scheduler / events ----------
/** Every ~90 s: first-time panel in the Fortnite channel (fnpack channel) when none is configured, then refresh-if-changed. */
async function tick(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const s = settings.get(guild.id).playing;
      if (!s.enabled) continue;
      if (!s.channelId && !s.bootstrapped) {
        const ch = await getChannel(guild, settings.get(guild.id).fnpack.channelId);
        if (ch) { await setup(guild, ch, client); logger.info('[fnplaying] panel posted in #' + ch.name); }
        continue;
      }
      await refresh(guild, client);
    } catch (e) { logger.warn('[fnplaying] tick: ' + e.message); }
  }
}

/** presenceUpdate (only delivered with the intent): refresh only when the Fortnite state of a member changed. */
function onPresenceUpdate(client, oldP, newP) {
  const guild = newP?.guild || oldP?.guild;
  if (!guild || newP?.user?.bot) return;
  const was = fortniteActivity(oldP); const now = fortniteActivity(newP);
  if (Boolean(was) === Boolean(now)) return;
  if (!settings.get(guild.id).playing.channelId) return;
  scheduleRefresh(guild, client, 20_000);
}

module.exports = {
  customIdPrefix: 'fnp', handleComponent, tick, refresh, setup, remove, scheduleRefresh, onPresenceUpdate, onAsk, onToggle,
  playersOf, panelEmbed, panelComponents, signature, presenceOn, fortniteActivity, isFortniteActivity, manualMap,
  _reset() { lastSig.clear(); lastEdit.clear(); askUser.clear(); askGuild.clear(); inflight.clear(); for (const t of timers.values()) clearTimeout(t); timers.clear(); },
};
