'use strict';
/** Ori-parity: verification, autoresponders, invite tracker, counters, sticky, achievements. */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { ori: repo, members, stats } = require('../db/repositories');
const embeds = require('../utils/embeds');
const { t } = require('../utils/i18n');
const logger = require('../utils/logger');
const perms = require('../utils/permissions');

// Arabic-aware normalization: diacritics/tatweel dropped, hamza/ya/ta-marbuta
// unified, so «أهلاً» matches «اهلا» and «مدرسة» matches «مدرسه».
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD')
  .replace(/[ً-ٰٟـ]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/\s+/g, ' ').trim();
function matchRule(rules, content, channelId = null) {
  const c = norm(content); if (!c) return null;
  return (rules || []).find((r) => r && r.keyword && r.response
    && (!r.channels?.length || !channelId || r.channels.includes(channelId))
    && (r.exact ? c === norm(r.keyword) : c.includes(norm(r.keyword)))) || null;
}
/** A rule may carry several responses (response + responses[]) — pick one at random. */
function pickResponse(rule, rand = Math.random) {
  const all = [rule.response, ...(rule.responses || [])].filter(Boolean);
  return all[Math.floor(rand() * all.length)] || rule.response;
}
async function onAutorespond(message) {
  const s = settings.get(message.guild.id);
  if (s.autoresponders?.enabled === false) return false;
  const rule = matchRule(s.autoresponders?.rules, message.content, message.channel?.id || null);
  if (!rule) return false;
  const text = String(pickResponse(rule)).replaceAll('{user}', `<@${message.author.id}>`).replaceAll('{server}', message.guild.name).slice(0, 2000);
  await message.reply({ content: text, allowedMentions: { users: [message.author.id] } })
    .catch((e) => logger.warn('[autoresponder]', e.message));
  return true;
}

// ---- sticky (repost at bottom, debounced) ----
const stickyTimers = new Map();
async function repostSticky(channel) {
  const s = settings.get(channel.guild.id);
  if (s.sticky?.enabled === false || s.sticky?.channelId !== channel.id || !s.sticky?.text) return null;
  if (s.sticky.messageId) {
    const old = await channel.messages.fetch(s.sticky.messageId).catch(() => null);
    if (old) await old.delete().catch((e) => logger.warn('[sticky] delete', e.message));
  }
  const msg = await channel.send({ content: `📌 ${String(s.sticky.text).slice(0, 1900)}`, allowedMentions: { parse: [] } })
    .catch((e) => { logger.warn('[sticky] send', e.message); return null; });
  if (msg) settings.set(channel.guild.id, 'sticky.messageId', msg.id);
  return msg;
}
function onSticky(message) {
  const s = settings.get(message.guild.id);
  if (s.sticky?.enabled === false || s.sticky?.channelId !== message.channel.id || !s.sticky?.text) return;
  if (message.id === s.sticky.messageId) return;
  clearTimeout(stickyTimers.get(message.channel.id));
  stickyTimers.set(message.channel.id, setTimeout(() => repostSticky(message.channel).catch((e) => logger.warn('[sticky]', e.message)), 3000));
}

// ---- verification ----
function verifyPanel(guildId) {
  const s = settings.get(guildId);
  return {
    embeds: [embeds.base(guildId).setTitle(t(guildId, 'ori.verifyTitle'))
      .setDescription(s.verification?.message || t(guildId, 'ori.verifyDesc'))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ori:verify').setLabel(t(guildId, 'ori.verifyButton')).setStyle(ButtonStyle.Success).setEmoji('✅'))],
  };
}
async function grantVerified(member) {
  const s = settings.get(member.guild.id);
  const roleId = s.verification?.roleId;
  if (!roleId) return { ok: false, reason: 'noRole' };
  const role = member.guild.roles.cache.get(roleId);
  if (!role) return { ok: false, reason: 'noRole' };
  const me = member.guild.members.me;
  if (me && role.position >= me.roles.highest.position) return { ok: false, reason: 'hierarchy' };
  if (member.roles.cache.has(roleId)) return { ok: true, already: true };
  await member.roles.add(roleId, 'NEXORA verification');
  return { ok: true };
}
async function handleVerify(interaction) {
  const g = interaction.guildId; const s = settings.get(g);
  const reply = (key, vars) => interaction.reply({ embeds: [embeds.info(g, t(g, key, vars))], ephemeral: true });
  if (s.verification?.enabled === false) return reply('ori.verifyOff');
  if (!s.verification?.roleId) { logger.warn(`[verify] ${g}: no role configured`); return reply('ori.verifyNoRole'); }
  if (interaction.member.roles.cache.has(s.verification.roleId)) return reply('ori.verifyAlready');
  if (!s.verification.approval) {
    try { const r = await grantVerified(interaction.member); return reply(r.ok ? 'ori.verifyDone' : 'ori.verifyFailed'); }
    catch (e) { logger.warn('[verify] grant', e.message); return reply('ori.verifyFailed'); }
  }
  const req = repo.verifyCreate(g, interaction.user.id);
  const staffId = s.verification.staffChannelId || s.channels?.modLogs || s.channels?.logs;
  const ch = staffId && interaction.guild.channels.cache.get(staffId);
  if (!ch?.isTextBased()) { logger.warn(`[verify] ${g}: no staff channel for approval`); return reply('ori.verifyNoStaff'); }
  await ch.send({
    embeds: [embeds.base(g).setTitle(t(g, 'ori.verifyRequest')).setDescription(`<@${interaction.user.id}> (${interaction.user.tag})`)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ori:approve:${req.id}`).setLabel(t(g, 'ori.approve')).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`ori:reject:${req.id}`).setLabel(t(g, 'ori.reject')).setStyle(ButtonStyle.Danger))],
    allowedMentions: { parse: [] },
  }).catch((e) => logger.warn('[verify] staff send', e.message));
  return reply('ori.verifyPending');
}
async function handleDecision(interaction, action, id) {
  const g = interaction.guildId;
  if (!perms.hasLevel(interaction.member, 'mod')) {
    return interaction.reply({ embeds: [embeds.error(g, t(g, 'errors.noPermission', { level: t(g, 'permissions.levels.mod') }))], ephemeral: true });
  }
  const req = repo.verifyGet(Number(id));
  if (!req || req.guild_id !== g || req.status !== 'pending') {
    return interaction.reply({ embeds: [embeds.info(g, t(g, 'ori.verifyHandled'))], ephemeral: true });
  }
  if (action === 'approve') {
    const member = await interaction.guild.members.fetch(req.user_id).catch(() => null);
    if (!member) return interaction.reply({ embeds: [embeds.error(g, t(g, 'ori.verifyLeft'))], ephemeral: true });
    try { const r = await grantVerified(member); if (!r.ok) throw new Error(r.reason); }
    catch (e) { logger.warn('[verify] approve grant', e.message); return interaction.reply({ embeds: [embeds.error(g, t(g, 'ori.verifyFailed'))], ephemeral: true }); }
  }
  repo.verifyDecide(req.id, action === 'approve' ? 'approved' : 'rejected', interaction.user.id);
  return interaction.update({
    embeds: [embeds.base(g).setTitle(t(g, action === 'approve' ? 'ori.verifyApproved' : 'ori.verifyRejected'))
      .setDescription(`<@${req.user_id}> • <@${interaction.user.id}>`)],
    components: [],
  }).catch(() => interaction.reply({ content: '✅', ephemeral: true }));
}

// ---- invite tracker ----
const inviteCache = new Map(); // guildId -> Map(code -> {uses, inviterId})
async function snapshotInvites(guild) {
  try {
    const invs = await guild.invites.fetch();
    const map = new Map([...invs.values()].map((i) => [i.code, { uses: i.uses || 0, inviterId: i.inviter?.id || null, inviterBot: Boolean(i.inviter?.bot), inviterName: i.inviter?.username || null }]));
    inviteCache.set(guild.id, map);
    return map;
  } catch (e) { logger.warn('[invites] snapshot', guild.id, e.message); return null; }
}
/** Pure: which invite gained a use between two snapshots. */
function diffInvites(before, after) {
  if (!before || !after) return null;
  for (const [code, cur] of after) {
    const prev = before.get(code);
    if (cur.uses > (prev?.uses || 0)) return { code, inviterId: cur.inviterId, inviterBot: Boolean(cur.inviterBot), inviterName: cur.inviterName || null };
  }
  for (const [code, prev] of before) if (!after.has(code) && prev.uses >= 0) {
    // A one-use invite disappears after use; only trust it when it had uses left unknown — mark code, inviter known.
    return { code, inviterId: prev.inviterId, inviterBot: Boolean(prev.inviterBot), inviterName: prev.inviterName || null, vanished: true };
  }
  return null;
}
async function onJoinInvite(member) {
  const s = settings.get(member.guild.id);
  const before = inviteCache.get(member.guild.id) || null;
  const after = await snapshotInvites(member.guild);
  if (s.inviteTracker?.enabled === false) return { tracked: false, code: null, inviterId: null };
  const hit = diffInvites(before, after);
  repo.inviteJoin(member.guild.id, member.id, hit?.inviterId || null, hit?.code || null);
  const chId = s.inviteTracker?.announceChannelId;
  const ch = chId && member.guild.channels.cache.get(chId);
  if (ch?.isTextBased() && hit?.inviterId) {
    const st = repo.inviteStats(member.guild.id, hit.inviterId);
    await ch.send({ content: t(member.guild.id, 'ori.inviteJoin', { user: `<@${member.id}>`, inviter: `<@${hit.inviterId}>`, n: st?.total || 1 }),
      allowedMentions: { users: [member.id, hit.inviterId] } }).catch((e) => logger.warn('[invites] announce', e.message));
  }
  // tracked=false (no pre-join snapshot, e.g. right after a restart) means
  // the source is genuinely unknown — callers must not claim "external".
  return { tracked: Boolean(before && after), code: hit?.code || null, inviterId: hit?.inviterId || null,
    inviterBot: Boolean(hit?.inviterBot), inviterName: hit?.inviterName || null };
}
function onLeaveInvite(member) {
  if (settings.get(member.guild.id).inviteTracker?.enabled === false) return;
  repo.inviteLeave(member.guild.id, member.id);
}

// ---- counters ----
function counterNames(guild) {
  const all = guild.memberCount ?? guild.members.cache.size;
  const bots = guild.members.cache.filter((m) => m.user.bot).size;
  const online = guild.members.cache.filter((m) => m.presence && m.presence.status !== 'offline').size;
  return { members: `👥 Members: ${all}`, bots: `🤖 Bots: ${bots}`, online: `🟢 Online: ${online}` };
}
async function tickCounters(client) {
  for (const guild of client.guilds.cache.values()) {
    const s = settings.get(guild.id);
    if (s.counters?.enabled === false) continue;
    const names = counterNames(guild);
    for (const [key, chId] of [['members', s.counters?.membersChannelId], ['bots', s.counters?.botsChannelId], ['online', s.counters?.onlineChannelId]]) {
      const ch = chId && guild.channels.cache.get(chId);
      if (!ch || ch.name === names[key]) continue;
      // Only ever rename a channel that already looks like a counter.
      // A real room (public, GTA 6 Voice, …) picked by mistake as a
      // counter channel in the dashboard must keep its name.
      if (!/(members|online|bots)\s*:/i.test(ch.name)) { logger.warn('[counters] refusing to rename non-counter room', guild.id, ch.name); continue; }
      await ch.setName(names[key], 'NEXORA counters').catch((e) => logger.warn('[counters]', guild.id, e.message));
    }
  }
}
async function setupCounters(guild) {
  const s = settings.get(guild.id);
  const names = counterNames(guild);
  const out = {};
  for (const key of ['members', 'bots', 'online']) {
    const existing = s.counters?.[`${key}ChannelId`] && guild.channels.cache.get(s.counters[`${key}ChannelId`]);
    const ch = existing || await guild.channels.create({
      name: names[key], type: ChannelType.GuildVoice,
      permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] }],
      reason: 'NEXORA counters',
    });
    out[key] = ch.id;
    settings.set(guild.id, `counters.${key}ChannelId`, ch.id);
  }
  settings.set(guild.id, 'counters.enabled', true);
  return out;
}

// ---- achievements (persisted unlocks, not just card-derived) ----
const ACHIEVEMENTS = [
  { id: 'level10', icon: '⭐', ar: 'مستوى 10', en: 'Level 10', test: (r) => r.level >= 10 },
  { id: 'level25', icon: '💎', ar: 'مستوى 25', en: 'Level 25', test: (r) => r.level >= 25 },
  { id: 'level50', icon: '👑', ar: 'أسطورة المستوى 50', en: 'Level 50 legend', test: (r) => r.level >= 50 },
  { id: 'wins10', icon: '🏆', ar: '10 انتصارات', en: '10 wins', test: (r) => r.wins >= 10 },
  { id: 'wins50', icon: '🏆', ar: '50 فوزًا', en: '50 wins', test: (r) => r.wins >= 50 },
  { id: 'msgs1000', icon: '💬', ar: '1000 رسالة', en: '1000 messages', test: (r) => r.messages >= 1000 },
  { id: 'msgs5000', icon: '💬', ar: '5000 رسالة', en: '5000 messages', test: (r) => r.messages >= 5000 },
  { id: 'voice600', icon: '🔊', ar: '10 ساعات صوت', en: '10 voice hours', test: (r) => r.voice_minutes >= 600 },
  { id: 'voice6000', icon: '🔊', icon2: '🎙️', ar: '100 ساعة صوت', en: '100 voice hours', test: (r) => r.voice_minutes >= 6000 },
  { id: 'streak7', icon: '🔥', ar: 'سلسلة 7 أيام', en: '7-day streak', test: (r) => r.daily_streak >= 7 },
  { id: 'streak30', icon: '🔥', ar: 'سلسلة 30 يومًا', en: '30-day streak', test: (r) => r.daily_streak >= 30 },
  { id: 'coins10000', icon: '🪙', ar: '10000 نقطة', en: '10000 coins', test: (r) => r.coins >= 10000 },
  { id: 'invites5', icon: '📨', ar: 'دعا 5 أعضاء', en: 'Invited 5 members', test: (r) => (r.invites || 0) >= 5 },
];
function earnedIds(row) { return ACHIEVEMENTS.filter((a) => a.test(row)).map((a) => a.id); }
async function syncAchievements(guild, userId, { announce = true } = {}) {
  const s = settings.get(guild.id);
  if (s.achievements?.enabled === false) return [];
  const row = { ...members.get(guild.id, userId), invites: repo.inviteStats(guild.id, userId)?.total || 0 };
  const fresh = [];
  for (const id of earnedIds(row)) if (repo.achUnlock(guild.id, userId, id)) fresh.push(id);
  if (fresh.length && announce) {
    const chId = s.achievements?.announceChannelId || s.channels?.levelUp;
    const ch = chId && guild.channels.cache.get(chId);
    if (ch?.isTextBased()) {
      const lang = s.language === 'en' ? 'en' : 'ar';
      const names = fresh.map((id) => { const a = ACHIEVEMENTS.find((x) => x.id === id); return `${a.icon} ${a[lang]}`; }).join('، ');
      await ch.send({ content: t(guild.id, 'ori.achUnlocked', { user: `<@${userId}>`, names }), allowedMentions: { users: [userId] } })
        .catch((e) => logger.warn('[achievements] announce', e.message));
    }
  }
  return fresh;
}

// ---- auto reactions (keyword -> emoji reaction) ----
async function onAutoReact(message) {
  const s = settings.get(message.guild.id);
  if (s.autoReactions?.enabled === false) return 0;
  const c = norm(message.content); let n = 0;
  for (const r of s.autoReactions?.rules || []) {
    if (r?.keyword && r?.emoji && c.includes(norm(r.keyword))) {
      await message.react(r.emoji).then(() => n++).catch((e) => logger.warn('[autoreact]', e.message));
      if (n >= 3) break;
    }
  }
  return n;
}
// ---- starboard (⭐ threshold -> hall-of-fame channel, once per message) ----
async function onStarReaction(reaction) {
  const message = reaction.message;
  if (!message?.guild) return false;
  const s = settings.get(message.guild.id);
  if (s.starboard?.enabled === false || !s.starboard?.channelId) return false;
  if (reaction.emoji.name !== (s.starboard.emoji || '⭐')) return false;
  if (message.channel.id === s.starboard.channelId || message.author?.bot) return false;
  if ((reaction.count || 0) < (s.starboard.threshold || 3)) return false;
  const src = `starboard:${message.guild.id}`;
  if (stats.newsSeen(src, message.id)) return false;
  const ch = message.guild.channels.cache.get(s.starboard.channelId);
  if (!ch?.isTextBased()) { logger.warn('[starboard] channel missing', message.guild.id); return false; }
  const e = embeds.base(message.guild.id).setTitle(`${s.starboard.emoji || '⭐'} ${reaction.count}`)
    .setDescription(String(message.content || '').slice(0, 2000) || '—')
    .addFields({ name: t(message.guild.id, 'ori.starAuthor'), value: `<@${message.author.id}>`, inline: true },
      { name: t(message.guild.id, 'ori.starJump'), value: `[↗](${message.url})`, inline: true });
  const img = message.attachments?.find?.((a) => a.contentType?.startsWith('image/'));
  if (img) e.setImage(img.url);
  const sent = await ch.send({ embeds: [e], allowedMentions: { parse: [] } })
    .catch((err) => { logger.warn('[starboard] send', err.message); return null; });
  if (!sent) return false;
  stats.markNews(src, message.id);
  return true;
}
async function handleComponent(interaction, { action, args }) {
  if (action === 'verify') return handleVerify(interaction);
  if (action === 'approve' || action === 'reject') return handleDecision(interaction, action, args?.[0]);
  return undefined;
}

module.exports = {
  customIdPrefix: 'ori', handleComponent, matchRule, pickResponse, norm, onAutorespond, onSticky, repostSticky,
  verifyPanel, grantVerified, snapshotInvites, diffInvites, onJoinInvite, onLeaveInvite,
  counterNames, tickCounters, setupCounters, ACHIEVEMENTS, earnedIds, syncAchievements, onAutoReact, onStarReaction,
};
