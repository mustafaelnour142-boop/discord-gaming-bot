'use strict';
/** Social links (TikTok / Instagram ...): link buttons + embeds for the welcome DM and the DM auto-reply. */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const settings = require('../db/repositories/settings');
const embeds = require('../utils/embeds');
const cooldowns = require('../utils/cooldowns');

/** Main server whose settings are used for DMs (DMs have no guild). Override with SOCIALS_GUILD_ID. */
const HOME_GUILD_ID = process.env.SOCIALS_GUILD_ID || '1579550723077570581';

/** Fallback links if no guild has configured socials. */
const DEFAULT_SOCIALS = {
  tiktok: 'https://www.tiktok.com/@eln0ur_1',
  instagram: 'https://www.instagram.com/m_9_sta4a/',
};

const PLATFORMS = {
  tiktok: { label: 'TikTok', emoji: '🎵', hosts: ['tiktok.com'] },
  instagram: { label: 'Instagram', emoji: '📸', hosts: ['instagram.com'] },
  youtube: { label: 'YouTube', emoji: '▶️', hosts: ['youtube.com', 'youtu.be'] },
  x: { label: 'X', emoji: '✖️', hosts: ['x.com', 'twitter.com'] },
  twitter: { label: 'X', emoji: '✖️', hosts: ['x.com', 'twitter.com'] },
  snapchat: { label: 'Snapchat', emoji: '👻', hosts: ['snapchat.com'] },
  twitch: { label: 'Twitch', emoji: '🟣', hosts: ['twitch.tv'] },
  discord: { label: 'Discord', emoji: '💬', hosts: ['discord.gg', 'discord.com'] },
};

const DM_COOLDOWN_SECONDS = 15;

/** Normalise a URL: add https://, require http(s) and (when known) the platform's host. Returns null if invalid. */
function cleanUrl(url, platform) {
  if (typeof url !== 'string') return null;
  let u = url.trim().replace(/&amp;/g, '&');
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = `https://${u.replace(/^\/+/, '')}`;
  let parsed;
  try { parsed = new URL(u); } catch { return null; }
  if (!['https:', 'http:'].includes(parsed.protocol)) return null;
  const hosts = PLATFORMS[platform]?.hosts;
  if (hosts) {
    const host = parsed.hostname.toLowerCase().replace(/^(www|m|vm)\./, '');
    if (!hosts.includes(host)) return null;
  }
  // drop tracking query params (utm_*, hvrq, igsh ...)
  for (const k of [...parsed.searchParams.keys()]) if (/^(utm_|hvrq$|igsh|igshid$|_t$|_r$)/i.test(k)) parsed.searchParams.delete(k);
  let out = parsed.toString();
  if (!parsed.search && out.endsWith('?')) out = out.slice(0, -1);
  return out;
}

/** Turn stored socials (object {tiktok: url} or array [{platform|label, url, emoji}]) into [{ key, label, emoji, url }]. */
function normalize(socials) {
  const out = [];
  const push = (key, url, label, emoji) => {
    const k = String(key || '').toLowerCase();
    const clean = cleanUrl(url, PLATFORMS[k] ? k : undefined);
    if (!clean || out.some((s) => s.url === clean)) return;
    const meta = PLATFORMS[k] || {};
    out.push({ key: k || 'link', label: label || meta.label || key || 'Link', emoji: emoji || meta.emoji || '🔗', url: clean });
  };
  if (Array.isArray(socials)) {
    for (const s of socials) if (s && typeof s === 'object') push(s.platform || s.key || s.label, s.url, s.label, s.emoji);
  } else if (socials && typeof socials === 'object') {
    for (const [k, v] of Object.entries(socials)) {
      if (v && typeof v === 'object') push(v.platform || k, v.url, v.label, v.emoji);
      else push(k, v);
    }
  }
  return out.slice(0, 5); // one action row
}

/** Socials configured for a guild (defaults merged). */
function forGuild(guildId) {
  return normalize(settings.get(guildId).socials);
}

/** Socials for DMs: home guild → any guild that configured socials → built-in defaults. */
function forDm(client) {
  const ids = [HOME_GUILD_ID, ...(client?.guilds?.cache ? [...client.guilds.cache.keys()] : [])];
  for (const id of [...new Set(ids)]) {
    const raw = settings.getRaw(id);
    if (raw && Object.prototype.hasOwnProperty.call(raw, 'socials')) {
      const list = normalize(raw.socials);
      if (list.length) return { guildId: id, list };
      return { guildId: id, list: [] }; // explicitly cleared → no links
    }
  }
  const merged = forGuild(HOME_GUILD_ID);
  return { guildId: HOME_GUILD_ID, list: merged.length ? merged : normalize(DEFAULT_SOCIALS) };
}

/** One ActionRow of Link buttons, or null when there are no socials. */
function buttons(list) {
  if (!list?.length) return null;
  const row = new ActionRowBuilder();
  for (const s of list.slice(0, 5)) {
    row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(s.url).setLabel(s.label).setEmoji(s.emoji));
  }
  return row;
}

function lines(list) { return list.map((s) => `${s.emoji} **${s.label}:** ${s.url}`).join('\n'); }

/** Payload for the welcome DM: welcome text + social links + link buttons. */
function welcomeDmPayload(guildId, description) {
  const list = forGuild(guildId);
  const e = embeds.base(guildId).setDescription(description);
  if (list.length) e.addFields({ name: '🔗 تابعنا على السوشيال ميديا • Follow us', value: lines(list) });
  const row = buttons(list);
  return { embeds: [e], components: row ? [row] : [] };
}

/** Payload for the DM auto-reply (bilingual). */
function dmReplyPayload(client, user) {
  const { guildId, list } = forDm(client);
  const name = user?.globalName || user?.username;
  const e = new EmbedBuilder(embeds.base(guildId).toJSON())
    .setTitle('👋 أهلاً! • Hello!')
    .setDescription([
      `${name ? `أهلاً **${name}**! ` : ''}هذي روابط حساباتنا على السوشيال ميديا، تابعنا 👇`,
      `${name ? `Hi **${name}**! ` : ''}Here are our social media accounts, follow us 👇`,
      '',
      list.length ? lines(list) : 'لا توجد روابط حالياً. • No links yet.',
      '',
      'لأوامر البوت استخدم `/help` داخل السيرفر. • For bot commands use `/help` inside the server.',
    ].join('\n'));
  const row = buttons(list);
  return { embeds: [e], components: row ? [row] : [] };
}

/**
 * DM auto-reply: any non-bot DM gets the social links (no Message Content intent needed).
 * Returns true if a reply was sent, false if ignored / on cooldown.
 */
async function onDirectMessage(client, message) {
  if (message.guild || message.guildId) return false;
  if (!message.author || message.author.bot || message.system) return false;
  if (cooldowns.hit(`dm-socials:${message.author.id}`, DM_COOLDOWN_SECONDS)) return false;
  const payload = dmReplyPayload(client, message.author);
  try {
    if (message.channel?.send) await message.channel.send(payload);
    else await message.author.send(payload);
    return true;
  } catch { return false; }
}

module.exports = { HOME_GUILD_ID, DEFAULT_SOCIALS, DM_COOLDOWN_SECONDS, cleanUrl, normalize, forGuild, forDm, buttons, welcomeDmPayload, dmReplyPayload, onDirectMessage };
