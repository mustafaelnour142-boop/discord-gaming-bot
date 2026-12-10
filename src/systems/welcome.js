'use strict';
const { AttachmentBuilder } = require('discord.js');
const settings = require('../db/repositories/settings');
const { t, format } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

function vars(member) {
  return { user: `<@${member.id}>`, username: member.user.username, server: member.guild.name, count: member.guild.memberCount, id: member.id };
}

/** Render the designed welcome card PNG for a member (throws on failure). */
async function renderCard(member) {
  const g = member.guild.id;
  return require('./cards').welcomeCard({
    avatarURL: member.user.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }),
    displayName: member.displayName || member.user.globalName || member.user.username,
    username: member.user.username,
    memberCount: member.guild.memberCount,
    serverName: member.guild.name,
    title: t(g, 'welcome.cardTitle', vars(member)),
    subtitle: t(g, 'welcome.cardSubtitle', vars(member)),
  });
}

/** Welcome message (feature 2). Text, title and image are customizable via /config and /messages. */
async function onJoin(member) {
  const s = settings.get(member.guild.id);
  const g = member.guild.id;
  // auto roles on join
  for (const roleId of s.roles.autoJoin || []) await member.roles.add(roleId).catch(() => {});
  if (!s.welcome.enabled) return;
  const e = embeds.base(g, 'primary')
    .setTitle(t(g, 'welcome.title', vars(member)))
    .setDescription(t(g, 'welcome.message', vars(member)))
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setFooter({ text: t(g, 'welcome.footer', vars(member)) });
  if (s.welcome.image) e.setImage(s.welcome.image);
  const channel = s.channels.welcome && member.guild.channels.cache.get(s.channels.welcome);
  if (channel?.isTextBased()) {
    const files = [];
    if (s.welcome.card !== false) {
      const png = await renderCard(member).catch((err) => { logger.warn('[welcome] card render failed, falling back to embed:', err.message); return null; });
      if (png) { files.push(new AttachmentBuilder(png, { name: 'welcome.png' })); e.setImage('attachment://welcome.png'); }
    }
    await channel.send({ content: `<@${member.id}>`, embeds: [e], files }).catch((x) => logger.debug(x.message));
  }
  if (s.welcome.dm) await member.send({ embeds: [embeds.base(g).setDescription(t(g, 'welcome.dm', vars(member)))] }).catch(() => {});
}

async function onLeave(member) {
  const s = settings.get(member.guild.id);
  const g = member.guild.id;
  if (!s.leave.enabled || !s.channels.leave) return;
  const channel = member.guild.channels.cache.get(s.channels.leave);
  if (!channel?.isTextBased()) return;
  const e = embeds.base(g, 'warning').setDescription(t(g, 'leave.message', vars(member))).setThumbnail(member.user.displayAvatarURL({ size: 128 }));
  await channel.send({ embeds: [e] }).catch(() => {});
}

/** Preview used by /config welcome-test */
function preview(member) { return { title: t(member.guild.id, 'welcome.title', vars(member)), message: t(member.guild.id, 'welcome.message', vars(member)) }; }

module.exports = { onJoin, onLeave, preview, vars, format, renderCard, AttachmentBuilder };
