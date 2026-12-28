'use strict';
/**
 * «غرفة-الفريق» — a private staff-only room where the AI team talks to itself
 * in the open (for staff eyes only): who asked whom, who handed a task to a
 * teammate because it could not do it / it is not its job, and how it ended.
 * Auto-created in every guild (adopted by name if staff made one by hand,
 * never duplicated), dashboard-controlled under aiAdmin.teamRoom.
 * Anti-spam by design: events are coalesced into one message, identical lines
 * are deduped, and a per-hour message cap drops the rest with a summary line.
 * No mentions ever; reasons are sanitized (no keys, no raw provider errors).
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const logger = require('../../utils/logger');

const CHANNEL_NAME = 'غرفة-الفريق';
const CHANNEL_NAMES = ['غرفه-الفريق', 'غرفه-فريق-الذكاء', 'فريق-الذكاء', 'ai-team', 'ai-team-room'];
const FLUSH_MS = 8_000;
const DEDUPE_MS = 10 * 60_000;
const MAX_LINES = 12;

/**
 * Identity per teammate, so staff always know WHO is speaking even though one
 * bot account posts everything: each message goes through a channel webhook
 * with that member's own username + avatar, and a matching embed colour.
 * Avatars are stable generated robots (one seed per member, no uploads).
 */
const IDENTITY = {
  gemini: { emoji: '💎', color: 0x4285f4, seed: 'nexora-gemini' },
  gemini2: { emoji: '🛡️', color: 0x8b5cf6, seed: 'nexora-admin' },
  groq: { emoji: '⚡', color: 0xf55036, seed: 'nexora-groq' },
  cerebras: { emoji: '🚀', color: 0x00b3a4, seed: 'nexora-cerebras' },
  sambanova: { emoji: '📊', color: 0xff8a00, seed: 'nexora-sambanova' },
  openrouter: { emoji: '✍️', color: 0x2ecc71, seed: 'nexora-openrouter' },
  mistral: { emoji: '🌍', color: 0xff7000, seed: 'nexora-mistral' },
  huggingface: { emoji: '🤗', color: 0xffd21e, seed: 'nexora-huggingface' },
  system: { emoji: '🧠', color: 0x5865f2, seed: 'nexora-team' },
};
const identityOf = (id) => IDENTITY[id] || IDENTITY.system;
const avatarOf = (id) => 'https://api.dicebear.com/9.x/bottts-neutral/png?seed=' + identityOf(id).seed;
/** Display name in the room: emoji + name + job, e.g. «⚡ Groq السريع — تصنيف الشتائم». */
function displayName(id) {
  const { MEMBERS, TASKS } = require('./team');
  const m = MEMBERS[id];
  if (!m) return identityOf(id).emoji + ' فريق الذكاء';
  const job = TASKS[m.primary]?.label || m.role;
  return `${identityOf(id).emoji} ${m.name} — ${job}`.slice(0, 80);
}

const norm = (s) => String(s || '').toLowerCase()
  .replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const canonical = (name) => norm(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const isTeamRoomName = (name) => CHANNEL_NAMES.includes(canonical(name));
const isText = (c) => Boolean(c) && (c.type === ChannelType.GuildText || c.type === undefined);

function cfgOf(settingsObj) {
  const t = settingsObj?.aiAdmin?.teamRoom || {};
  return {
    enabled: t.enabled !== false,
    channelId: t.channelId || null,
    verbosity: t.verbosity === 'all' ? 'all' : 'handoffs',
    maxPerHour: Math.min(120, Math.max(1, Number(t.maxPerHour) || 20)),
    staffCanChat: t.staffCanChat === true,
  };
}

/** Pure: overwrites — @everyone blind, staff roles watch (chat only if allowed), bot talks. */
function channelOverwrites(guild, botId, settingsObj) {
  const cfg = cfgOf(settingsObj);
  const staffPerms = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageMessages];
  const configured = new Set([...(settingsObj?.roles?.admin || []), ...(settingsObj?.roles?.mod || [])].map(String));
  const overwrites = [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }];
  if (botId) overwrites.push({ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageMessages] });
  for (const role of guild.roles.cache.values()) {
    if (role.id === guild.roles.everyone.id || role.managed) continue;
    const hasStaffPerm = role.permissions?.any ? role.permissions.any(staffPerms)
      : role.permissions?.has ? staffPerms.some((f) => role.permissions.has(f)) : false;
    if (configured.has(String(role.id)) || hasStaffPerm) {
      overwrites.push({ id: role.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory,
          ...(cfg.staffCanChat ? [PermissionFlagsBits.SendMessages] : [])],
        ...(cfg.staffCanChat ? {} : { deny: [PermissionFlagsBits.SendMessages] }) });
    }
  }
  return overwrites;
}

function introText() {
  const { MEMBERS, IDS } = require('./team');
  return [
    '🧠 **غرفة فريق الذكاء** — قناة خاصة بالإدارة فقط، تشوفون فيها فريق الـAI وهو يشتغل مع بعض.',
    'كل واحد فينا له شغله، ولو واحد ما قدر يعمل شيء أو الشغل مش شغله، بيطلب من زميله اللي يقدر هنا:',
    ...IDS.map((id) => `• **${MEMBERS[id].name}**: ${MEMBERS[id].desc}`),
    'كل واحد فينا بيظهر باسمه ودوره وأيقونته ولونه، فتعرفون مين سأل مين ومين رد. الرسائل مجمّعة ومحدودة العدد عشان ما تزعجكم، وتقدرون تتحكمون فيها من الداشبورد (مساعد الإدارة ← غرفة فريق الذكاء).',
  ].join('\n');
}

const registry = new Map(); // guildId -> guild (set by ensureChannel; report() has only the id)
const queues = new Map(); // guildId -> { lines: [], seen: Map(line->at), sentAt: [], timer, dropped }

function findChannel(guild, settingsObj) {
  const cache = guild.channels?.cache;
  if (!cache) return null;
  const named = [...cache.values()].filter((c) => isText(c) && c.type === ChannelType.GuildText && isTeamRoomName(c.name));
  const savedId = cfgOf(settingsObj).channelId;
  const saved = savedId ? cache.get(savedId) : null;
  return named.find((c) => String(c.id) === String(savedId)) || named[0]
    || (saved?.type === ChannelType.GuildText ? saved : null);
}

/**
 * Ensure the private team room exists (startup / guildCreate). Adopts an
 * existing channel by name instead of duplicating; saves aiAdmin.teamRoom.channelId.
 */
async function ensureChannel(guild, botId) {
  const settings = require('../../db/repositories/settings');
  const s = settings.get(guild.id);
  registry.set(guild.id, guild);
  if (!cfgOf(s).enabled) return null;
  let existing = findChannel(guild, s);
  if (!existing && guild.channels?.fetch) {
    await Promise.resolve().then(() => guild.channels.fetch())
      .catch((e) => logger.warn('[ai-team-room] channel fetch failed guild=' + guild.id + ': ' + e.message));
    existing = findChannel(guild, s);
  }
  if (existing) {
    if (String(cfgOf(s).channelId || '') !== String(existing.id)) {
      settings.set(guild.id, 'aiAdmin.teamRoom.channelId', existing.id);
      logger.info('[ai-team-room] adopted existing «' + CHANNEL_NAME + '» guild=' + guild.id + ' channel=' + existing.id);
    }
    return { channel: existing, created: false };
  }
  if (!guild.channels?.create) return null;
  const staffCategory = [...guild.channels.cache.values()].find((c) => c.type === ChannelType.GuildCategory
    && /إدارة|ادارة|staff/i.test(c.name || ''));
  const channel = await guild.channels.create({
    name: CHANNEL_NAME,
    type: ChannelType.GuildText,
    ...(staffCategory ? { parent: staffCategory.id } : {}),
    topic: '🧠 غرفة فريق الذكاء: الذكاءات تتكلم وتسلّم الشغل لبعض (للإدارة فقط)',
    permissionOverwrites: channelOverwrites(guild, botId || guild.members?.me?.id, s),
    reason: 'NEXORA: private AI team room',
  });
  settings.set(guild.id, 'aiAdmin.teamRoom.channelId', channel.id);
  logger.info('[ai-team-room] created «' + CHANNEL_NAME + '» guild=' + guild.id + ' channel=' + channel.id);
  try {
    const intro = await channel.send({ content: introText(), allowedMentions: { parse: [] } });
    await intro?.pin?.().catch(() => {});
  } catch (e) { logger.warn('[ai-team-room] intro failed: ' + e.message); }
  return { channel, created: true };
}

/** Human, sanitized reason — never raw provider errors or anything key-like. */
function friendlyReason(reason) {
  const r = String(reason || '');
  if (/429|quota|rate|limit|cap/i.test(r)) return 'وصلت لحدّي دلوقتي';
  if (/unavailable|disabled|no key/i.test(r)) return 'مش متاح دلوقتي';
  if (r === 'empty') return 'ما طلعش مني رد';
  if (/timeout|timed out|ETIMEDOUT/i.test(r)) return 'الرد اتأخر عليّ';
  return 'ما قدرتش أكملها';
}

/** Pure: one conversational message { speaker, text }, or null when verbosity hides it. */
function messageFor(event, verbosity = 'handoffs') {
  const { MEMBERS, TASKS } = require('./team');
  const name = (id) => MEMBERS[id]?.name || id;
  const task = TASKS[event.task]?.label || event.task || 'مهمة';
  switch (event.kind) {
    case 'ask': // a member could not do it / not its job → asks the teammate who can
      return { speaker: event.from, text: `${friendlyReason(event.reason)} في «${task}» — يا **${name(event.to)}**، دي شغلتك، تقدر تكمل؟` };
    case 'solved': // finished after a handoff
      return { speaker: event.by, text: `خلصت «${task}»${event.from ? ` بعد ما سلّمها لي **${name(event.from)}**` : ''}. ✅` };
    case 'failed':
      return { speaker: 'system', text: `الفريق كله ما قدر يكمل «${task}» دلوقتي (${(event.chain || []).map(name).join(' ← ') || 'بدون محاولات'}). ⚠️` };
    case 'done':
      return verbosity === 'all' ? { speaker: event.by, text: `أنجزت «${task}». ✔️` } : null;
    case 'note':
      return verbosity === 'all' && event.text
        ? { speaker: event.by, text: String(event.text).slice(0, 200) } : null;
    default:
      return null;
  }
}
/** Back-compat string form: «Speaker: text». */
function lineFor(event, verbosity = 'handoffs') {
  const m = messageFor(event, verbosity);
  return m ? `${displayName(m.speaker)}: ${m.text}` : null;
}

function queueFor(guildId) {
  let q = queues.get(guildId);
  if (!q) { q = { lines: [], seen: new Map(), sentAt: [], timer: null, dropped: 0 }; queues.set(guildId, q); }
  return q;
}

const webhooks = new Map(); // channelId -> webhook (created once, reused)
async function webhookFor(channel, guild) {
  if (webhooks.has(channel.id)) return webhooks.get(channel.id);
  let hook = null;
  try {
    const existing = channel.fetchWebhooks ? await channel.fetchWebhooks() : null;
    hook = existing?.find?.((w) => w.name === 'NEXORA AI Team') || null;
    if (!hook && channel.createWebhook) {
      hook = await channel.createWebhook({ name: 'NEXORA AI Team', reason: 'NEXORA: AI team identities in the team room' });
    }
  } catch (e) {
    logger.warn('[ai-team-room] webhook unavailable guild=' + guild.id + ': ' + e.message + ' (falling back to embeds)');
  }
  webhooks.set(channel.id, hook);
  return hook;
}

async function flush(guildId) {
  const q = queues.get(guildId);
  if (!q) return;
  q.timer = null;
  const guild = registry.get(guildId);
  if (!guild || !q.lines.length) { q.lines = []; return; }
  const settings = require('../../db/repositories/settings');
  const s = settings.get(guildId);
  const cfg = cfgOf(s);
  if (!cfg.enabled) { q.lines = []; q.dropped = 0; return; }
  const now = Date.now();
  q.sentAt = q.sentAt.filter((t) => now - t < 3_600_000);
  if (q.sentAt.length >= cfg.maxPerHour) { q.dropped += q.lines.length; q.lines = []; return; }
  const channel = findChannel(guild, s);
  if (!channel?.send) { q.lines = []; return; } // room deleted: stay silent, next ensure recreates/adopts
  const msgs = q.lines.splice(0, MAX_LINES);
  const extra = q.lines.length + q.dropped;
  q.lines = []; q.dropped = 0;
  if (extra > 0) msgs.push({ speaker: 'system', text: `…و${extra} حدث آخر من الفريق (مجمّعة عشان ما نزعجكم).` });
  const hook = await webhookFor(channel, guild);
  for (const m of msgs) {
    const embed = { description: m.text.slice(0, 1900), color: identityOf(m.speaker).color };
    try {
      if (hook?.send) {
        // Each teammate speaks under its OWN name/avatar/role — not as «NEXORA».
        await hook.send({ username: displayName(m.speaker), avatarURL: avatarOf(m.speaker),
          embeds: [embed], allowedMentions: { parse: [] } });
      } else {
        await channel.send({ embeds: [{ ...embed, author: { name: displayName(m.speaker), icon_url: avatarOf(m.speaker) } }],
          allowedMentions: { parse: [] } });
      }
      q.sentAt.push(Date.now());
      if (q.sentAt.length >= cfg.maxPerHour) break;
    } catch (e) {
      logger.warn('[ai-team-room] send failed guild=' + guildId + ': ' + e.message);
      break;
    }
  }
}

/** Report a team event; coalesced, deduped and capped. Never throws. */
function report(guildId, event) {
  try {
    if (!guildId || !event?.kind || !registry.has(guildId)) return;
    const settings = require('../../db/repositories/settings');
    const cfg = cfgOf(settings.get(guildId));
    if (!cfg.enabled) return;
    const msg = messageFor(event, cfg.verbosity);
    if (!msg) return;
    const q = queueFor(guildId);
    const now = Date.now();
    const key = msg.speaker + '|' + msg.text;
    if (now - (q.seen.get(key) || 0) < DEDUPE_MS) return;
    q.seen.set(key, now);
    if (q.seen.size > 500) for (const [k, v] of q.seen) if (now - v > DEDUPE_MS) q.seen.delete(k);
    q.lines.push(msg);
    if (!q.timer) { q.timer = setTimeout(() => flush(guildId).catch(() => {}), FLUSH_MS); q.timer.unref?.(); }
  } catch (e) {
    logger.warn('[ai-team-room] report failed: ' + e.message);
  }
}

function _reset() { queues.clear(); registry.clear(); webhooks.clear(); }
module.exports = { CHANNEL_NAME, IDENTITY, displayName, avatarOf, ensureChannel, report, flush, messageFor, lineFor, friendlyReason, channelOverwrites, cfgOf, isTeamRoomName, _reset, _registry: registry };
