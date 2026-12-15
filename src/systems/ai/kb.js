'use strict';
/**
 * Knowledge sources for the AI (RAG). Every source returns documents: { source, ref, title, text }.
 *   commands - generated from the REAL slash command definitions (name, description, subcommands, options, required level,
 *              disabled state, cooldown, bot permissions) so "what can the bot do / how do I use X / admin commands" is answered from code.
 *   systems  - which bot modules are on/off and how they are configured (automod/protection, welcome, tickets, economy, levels, temp voice ...)
 *              Only non-sensitive config: counts instead of banned-word lists, no tokens/IDs beyond channel/role references.
 *   server   - live server info: name, channels by category with topics (public ones), roles, staff roles, rules, features → channel.
 *   kb       - custom entries staff add in the dashboard (FAQ, guides, rules text, uploaded .md/.txt files).
 */
const settings = require('../../db/repositories/settings');
const logger = require('../../utils/logger');

const LEVEL_AR = { everyone: 'everyone (all members)', mod: 'staff: moderators+', admin: 'staff: admins+', owner: 'server owner only' };
const OPT_TYPES = { 3: 'text', 4: 'integer', 5: 'true/false', 6: 'user', 7: 'channel', 8: 'role', 9: 'user/role', 10: 'number', 11: 'file' };
const clip = (s, n) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

function describeOptions(options = []) {
  return options.filter((o) => o.type > 2).map((o) => (o.required ? '<' : '[') + o.name + ':' + (OPT_TYPES[o.type] || 'value') + (o.required ? '>' : ']')
    + (o.description ? ' (' + clip(o.description, 60) + (o.choices?.length ? '; choices: ' + o.choices.slice(0, 8).map((c) => c.name).join(', ') : '') + ')' : '')).join(' ');
}

/** Pure: one document per command from its JSON definition. levels: the effective level name for the command / per sub. */
function commandDoc(cmd, { level = 'everyone', disabled = false, subLevels = {} } = {}) {
  const j = typeof cmd.data?.toJSON === 'function' ? cmd.data.toJSON() : cmd.data;
  if (!j?.name) return null;
  const lines = ['/' + j.name + ' — ' + clip(j.description, 160), 'Category: ' + (cmd.category || 'other') + '. Who can use it: ' + (LEVEL_AR[level] || level) + '.' + (disabled ? ' Currently DISABLED in this server.' : '')];
  if (cmd.cooldown) lines.push('Cooldown: ' + cmd.cooldown + 's.');
  const subs = (j.options || []).filter((o) => o.type === 1 || o.type === 2);
  if (subs.length) {
    lines.push('Subcommands:');
    for (const s of subs) {
      if (s.type === 2) {
        for (const ss of s.options || []) lines.push('  /' + j.name + ' ' + s.name + ' ' + ss.name + ' ' + describeOptions(ss.options) + ' — ' + clip(ss.description, 100) + (subLevels[s.name] ? ' [' + subLevels[s.name] + ' only]' : ''));
      } else lines.push('  /' + j.name + ' ' + s.name + ' ' + describeOptions(s.options) + ' — ' + clip(s.description, 100) + (subLevels[s.name] ? ' [' + subLevels[s.name] + ' only]' : ''));
    }
  } else if ((j.options || []).length) lines.push('Usage: /' + j.name + ' ' + describeOptions(j.options));
  else lines.push('Usage: /' + j.name);
  lines.push('If it fails: missing permission → ask staff; "on cooldown" → wait; "module disabled" → staff must enable it in the dashboard (Systems page).');
  return { source: 'commands', ref: '/' + j.name, title: '/' + j.name + ' (' + (cmd.category || 'other') + ')', text: lines.join('\n') };
}

function commandDocs(commands, guildId) {
  const s = settings.get(guildId);
  const docs = [];
  for (const c of commands?.values?.() || []) {
    try {
      const name = c.data?.name;
      const level = s.permissions?.[name] || c.permission || 'everyone';
      const d = commandDoc(c, { level, disabled: (s.disabledCommands || []).includes(name), subLevels: c.subPermissions || {} });
      if (d) docs.push(d);
    } catch (e) { logger.debug('[ai/kb] command doc ' + e.message); }
  }
  // overview doc: member vs staff commands
  const member = docs.filter((d) => /Who can use it: everyone/.test(d.text)).map((d) => d.ref);
  const staff = docs.filter((d) => !/Who can use it: everyone/.test(d.text)).map((d) => d.ref);
  if (docs.length) docs.unshift({ source: 'commands', ref: 'overview', title: 'All bot commands (member vs staff)', text: 'The bot has ' + docs.length + ' slash commands.\nMember commands: ' + member.join(' ') + '\nStaff/admin commands: ' + staff.join(' ') + '\nType / in Discord to see them; /help lists them by category.' });
  return docs;
}

/** Non-sensitive configuration of every bot system. guild optional (for channel/role names). */
function systemsDocs(guildId, guild = null) {
  const s = settings.get(guildId);
  const ch = (id) => (id ? '<#' + id + '>' + (guild?.channels?.cache?.get(id) ? ' (#' + guild.channels.cache.get(id).name + ')' : '') : 'not set');
  const role = (id) => (id ? (guild?.roles?.cache?.get(id)?.name ? '@' + guild.roles.cache.get(id).name : 'role ' + id) : 'not set');
  const docs = [];
  const add = (ref, title, lines) => docs.push({ source: 'systems', ref, title, text: [title, ...lines].join('\n') });
  try {
    const modules = require('../../config/modules');
    add('modules', 'Bot systems on/off — أنظمة البوت المفعلة', modules.modules.map((m) => '- ' + m.name + ' (' + m.id + '): ' + (modules.isEnabled(s, m) ? 'ON' : 'OFF') + ' — ' + m.desc));
  } catch { /* modules optional */ }
  const a = s.automod || {};
  add('automod', 'Protection / auto-moderation (automod) configuration — الحماية، الفلتر التلقائي، السبام، الروابط، الكلمات الممنوعة', [
    'Enabled: ' + Boolean(a.enabled), 'Anti-spam: ' + Boolean(a.antiSpam) + (a.antiSpam ? ' (more than ' + a.spamMessages + ' messages in ' + a.spamSeconds + ' s)' : ''),
    'Anti-links: ' + Boolean(a.antiLinks) + (a.allowedDomains ? ' (' + a.allowedDomains.length + ' allowed domains, e.g. ' + a.allowedDomains.slice(0, 5).join(', ') + ')' : ''),
    'Anti-invites: ' + Boolean(a.antiInvites), 'Banned words filter: ' + (Array.isArray(a.bannedWords) ? a.bannedWords.length + ' words configured (list is private)' : 'off'),
    'Other automod options: ' + Object.entries(a).filter(([k, v]) => !['enabled', 'antiSpam', 'spamMessages', 'spamSeconds', 'antiLinks', 'allowedDomains', 'antiInvites', 'bannedWords'].includes(k) && (typeof v !== 'object' || v === null)).map(([k, v]) => k + '=' + v).join(', '),
    'Moderation commands for staff: /warn /mute /timeout /kick /ban /unban /purge. Members report a player with /report user. Mod log channel: ' + ch(s.channels?.modLogs) + '.',
  ]);
  add('welcome', 'Welcome and leave system — الترحيب والمغادرة', ['Welcome: ' + Boolean(s.welcome?.enabled) + ' in ' + ch(s.channels?.welcome) + (s.welcome?.card ? ' with an image card' : '') + (s.welcome?.dm ? ', also by DM' : ''), 'Leave messages: ' + Boolean(s.leave?.enabled) + ' in ' + ch(s.channels?.leave), 'Auto roles for new members: ' + ((s.roles?.autoJoin || []).map(role).join(', ') || 'none')]);
  add('tickets', 'Tickets / support system — التذاكر، التكت، الدعم الفني', ['Enabled: ' + Boolean(s.tickets?.enabled), 'Categories: ' + (s.tickets?.categories || []).join(', '), 'Max open tickets per member: ' + (s.tickets?.maxOpen ?? 1), 'Support roles: ' + ((s.tickets?.supportRoles || []).map(role).join(', ') || 'staff roles'), 'Transcripts channel: ' + ch(s.channels?.transcripts), 'How: press the open-ticket button on the ticket panel (staff post it with /ticket panel), pick a category, a private channel opens with staff. Staff close it with the Close button.']);
  add('economy', 'Economy, coins and the server shop — الاقتصاد، الكوينز، العملات، المتجر', ['Economy: ' + Boolean(s.economy?.enabled), 'Members earn coins by chatting, voice, /daily rewards, events and Fortnite weekly prizes. /balance shows coins, /shop list shows the items, /shop buy buys one, /inventory shows purchases, /pay sends coins (see the shop_info tool for live items). VIP: /vip status, /vip tiers, /vip buy.']);
  add('leveling', 'Levels and XP — المستوى، اللفل، الرانك، الخبرة، الترتيب', ['Leveling: ' + Boolean(s.leveling?.enabled), 'Level-up announcements: ' + Boolean(s.leveling?.announce) + ' in ' + ch(s.channels?.levelUp), 'Level roles stack: ' + Boolean(s.leveling?.stackRoles), 'Members see their level with /rank (or /rank user for someone else), the ranking with /leaderboard.']);
  add('tempvoice', 'Temporary voice rooms — الرومات الصوتية المؤقتة', ['Enabled: ' + Boolean(s.tempVoice?.enabled), 'Hub: join ' + ch(s.tempVoice?.hubChannel) + ' and the bot creates your own room "' + (s.tempVoice?.nameTemplate || '') + '"; it is deleted when empty.']);
  add('logging', 'Logging — السجلات واللوق', ['Logs: ' + Boolean(s.logging?.enabled) + ' in ' + ch(s.channels?.logs), 'Events logged: ' + Object.entries(s.logging?.events || {}).filter(([, v]) => v).map(([k]) => k).join(', ')]);
  add('staffroles', 'Staff roles and permission levels — الإدارة، المشرفين، الأدمن، الصلاحيات', ['Admin roles: ' + ((s.roles?.admin || []).map(role).join(', ') || 'Discord Administrator permission'), 'Moderator roles: ' + ((s.roles?.mod || []).map(role).join(', ') || 'members with moderation permissions'), 'Levels: everyone < mod < admin < owner. A command needs the level shown in its doc.']);
  const ai = s.fnai || {};
  add('ai', 'This AI assistant — المساعد الذكي، الذكاء الاصطناعي', ['Channel: ' + ch(ai.channelId) + ' — members write questions there, no command/mention needed. Elsewhere it only points to that channel.', 'Limits: one question every ' + ai.cooldownSeconds + ' s, ' + ai.userDaily + ' per member per day.', 'It answers server, bot and general questions, can search the web for current info, and staff configure it in the dashboard page "AI Intelligence".']);
  return docs;
}

/** Live server info as documents (uses the bounded blocks of fnaiServer). */
async function serverDocs(guild, client) {
  const srv = require('../fnaiServer');
  const docs = [];
  const add = (ref, title, text) => { if (text) docs.push({ source: 'server', ref, title, text: title + '\n' + text }); };
  add('about', 'About the server', 'Name: ' + guild.name + (guild.description ? '\nDescription: ' + guild.description : '') + '\nMembers: ' + (guild.memberCount ?? '?') + '\nCreated: ' + (guild.createdTimestamp ? new Date(guild.createdTimestamp).toISOString().slice(0, 10) : '?'));
  add('staff', 'Staff and owner', srv.staffBlock(guild));
  try { const r = await srv.rulesText(guild); add('rules', 'Server rules (' + r.source + ')', r.text || 'No rules text available.'); } catch { /* no rules */ }
  add('channels', 'Channels by category (public)', srv.channelsBlock(guild));
  add('roles', 'Roles', srv.rolesBlock(guild));
  add('features', 'Bot features and the channel they live in', srv.featuresBlock(guild));
  return docs;
}

function kbDocs(guildId) {
  const ai = require('../../db/repositories').ai;
  return ai.kb.list(guildId).map((e) => ({ source: 'kb', ref: 'kb:' + e.id, title: e.title, text: e.title + (e.tags ? ' [' + e.tags + ']' : '') + '\n' + e.content }));
}

/** Pure: split long text into ~size char chunks on paragraph/line/sentence boundaries with a small overlap. */
function chunkText(text, size = 900, overlap = 120) {
  const s = String(text || '').trim();
  if (s.length <= size) return s ? [s] : [];
  const units = s.split(/\n{2,}|\n(?=#)|\n(?=- )/).flatMap((p) => (p.length <= size ? [p] : p.split(/(?<=[.!?؟。])\s+|\n/)));
  const out = []; let cur = '';
  for (const u0 of units) {
    let u = u0.trim(); if (!u) continue;
    while (u.length > size) { if (cur) { out.push(cur); cur = ''; } out.push(u.slice(0, size)); u = u.slice(size - overlap); }
    if ((cur + '\n' + u).length > size && cur) { out.push(cur); cur = cur.slice(-overlap) + '\n' + u; if (cur.length > size) cur = u; } else cur = cur ? cur + '\n' + u : u;
  }
  if (cur) out.push(cur);
  return out;
}

/** Documents → chunks { source, ref, title, text } (title repeated in every chunk for retrieval). */
function toChunks(docs, size = 900) {
  const out = [];
  for (const d of docs) {
    const parts = chunkText(d.text, size);
    parts.forEach((p, i) => out.push({ source: d.source, ref: d.ref + (parts.length > 1 ? '#' + (i + 1) : ''), title: d.title, text: p.startsWith(d.title) ? p : d.title + '\n' + p }));
  }
  return out;
}

module.exports = { commandDoc, commandDocs, systemsDocs, serverDocs, kbDocs, chunkText, toChunks, describeOptions };
