'use strict';
/**
 * One-click server templates (/setup template). The admin picks the template
 * that matches their server type; apply() only CREATES what is missing
 * (matched by name) and never deletes or renames existing channels/roles.
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const settings = require('../db/repositories/settings');

const TEMPLATES = {
  gaming: {
    emoji: '🎮', name: 'قيمنق', desc: 'Fortnite وFree Fire وGTA وRoblox: قنوات ألعاب، بطولات، LFG، رومات صوتية ورتب ألعاب',
    roles: [
      { name: '👑│Owner', color: 0xf5c542, hoist: true },
      { name: '🛡️│Admin', color: 0xe74c3c, hoist: true },
      { name: '🔨│Mod', color: 0x3498db, hoist: true },
      { name: '🎮│Fortnite', color: 0x9b59b6 },
      { name: '🔫│Free Fire', color: 0xe67e22 },
      { name: '🚗│GTA', color: 0x2ecc71 },
      { name: '🧱│Roblox', color: 0xe2231a },
      { name: '🏆│Tournaments', color: 0xf1c40f },
    ],
    categories: [
      { name: '📢 معلومات', channels: [
        { name: '📣・announcements', readOnly: true, setting: null },
        { name: '👋・welcome', readOnly: true, setting: 'channels.welcome' },
        { name: '📜・rules', readOnly: true },
        { name: '🎮・get-roles', readOnly: true },
        { name: '📰・news', readOnly: true, setting: 'channels.news' },
      ] },
      { name: '💬 الشات', channels: [
        { name: '💬・main-chat' }, { name: '🖼️・media' }, { name: '🎬・clips' }, { name: '🤖・bot-commands' },
      ] },
      { name: '🎮 الألعاب', channels: [
        { name: '🪂・fortnite' }, { name: '🔫・free-fire' }, { name: '🚗・gta' }, { name: '🧱・roblox' }, { name: '🍎・blox-fruits' },
        { name: '🔎・lfg', setting: 'channels.lfg' },
        { name: '🏆・tournaments', readOnly: true, setting: 'channels.tournaments' },
      ] },
      { name: '🔊 الصوتيات', voice: ['🔊・Lobby', '🎮・Squad 1', '🎮・Squad 2'] },
      { name: '🎫 الدعم', channels: [{ name: '🎫・tickets', readOnly: true }] },
      { name: '🛡️ الإدارة', staff: true, channels: [
        { name: '🛡️・staff-chat' }, { name: '📜・logs', setting: 'channels.logs' }, { name: '🛡️・mod-logs', setting: 'channels.modLogs' },
      ] },
    ],
  },
  community: {
    emoji: '💬', name: 'مجتمع ودردشة', desc: 'سيرفر اجتماعي عام: دردشة، ميديا، فعاليات، اقتراحات ورومات صوتية',
    roles: [
      { name: '👑│Owner', color: 0xf5c542, hoist: true },
      { name: '🛡️│Admin', color: 0xe74c3c, hoist: true },
      { name: '🔨│Mod', color: 0x3498db, hoist: true },
      { name: '⭐│Active', color: 0x1abc9c },
      { name: '🎁│Giveaway Ping', color: 0xe91e63 },
    ],
    categories: [
      { name: '📢 معلومات', channels: [
        { name: '📣・announcements', readOnly: true },
        { name: '👋・welcome', readOnly: true, setting: 'channels.welcome' },
        { name: '📜・rules', readOnly: true },
      ] },
      { name: '💬 المجتمع', channels: [
        { name: '💬・main-chat' }, { name: '🖼️・media' }, { name: '💡・suggestions' },
        { name: '📅・events', readOnly: true, setting: 'channels.events' }, { name: '🎁・giveaway' }, { name: '🤖・bot-commands' },
      ] },
      { name: '🔊 الصوتيات', voice: ['🔊・Lobby', '☕・Chill', '🎵・Music'] },
      { name: '🎫 الدعم', channels: [{ name: '🎫・tickets', readOnly: true }] },
      { name: '🛡️ الإدارة', staff: true, channels: [
        { name: '🛡️・staff-chat' }, { name: '📜・logs', setting: 'channels.logs' },
      ] },
    ],
  },
  study: {
    emoji: '📚', name: 'دراسة وتعليم', desc: 'مذاكرة جماعية: مواد، أسئلة، مصادر، غرف تركيز صامتة وتحديات',
    roles: [
      { name: '👑│Owner', color: 0xf5c542, hoist: true },
      { name: '🛡️│Admin', color: 0xe74c3c, hoist: true },
      { name: '🧑‍🏫│Teacher', color: 0x2ecc71, hoist: true },
      { name: '📚│Student', color: 0x3498db },
    ],
    categories: [
      { name: '📢 معلومات', channels: [
        { name: '📣・announcements', readOnly: true },
        { name: '👋・welcome', readOnly: true, setting: 'channels.welcome' },
        { name: '📜・rules', readOnly: true },
      ] },
      { name: '📚 الدراسة', channels: [
        { name: '💬・main-chat' }, { name: '❓・questions' }, { name: '📖・resources' },
        { name: '📝・homework' }, { name: '🎯・challenges' }, { name: '🤖・bot-commands' },
      ] },
      { name: '🔊 غرف التركيز', voice: ['🤫・Focus 1', '🤫・Focus 2', '💬・Study Together'] },
      { name: '🎫 الدعم', channels: [{ name: '🎫・tickets', readOnly: true }] },
      { name: '🛡️ الإدارة', staff: true, channels: [
        { name: '🛡️・staff-chat' }, { name: '📜・logs', setting: 'channels.logs' },
      ] },
    ],
  },
  anime: {
    emoji: '🌸', name: 'أنمي', desc: 'مجتمع أنمي ومانجا: نقاش حلقات، توصيات، رسم، سبويلرز منفصلة وفعاليات',
    roles: [
      { name: '👑│Owner', color: 0xf5c542, hoist: true },
      { name: '🛡️│Admin', color: 0xe74c3c, hoist: true },
      { name: '🔨│Mod', color: 0x3498db, hoist: true },
      { name: '🌸│Otaku', color: 0xe91e63 },
      { name: '🎨│Artist', color: 0x9b59b6 },
    ],
    categories: [
      { name: '📢 معلومات', channels: [
        { name: '📣・announcements', readOnly: true },
        { name: '👋・welcome', readOnly: true, setting: 'channels.welcome' },
        { name: '📜・rules', readOnly: true },
      ] },
      { name: '🌸 الأنمي', channels: [
        { name: '💬・main-chat' }, { name: '📺・episode-talk' }, { name: '⚠️・spoilers' },
        { name: '⭐・recommendations' }, { name: '📖・manga' }, { name: '🎨・art' }, { name: '🖼️・media' }, { name: '🤖・bot-commands' },
      ] },
      { name: '🔊 الصوتيات', voice: ['🔊・Lobby', '📺・Watch Party'] },
      { name: '🎫 الدعم', channels: [{ name: '🎫・tickets', readOnly: true }] },
      { name: '🛡️ الإدارة', staff: true, channels: [
        { name: '🛡️・staff-chat' }, { name: '📜・logs', setting: 'channels.logs' },
      ] },
    ],
  },
  support: {
    emoji: '🛠️', name: 'دعم وخدمات', desc: 'سيرفر خدمة/منتج: تذاكر منظمة، تحديثات، أسئلة شائعة وحالة الخدمة',
    roles: [
      { name: '👑│Owner', color: 0xf5c542, hoist: true },
      { name: '🛡️│Admin', color: 0xe74c3c, hoist: true },
      { name: '🎧│Support', color: 0x2ecc71, hoist: true },
      { name: '💎│Customer', color: 0x3498db },
    ],
    categories: [
      { name: '📢 معلومات', channels: [
        { name: '📣・announcements', readOnly: true },
        { name: '👋・welcome', readOnly: true, setting: 'channels.welcome' },
        { name: '📜・rules', readOnly: true },
        { name: '🆕・updates', readOnly: true, setting: 'channels.updates' },
        { name: '❓・faq', readOnly: true },
        { name: '🟢・status', readOnly: true },
      ] },
      { name: '💬 المجتمع', channels: [{ name: '💬・main-chat' }, { name: '💡・suggestions' }, { name: '🤖・bot-commands' }] },
      { name: '🎫 الدعم', channels: [{ name: '🎫・open-ticket', readOnly: true }] },
      { name: '🛡️ الإدارة', staff: true, channels: [
        { name: '🛡️・staff-chat' }, { name: '📜・logs', setting: 'channels.logs' }, { name: '📄・transcripts', setting: 'channels.transcripts' },
      ] },
    ],
  },
};

const list = () => Object.entries(TEMPLATES).map(([id, tpl]) => ({ id, ...tpl }));
const get = (id) => (TEMPLATES[id] ? { id, ...TEMPLATES[id] } : null);

/** What apply() would create vs skip, without touching Discord. Pure-ish (reads caches). */
function plan(guild, id) {
  const tpl = get(id);
  if (!tpl) return null;
  const chanNames = new Set([...guild.channels.cache.values()].map((c) => c.name));
  const roleNames = new Set([...guild.roles.cache.values()].map((r) => r.name));
  const create = []; const skip = [];
  for (const r of tpl.roles) (roleNames.has(r.name) ? skip : create).push(`@${r.name}`);
  for (const cat of tpl.categories) {
    (chanNames.has(cat.name) ? skip : create).push(cat.name);
    for (const ch of cat.channels || []) (chanNames.has(ch.name) ? skip : create).push(ch.name);
    for (const v of cat.voice || []) (chanNames.has(v) ? skip : create).push(v);
  }
  return { tpl, create, skip };
}

/**
 * Apply a template: create missing roles/categories/channels only.
 * Existing items (same name) are reused, never deleted or modified.
 * Settings channel pointers are filled only when currently empty.
 */
async function apply(guild, id, botId) {
  const tpl = get(id);
  if (!tpl) throw new Error(`unknown template ${id}`);
  const everyone = guild.roles.everyone.id;
  const created = []; const reused = [];
  const byName = (cache, name) => [...cache.values()].find((x) => x.name === name);

  for (const r of tpl.roles) {
    if (byName(guild.roles.cache, r.name)) { reused.push(`@${r.name}`); continue; }
    const role = await guild.roles.create({ name: r.name, color: r.color, hoist: Boolean(r.hoist), reason: `NEXORA template: ${id}` });
    created.push(`<@&${role.id}>`);
  }

  const s = settings.get(guild.id);
  for (const cat of tpl.categories) {
    let category = byName(guild.channels.cache, cat.name);
    if (!category) {
      category = await guild.channels.create({
        name: cat.name, type: ChannelType.GuildCategory, reason: `NEXORA template: ${id}`,
        ...(cat.staff ? { permissionOverwrites: [
          { id: everyone, deny: [PermissionFlagsBits.ViewChannel] },
          ...(botId ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }] : []),
        ] } : {}),
      });
      created.push(cat.name);
    } else reused.push(cat.name);

    for (const ch of cat.channels || []) {
      let channel = byName(guild.channels.cache, ch.name);
      if (!channel) {
        channel = await guild.channels.create({
          name: ch.name, type: ChannelType.GuildText, parent: category.id, reason: `NEXORA template: ${id}`,
          ...(ch.readOnly || cat.staff ? { permissionOverwrites: [
            ...(cat.staff ? [{ id: everyone, deny: [PermissionFlagsBits.ViewChannel] }] : [{ id: everyone, deny: [PermissionFlagsBits.SendMessages] }]),
            ...(botId ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks] }] : []),
          ] } : {}),
        });
        created.push(`<#${channel.id}>`);
      } else reused.push(ch.name);
      if (ch.setting) {
        const cur = ch.setting.split('.').reduce((o, k) => o?.[k], s);
        if (!cur) settings.set(guild.id, ch.setting, channel.id);
      }
    }
    for (const v of cat.voice || []) {
      if (byName(guild.channels.cache, v)) { reused.push(v); continue; }
      const vc = await guild.channels.create({ name: v, type: ChannelType.GuildVoice, parent: category.id, reason: `NEXORA template: ${id}` });
      created.push(`<#${vc.id}>`);
    }
  }
  const aiAdminCh = await require('./aiadmin').ensureChannel(guild, botId).catch(() => null);
  if (aiAdminCh) (aiAdminCh.created ? created : reused).push(aiAdminCh.created ? `<#${aiAdminCh.channel.id}>` : aiAdminCh.channel.name);
  return { created, reused };
}

module.exports = { TEMPLATES, list, get, plan, apply };
