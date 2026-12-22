'use strict';
/**
 * The AI's tools (Gemini function calling). ALL tools are READ-ONLY: the assistant cannot ban/kick/delete/edit anything.
 * For moderation it explains which command staff should run (staff run it themselves = explicit human confirmation).
 *
 * Access is checked for the INVOKING member on every call (not only when declaring): default level per tool below,
 * overridable per server in the dashboard (fnai.tools[name] = 'everyone' | 'staff' | 'off'). Every call — allowed or refused —
 * is written to the audit log (ai_audit) with a short summary (never the full output).
 * Outputs from the web are wrapped as untrusted data; all outputs are passed through redact() (no secrets can leak).
 */
const logger = require('../../utils/logger');
const guard = require('./guard');

const S = (props = {}, required = []) => ({ type: 'OBJECT', properties: props, ...(required.length ? { required } : {}) });
const str = (description) => ({ type: 'STRING', description });

const DEFS = {
  search_knowledge: { level: 'everyone', group: 'server', decl: { description: 'Search this server\'s knowledge base: bot command docs (usage, options, who can use them), bot systems config (tickets, protection/automod, welcome, economy, levels), server info (channels, roles, rules) and custom FAQ entries written by staff. Use for any question about this server or bot.', parameters: S({ query: str('what to look for, in any language') }, ['query']) } },
  server_info: { level: 'everyone', group: 'server', decl: { description: 'Overview of this Discord server: channels and their purpose, staff, roles, rules, and the bot features and where they live.', parameters: S() } },
  find_channel: { level: 'everyone', group: 'server', decl: { description: 'Find channels by name/topic/purpose (e.g. "tickets", "rules", "fortnite", "voice"). Returns clickable channel mentions with category and topic.', parameters: S({ query: str('channel name or purpose') }, ['query']) } },
  role_info: { level: 'everyone', group: 'server', decl: { description: 'Information about a role: members count, colour, whether it is a staff role, key permissions, and how members usually get it (game roles panel, levels, shop, VIP, staff).', parameters: S({ name: str('role name') }, ['name']) } },
  find_command: { level: 'everyone', group: 'bot', decl: { description: 'Find bot slash commands for a task (e.g. "open ticket", "my level", "buy from shop", "ban"). Returns exact usage, options and who may use them.', parameters: S({ query: str('what the member wants to do') }, ['query']) } },
  read_rules: { level: 'everyone', group: 'server', decl: { description: 'The server rules text.', parameters: S() } },
  member_info: { level: 'everyone', group: 'server', decl: { description: 'PUBLIC info about a member of this server (display name, join date, visible roles, level/XP rank). Give a name, @mention or "me". No private data.', parameters: S({ user: str('name, mention or "me"') }, ['user']) } },
  ticket_status: { level: 'everyone', group: 'server', decl: { description: 'Ticket status. Members see only their own open tickets; staff see the server ticket overview and open tickets.', parameters: S() } },
  shop_info: { level: 'everyone', group: 'server', decl: { description: 'The server economy shop items (price in coins, type, stock, role it gives) and the asking member\'s own coin balance.', parameters: S() } },
  server_stats: { level: 'everyone', group: 'server', decl: { description: 'Allowed server statistics: member count, online count, boosts, channel/role counts, ticket totals, most used commands, active players this week.', parameters: S() } },
  mod_logs: { level: 'staff', group: 'staff', decl: { description: 'STAFF ONLY. Recent moderation cases (warn/mute/kick/ban with reason, moderator, date), warn counts, and optionally the cases of one member — to help staff interpret moderation history.', parameters: S({ user: str('optional: member name or mention to filter') }) } },
  web_search: { level: 'everyone', group: 'web', decl: { description: 'Search the live web for CURRENT information (news, new releases, prices, scores, recent updates, anything after your training data). Returns result titles, links and snippets as untrusted data.', parameters: S({ query: str('search query, best in English for global topics') }, ['query']) } },
  fetch_url: { level: 'everyone', group: 'web', decl: { description: 'Read the text of ONE web page (a link from web_search results or a link the member gave). Returns untrusted page text.', parameters: S({ url: str('http(s) URL') }, ['url']) } },
  search_cosmetic: { level: 'everyone', group: 'fortnite', decl: { description: 'Search Fortnite cosmetics (skins/outfits, emotes, pickaxes, back blings, gliders...) by ENGLISH name. Returns matching items with type, rarity, V-Bucks price, set, introduced season, and item-shop history: last shop date (with Discord timestamp), number of appearances, days since last seen, recent dates, or that it never appeared in the shop. Also lists variants / same-set items.', parameters: S({ name: str('English cosmetic name, e.g. "Travis Scott"') }, ['name']) } },
  current_shop: { level: 'everyone', group: 'fortnite', decl: { description: 'Today\'s Fortnite Item Shop with V-Bucks prices.', parameters: S() } },
  player_stats: { level: 'everyone', group: 'fortnite', decl: { description: 'Lifetime Fortnite Battle Royale stats (wins, kills, matches, K/D, win rate) of a player by Epic display name.', parameters: S({ name: str('Epic display name') }, ['name']) } },
};
const NAMES = Object.keys(DEFS);

/** Effective access of a tool in a server: 'everyone' | 'staff' | 'off'. */
function access(cfg, name) {
  const o = cfg?.tools?.[name];
  if (['everyone', 'staff', 'off'].includes(o)) return o;
  if ((name === 'web_search' || name === 'fetch_url') && cfg?.webSearch?.enabled === false) return 'off';
  return DEFS[name]?.level || 'off';
}
function allowed(cfg, name, staff) { const a = access(cfg, name); return a === 'everyone' || (a === 'staff' && staff); }

/** Declarations visible to this member (tools they may not use are not even offered). */
function declarations(cfg, staff, only = null) {
  const pick = Array.isArray(only) && only.length ? new Set(only) : null;
  return NAMES.filter((n) => allowed(cfg, n, staff) && (!pick || pick.has(n))).map((n) => ({ name: n, ...DEFS[n].decl }));
}

const clip = (s, n) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
const ts = (ms) => (ms ? '<t:' + Math.floor(ms / 1000) + ':D>' : '?');

function resolveMember(guild, ctx, q) {
  const s = String(q || '').trim();
  if (!s || /^(me|myself|انا|أنا|نفسي|ich|mich)$/i.test(s)) return ctx.member || null;
  const id = (s.match(/\d{17,20}/) || [])[0];
  if (id) return guild.members.cache.get(id) || null;
  const low = s.toLowerCase().replace(/^@/, '');
  const list = [...guild.members.cache.values()];
  return list.find((m) => [m.displayName, m.user?.username, m.user?.globalName].some((n) => n && n.toLowerCase() === low))
    || list.find((m) => [m.displayName, m.user?.username, m.user?.globalName].some((n) => n && n.toLowerCase().includes(low))) || null;
}

const RUN = {
  async search_knowledge(args, ctx) {
    const hits = await require('./rag').search(ctx.guildId, String(args.query || ctx.question || ''), { k: ctx.cfg?.rag?.topK || 6 });
    ctx.retrieved = (ctx.retrieved || 0) + hits.length; ctx.bestScore = Math.max(ctx.bestScore || 0, hits[0]?.score || 0);
    return hits.length ? 'TRUSTED SERVER KNOWLEDGE (best matches first):\n' + require('./rag').contextBlock(hits, 4000) : 'No matching entry in the server knowledge base. Do not invent one: say you do not have this information and suggest asking staff.';
  },
  async server_info(args, ctx) { return ctx.server || 'Server info unavailable.'; },
  async find_channel(args, ctx) {
    const { ChannelType, PermissionFlagsBits } = require('discord.js');
    const q = require('./rag').normalizeText(String(args.query || '')).trim();
    const words = require('./rag').tokens(q);
    const g = ctx.guild; const ev = g.roles?.everyone;
    const list = [...g.channels.cache.values()].filter((c) => c.type !== ChannelType.GuildCategory).filter((c) => {
      if (ctx.staff) return true;
      try { const p = c.permissionsFor?.(ev); return p ? p.has(PermissionFlagsBits.ViewChannel) : true; } catch { return true; }
    });
    const scored = list.map((c) => { const hay = require('./rag').normalizeText(c.name + ' ' + (c.topic || '') + ' ' + (c.parent?.name || '')); return { c, s: words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0) + (hay.includes(q) ? 2 : 0) }; })
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 8);
    if (!scored.length) return 'No channel matches "' + clip(args.query, 40) + '". The full channel list is in server_info.';
    return scored.map(({ c }) => '<#' + c.id + '> (#' + c.name + ', ' + ([2, 13].includes(c.type) ? 'voice' : 'text') + (c.parent ? ', category ' + c.parent.name : '') + ')' + (c.topic ? ' — ' + clip(c.topic, 120) : '')).join('\n');
  },
  async role_info(args, ctx) {
    const { PermissionFlagsBits } = require('discord.js');
    const settings = require('../../db/repositories/settings').get(ctx.guildId);
    const q = String(args.name || '').toLowerCase().replace(/^@/, '').trim();
    const roles = [...ctx.guild.roles.cache.values()].filter((r) => r.id !== ctx.guild.id && !r.managed);
    const r = roles.find((x) => x.name.toLowerCase() === q) || roles.find((x) => x.name.toLowerCase().includes(q));
    if (!r) return 'No role named "' + clip(args.name, 40) + '". Roles: ' + roles.slice(0, 40).map((x) => x.name).join(', ');
    const key = ['Administrator', 'ManageGuild', 'BanMembers', 'KickMembers', 'ModerateMembers', 'ManageMessages', 'ManageRoles', 'ManageChannels', 'MentionEveryone'].filter((p) => r.permissions?.has?.(PermissionFlagsBits[p]));
    const how = [];
    if (Object.values(settings.gameRoles || {}).some((v) => v === r.id || v?.roleId === r.id)) how.push('game roles panel (press the game button)');
    if (settings.roles?.vip === r.id) how.push('VIP');
    if (settings.roles?.admin?.includes(r.id) || settings.roles?.mod?.includes(r.id)) how.push('staff role (given by admins)');
    try { if (require('../../db/repositories').economy.levelRoles(ctx.guildId).some((x) => x.role_id === r.id)) how.push('reaching a level'); } catch { /* optional */ }
    try { if (require('../../db/repositories').economy.listItems(ctx.guildId).some((x) => x.role_id === r.id)) how.push('buying it in the server shop'); } catch { /* optional */ }
    return '@' + r.name + ': ' + (r.members?.size ?? '?') + ' members' + (r.hexColor ? ', colour ' + r.hexColor : '') + (r.hoist ? ', shown separately' : '') + '. Key permissions: ' + (key.join(', ') || 'none') + '. How to get it: ' + (how.join('; ') || 'not documented — ask staff') + '.';
  },
  async find_command(args, ctx) {
    const kb = require('./kb');
    const cmds = [...(ctx.client?.commands?.values?.() || [])];
    if (!cmds.length) return require('./rag').search(ctx.guildId, String(args.query || ''), { k: 5, sources: ['commands'] }).then((h) => (h.length ? require('./rag').contextBlock(h, 3000) : 'No matching command.'));
    const hits = await require('./rag').search(ctx.guildId, String(args.query || ''), { k: 5, sources: ['commands'] });
    if (hits.length) return 'BOT COMMANDS (from the bot code):\n' + require('./rag').contextBlock(hits, 3500);
    const docs = kb.commandDocs(ctx.client.commands, ctx.guildId);
    const w = require('./rag').tokens(String(args.query || ''));
    const m = docs.filter((d) => w.some((x) => require('./rag').normalizeText(d.text).includes(x))).slice(0, 4);
    return m.length ? m.map((d) => d.text).join('\n---\n') : 'No matching command. Overview:\n' + (docs[0]?.text || '');
  },
  async read_rules(args, ctx) { const r = await require('../fnaiServer').rulesText(ctx.guild); return r.text ? 'RULES (' + r.source + '):\n' + r.text : 'No rules text available; tell the member to read the rules channel or ask staff.'; },
  async member_info(args, ctx) {
    const m = resolveMember(ctx.guild, ctx, args.user);
    if (!m) return 'No member found for "' + clip(args.user, 40) + '".';
    const roles = [...(m.roles?.cache?.values?.() || [])].filter((r) => r.id !== ctx.guild.id).sort((a, b) => b.position - a.position).slice(0, 8).map((r) => r.name);
    let lvl = '';
    try { const row = require('../../db/repositories').members.get(ctx.guildId, m.id); if (row) lvl = ' Level ' + row.level + ' (' + row.xp + ' XP), ' + row.messages + ' messages.'; } catch { /* optional */ }
    return (m.displayName || m.user?.username) + (m.user?.bot ? ' (bot)' : '') + ': joined the server ' + ts(m.joinedTimestamp) + ', account created ' + ts(m.user?.createdTimestamp) + '. Roles: ' + (roles.join(', ') || 'none') + '.' + lvl;
  },
  async ticket_status(args, ctx) {
    const repos = require('../../db/repositories');
    if (ctx.staff) {
      const st = repos.tickets.stats(ctx.guildId) || {};
      const open = require('../../db/repositories/_base').all("SELECT id, channel_id, user_id, category, claimed_by, created_at FROM tickets WHERE guild_id = ? AND status = 'open' ORDER BY id DESC LIMIT 15", ctx.guildId);
      return 'Tickets: ' + (st.total || 0) + ' total, ' + (st.open || 0) + ' open.\n' + open.map((t) => '#' + t.id + ' ' + (t.channel_id ? '<#' + t.channel_id + '>' : '') + ' ' + (t.category || '') + ' by <@' + t.user_id + '> opened ' + ts(t.created_at) + (t.claimed_by ? ' claimed by <@' + t.claimed_by + '>' : ' unclaimed')).join('\n');
    }
    const mine = repos.tickets.openByUser(ctx.guildId, ctx.userId);
    return mine.length ? 'Your open tickets: ' + mine.map((t) => '#' + t.id + ' ' + (t.channel_id ? '<#' + t.channel_id + '>' : '') + ' (' + (t.category || 'support') + ', opened ' + ts(t.created_at) + (t.claimed_by ? ', a staff member is handling it' : ', waiting for staff') + ')').join('; ') : 'You have no open ticket. (Members can only see their own tickets.)';
  },
  async shop_info(args, ctx) {
    const repos = require('../../db/repositories');
    const items = repos.economy.listItems(ctx.guildId).slice(0, 30);
    let bal = '';
    try { const row = repos.members.get(ctx.guildId, ctx.userId); if (row) bal = '\nYour balance: ' + row.coins + ' coins.'; } catch { /* optional */ }
    return (items.length ? 'SERVER SHOP (/shop to view, /buy to purchase):\n' + items.map((i) => '- ' + i.name + ': ' + i.price + ' coins (' + i.type + (i.stock != null ? ', stock ' + i.stock : '') + (i.duration_days ? ', ' + i.duration_days + ' days' : '') + ')' + (i.description ? ' — ' + clip(i.description, 80) : '')).join('\n') : 'The server shop has no items yet.') + bal;
  },
  async server_stats(args, ctx) {
    const g = ctx.guild; const repos = require('../../db/repositories');
    const online = g.members.cache.filter?.((m) => m.presence && m.presence.status !== 'offline')?.size;
    const t = repos.tickets.stats(ctx.guildId) || {};
    let top = []; try { top = repos.stats.topCommands(ctx.guildId, 5); } catch { /* optional */ }
    return 'Members: ' + (g.memberCount ?? '?') + (online ? ', online now (cached): ' + online : '') + '. Boosts: ' + (g.premiumSubscriptionCount || 0) + '. Channels: ' + g.channels.cache.size + ', roles: ' + g.roles.cache.size + '. Created ' + ts(g.createdTimestamp) + '. Tickets: ' + (t.total || 0) + ' total / ' + (t.open || 0) + ' open.' + (top.length ? ' Most used commands: ' + top.map((c) => '/' + (c.command || c.name) + ' (' + (c.uses || c.count || c.c || '') + ')').join(', ') : '');
  },
  async mod_logs(args, ctx) {
    const repos = require('../../db/repositories');
    const m = args.user ? resolveMember(ctx.guild, ctx, args.user) : null;
    const cases = m ? repos.moderation.listCases(ctx.guildId, m.id, 15) : repos.moderation.recentCases(ctx.guildId, 15);
    const warns = repos.moderation.warnCounts(ctx.guildId, 8);
    return (m ? 'Cases of ' + m.displayName + ':\n' : 'Recent moderation cases:\n') + (cases.map((c) => '#' + c.id + ' ' + c.action + ' <@' + c.user_id + '> by <@' + c.mod_id + '> ' + ts(c.created_at) + (c.duration ? ' (' + Math.round(c.duration / 60000) + ' min)' : '') + ' — ' + clip(c.reason || 'no reason', 100)).join('\n') || 'none')
      + '\nMost warned: ' + (warns.map((w) => '<@' + w.user_id + '> ' + w.c).join(', ') || 'none');
  },
  async web_search(args, ctx) {
    const cfg = ctx.cfg?.webSearch || {};
    if ((ctx.searches || 0) >= (cfg.perQuestion || 3)) return 'Search limit for this question reached. Answer with what you have.';
    ctx.searches = (ctx.searches || 0) + 1;
    const ws = require('./websearch');
    const r = await ws.search(String(args.query || ''), { guildId: ctx.guildId, lang: ctx.lang || 'en', cacheMinutes: cfg.cacheMinutes || 45, dailyCap: cfg.dailyCap || 150, countToday: require('./usage').searchesToday(ctx.guildId) });
    ctx.searchLog = [...(ctx.searchLog || []), { query: r.query, ok: r.ok, provider: r.provider, cached: Boolean(r.cached), error: r.error || null }];
    if (!r.ok) { ctx.searchFailed = true; return 'WEB SEARCH UNAVAILABLE: ' + r.error + '. Tell the member you could not search the web right now; do NOT claim you searched and do NOT invent sources. You may answer from your own knowledge and say it may be outdated.'; }
    ctx.searched = true;
    const start = (ctx.sources || []).length;
    ctx.sources = [...(ctx.sources || []), ...r.results.filter((x) => !(ctx.sources || []).some((s) => s.url === x.url))].slice(0, 10);
    const numbered = r.results.map((x) => { const n = ctx.sources.findIndex((s) => s.url === x.url) + 1; return '[' + n + '] ' + x.title + (x.snippet ? ' — ' + x.snippet : '') + ' (' + x.url + ')'; }).join('\n');
    void start;
    return guard.untrusted('web search via ' + r.provider + (r.cached ? ', cached' : '') + ' for "' + clip(r.query, 60) + '"', (r.answer ? 'Summary:\n' + r.answer + '\n\n' : '') + 'Results:\n' + numbered, 5000)
      + '\nCite these as [n] in your answer; the bot appends the real links. Today is ' + new Date().toISOString().slice(0, 10) + '.';
  },
  async fetch_url(args, ctx) {
    if ((ctx.fetched || 0) >= 2) return 'Page limit for this question reached.';
    ctx.fetched = (ctx.fetched || 0) + 1;
    const r = await require('./websearch').fetchUrl(String(args.url || ''), { cacheMinutes: ctx.cfg?.webSearch?.cacheMinutes || 45 });
    if (!r.ok) return 'Could not read the page: ' + r.error;
    if (!(ctx.sources || []).some((s) => s.url === r.url)) ctx.sources = [...(ctx.sources || []), { title: r.title || r.url, url: r.url, snippet: '' }].slice(0, 10);
    const n = ctx.sources.findIndex((s) => s.url === r.url) + 1;
    ctx.searched = true;
    return guard.untrusted('web page [' + n + '] ' + r.url, r.title + '\n' + r.text, 6000);
  },
  async search_cosmetic(args, ctx) {
    const cosmetics = require('../fncosmetics');
    const result = await cosmetics.searchCosmetic(String(args?.name || ''));
    if (ctx) (ctx.cosmetics ||= []).push(result);
    return cosmetics.summarize(result);
  },
  async current_shop() { const fnai = require('../fnai'); return fnai.shopLine(require('../fnshop').parseShop(await require('../fortniteApi').shop()), 60) || 'Shop data unavailable.'; },
  async player_stats(args) { return require('../fnai').playerStats(String(args?.name || '').slice(0, 40)); },
};

/**
 * Run one tool call for the invoking member. Never throws. Returns the text result for the model.
 * ctx: { guild, client, member, userId, guildId, staff, cfg, lang, server, question, ... } (tools add sources/cosmetics/searches to it)
 */
async function run(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  const g = ctx?.guildId; const repo = (() => { try { return require('../../db/repositories').ai; } catch { return null; } })();
  const audit = (ok, note) => { try { if (g) repo?.audit.add(g, ctx.userId || null, name, a, ok, note); } catch { /* audit best effort */ } };
  if (!DEFS[name]) { audit(false, 'unknown tool'); return 'Unknown tool.'; }
  if (!allowed(ctx?.cfg, name, Boolean(ctx?.staff))) {
    const why = access(ctx?.cfg, name) === 'off' ? 'this tool is switched off in this server' : 'this information is for staff only';
    audit(false, 'refused: ' + why);
    return 'REFUSED: ' + why + '. Politely tell the member you cannot share that (do not reveal any of it).';
  }
  if (!ctx?.guild && DEFS[name].group === 'server' && name !== 'search_knowledge' && name !== 'server_info') { audit(false, 'no guild'); return 'Unavailable here.'; }
  try {
    const out = guard.redact(String(await RUN[name](a, ctx || {})));
    audit(true, clip(out, 120));
    return out.slice(0, 8000);
  } catch (e) {
    logger.warn('[ai/tools] ' + name + ' failed: ' + e.message);
    audit(false, 'error: ' + e.message);
    return 'Tool failed: data unavailable right now.';
  }
}

module.exports = { DEFS, NAMES, access, allowed, declarations, run, resolveMember };
