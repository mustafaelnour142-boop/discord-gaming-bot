'use strict';
const { PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');
const { moderation } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logging = require('./logging');
const perms = require('../utils/permissions');

const spamBuckets = new Map(); // guild:user -> timestamps
const URL_RE = /https?:\/\/([^\s/]+)[^\s]*/gi;
const INVITE_RE = /(discord\.gg|discord(?:app)?\.com\/invite)\/[\w-]+/i;

function normalize(text) {
  return text.toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '') // Arabic diacritics + tatweel
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[0@]/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/\$/g, 's');
}

/** Returns a reason key if the message violates automod rules, else null. Pure (testable). */
function detect(content, s, { mentionCount = 0, timestamps = [] } = {}) {
  const a = s.automod;
  if (a.antiInvites && INVITE_RE.test(content)) return 'automod.reasons.invite';
  if (a.antiLinks) {
    for (const m of content.matchAll(URL_RE)) {
      const host = m[1].toLowerCase().replace(/^www\./, '');
      if (!a.allowedDomains.some((d) => host === d || host.endsWith('.' + d))) return 'automod.reasons.link';
    }
  }
  if (a.bannedWords?.length) {
    const norm = normalize(content);
    if (a.bannedWords.some((w) => w && norm.includes(normalize(w)))) return 'automod.reasons.badword';
  }
  if (a.maxMentions && mentionCount > a.maxMentions) return 'automod.reasons.mentions';
  if (a.antiSpam && timestamps.length >= a.spamMessages) return 'automod.reasons.spam';
  return null;
}

/** Spam/link/banned-word filter (feature 13). Returns true when message was removed. */
async function check(message) {
  const s = settings.get(message.guild.id);
  if (!s.automod.enabled || !message.member) return false;
  if (perms.levelOf(message.member) >= perms.LEVELS.mod) return false;
  if (message.member.roles.cache.some((r) => s.automod.bypassRoles.includes(r.id))) return false;
  if (message.member.permissions.has(PermissionFlagsBits.ManageGuild)) return false;

  const key = `${message.guild.id}:${message.author.id}`;
  const nowTs = Date.now();
  const bucket = (spamBuckets.get(key) || []).filter((x) => nowTs - x < s.automod.spamSeconds * 1000);
  bucket.push(nowTs);
  spamBuckets.set(key, bucket);

  const reasonKey = detect(message.content || '', s, { mentionCount: message.mentions.users.size + message.mentions.roles.size, timestamps: bucket });
  if (!reasonKey) return false;
  const g = message.guild.id;
  const reason = t(g, reasonKey);
  await message.delete().catch(() => {});
  if (reasonKey === 'automod.reasons.spam') spamBuckets.set(key, []);

  moderation.addWarn(g, message.author.id, message.client.user.id, `AutoMod: ${reason}`);
  const warns = moderation.countWarns(g, message.author.id);
  const notice = await message.channel.send({ embeds: [embeds.warning(g, t(g, 'automod.notice', { user: `<@${message.author.id}>`, reason, warns }))] }).catch(() => null);
  if (notice) setTimeout(() => notice.delete().catch(() => {}), 8000).unref();

  if (s.automod.timeoutAfterWarns && warns > 0 && warns % s.automod.timeoutAfterWarns === 0 && message.member.moderatable) {
    await message.member.timeout(s.automod.timeoutMinutes * 60_000, `AutoMod: ${warns} warns`).catch(() => {});
    moderation.addCase(g, 'timeout', message.author.id, message.client.user.id, `AutoMod (${warns} warns)`, s.automod.timeoutMinutes * 60_000);
  }
  if (reasonKey === 'automod.reasons.spam') {
    require('./aiadminServer').alertStaff(message.guild,
      'تنبيه سبام: <@' + message.author.id + '> في <#' + message.channel.id + '> (تحذير رقم ' + warns + ').', 'spam:' + message.author.id).catch(() => {});
  }
  await logging.send(message.guild, 'moderation', logging.make(message.guild, 'warning', t(g, 'logs.automod'))
    .addFields({ name: t(g, 'common.user'), value: `<@${message.author.id}>`, inline: true }, { name: t(g, 'common.reason'), value: reason, inline: true },
      { name: t(g, 'common.content'), value: (message.content || '—').slice(0, 1000) }));
  return true;
}

module.exports = { check, detect, normalize };
