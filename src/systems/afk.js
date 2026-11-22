'use strict';
const { members } = require('../db/repositories');
const { t } = require('../utils/i18n');
const { ts } = require('../utils/time');
const embeds = require('../utils/embeds');

/** AFK handling on each message (feature 29). */
async function onMessage(message) {
  const g = message.guild.id;
  const me = members.get(g, message.author.id);
  if (me.afk_since) {
    members.update(g, message.author.id, { afk_reason: null, afk_since: null });
    if (message.member?.manageable && message.member.nickname?.startsWith('[AFK] ')) await message.member.setNickname(message.member.nickname.slice(6)).catch(() => {});
    const m = await message.reply({ embeds: [embeds.info(g, t(g, 'afk.back', { user: `<@${message.author.id}>` }))] }).catch(() => null);
    if (m) setTimeout(() => m.delete().catch(() => {}), 6000).unref();
  }
  const ids = [...message.mentions.users.keys()].filter((id) => id !== message.author.id);
  for (const row of members.afkUsers(g, ids).slice(0, 3)) {
    await message.reply({ embeds: [embeds.info(g, t(g, 'afk.mentioned', { user: `<@${row.user_id}>`, reason: row.afk_reason || '—', since: ts(row.afk_since, 'R') }))] }).catch(() => {});
  }
}
module.exports = { onMessage };
