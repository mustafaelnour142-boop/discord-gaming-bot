'use strict';
/**
 * Web dashboard (Express). Reuses the bot's repositories/systems — no business logic
 * is duplicated here. Runs as its own process (PM2 app "discord-dashboard") sharing
 * the SQLite file; settings edits reach the bot live via PRAGMA data_version.
 */
const path = require('node:path');
const express = require('express');
const repo = require('../db/repositories');
const settings = require('../db/repositories/settings');
const i18n = require('../utils/i18n');
const games = require('../config/games');
const config = require('../config');
const defaults = require('../config/defaults');
const modules = require('../config/modules');
const rates = require('../systems/rates');
const { daysAgoKey } = require('../utils/time');
const { sessionMiddleware, csrfProtection, randomId, safeEqual } = require('./session');
const { canManage, isAdminOrOwner } = require('./discord');
const { buildSchema, validatePatch, applyEntries, validateValue, ValidationError } = require('./schema');
const pages = require('./pages');
const legal = require('./legal');
const { sanitizePrefs } = require('./prefs');

const SNOWFLAKE = /^\d{17,20}$/;
const GUILDS_TTL = 5 * 60_000;
const SHOP_TYPES = ['role', 'color', 'xpboost', 'vip', 'custom'];

class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * @param {object} opts
 * @param {object} opts.discord   client from ./discord.createDiscordClient (mockable)
 * @param {() => string|null} opts.publicUrl  current public base URL (e.g. tunnel URL)
 * @param {Map} [opts.commands]  loaded slash commands (for cooldown/permission editors)
 */
function createApp({ discord, publicUrl, commands = new Map(), logger = console, health = null, trustProxy = process.env.TRUST_PROXY || 'loopback' }) {
  const app = express();
  const commandList = [...commands.values()].map((c) => ({ name: c.data.name, description: c.data.description, category: c.category, permission: c.permission || 'everyone', cooldown: c.cooldown ?? config.defaultCooldown }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const commandNames = commandList.map((c) => c.name);
  const schema = buildSchema(commandNames);
  const baseUrl = () => (publicUrl() || '').replace(/\/+$/, '') || null;
  const redirectUri = () => (baseUrl() ? `${baseUrl()}/auth/callback` : null);
  const origin = () => { try { return baseUrl() ? new URL(baseUrl()).origin : null; } catch { return null; } };

  app.disable('x-powered-by');
  app.set('trust proxy', /^\d+$/.test(String(trustProxy)) ? Number(trustProxy) : trustProxy);
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://discord.com; object-src 'none'",
      'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Strict-Transport-Security': 'max-age=15552000',
    });
    next();
  });
  // Uptime/health endpoint for Render's health check and external pingers: public, so it
  // returns ONLY { ok } — bot/guild/db details live behind login at GET /api/health.
  app.get('/health', (req, res) => {
    let ok = true;
    try { if (health) ok = health().ok !== false; } catch { ok = false; }
    res.set('Cache-Control', 'no-store').status(ok ? 200 : 503).json({ ok });
  });
  app.use(sessionMiddleware({ secure: () => (baseUrl() || '').startsWith('https://') }));

  // simple per-client rate limit for the API
  const hits = new Map();
  setInterval(() => hits.clear(), 60_000).unref();
  app.use('/api', (req, res, next) => {
    const key = req.sessionId || req.ip;
    const n = (hits.get(key) || 0) + 1; hits.set(key, n);
    if (n > (req.method === 'GET' ? 240 : 60)) return res.status(429).json({ error: 'RATE_LIMIT', message: 'طلبات كثيرة، انتظر دقيقة.' });
    next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // Public legal pages (no login): required by Discord Developer Portal / bot listings.
  // Public server directory (ProBot-style): listed guilds, bumped first.
  app.get('/servers', (req, res) => {
    let rows = [];
    try { rows = require('../db/repositories/probot').listings(100); } catch { rows = []; }
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const cards = rows.map((r) => `<div class="card">${r.icon ? `<img src="${esc(r.icon)}" alt="">` : ''}<h3>${esc(r.name)}</h3><p>${esc(r.description || '')}</p><p>🗳️ ${r.votes} • 🚀 ${r.bumps} • 👥 ${r.members || 0}</p>${r.invite ? `<a href="${esc(r.invite)}">انضم للسيرفر</a>` : ''}</div>`).join('') || '<p>لسه ما في سيرفرات مدرجة.</p>';
    res.type('html').send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>دليل سيرفرات NEXORA</title><style>body{background:#0b0b14;color:#eee;font-family:system-ui;margin:0;padding:24px}h1{color:#a78bfa}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}.card{background:#171724;border:1px solid #2a2a3d;border-radius:16px;padding:16px}.card img{width:56px;height:56px;border-radius:50%}a{color:#a78bfa;font-weight:700}</style></head><body><h1>🌐 دليل سيرفرات NEXORA</h1><div class="grid">${cards}</div></body></html>`);
  });
  // Public guild site (ZMN parity): /g/<slug> when guildSite.enabled + slug set.
  app.get('/g/:slug', (req, res) => {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let found = null;
    try {
      const rows = require('../db/repositories/_base').all('SELECT guild_id, data FROM guild_settings');
      for (const r of rows) { const d = JSON.parse(r.data || '{}'); if (d.guildSite?.enabled !== false && d.guildSite?.slug === req.params.slug) { found = { id: r.guild_id, site: d.guildSite }; break; } }
    } catch { found = null; }
    if (!found) return res.status(404).type('html').send(pages.notFound());
    const dir = (() => { try { return require('../db/repositories/probot').listings(100).find((x) => x.guild_id === found.id); } catch { return null; } })();
    res.type('html').send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(dir?.name || 'سيرفر NEXORA')}</title><style>body{background:#0b0b14;color:#eee;font-family:system-ui;margin:0;padding:32px;text-align:center}h1{color:#a78bfa}img{width:96px;height:96px;border-radius:50%}a{color:#a78bfa;font-weight:700}</style></head><body>${dir?.icon ? `<img src="${esc(dir.icon)}" alt="">` : ''}<h1>${esc(dir?.name || 'سيرفر')}</h1><p>${esc(found.site.description || dir?.description || '')}</p><p>👥 ${dir?.members || 0} عضو</p>${dir?.invite ? `<a href="${esc(dir.invite)}">انضم للسيرفر</a>` : ''}<p><small>مدعوم بـ NEXORA</small></p></body></html>`);
  });
  app.get('/privacy', (req, res) => res.type('html').send(legal.privacyPage()));
  app.get('/terms', (req, res) => res.type('html').send(legal.termsPage()));

  // ---------------------------------------------------------------- auth
  app.get('/auth/login', (req, res) => {
    if (!discord.oauthConfigured()) return res.status(200).type('html').send(pages.notConfigured());
    if (!redirectUri()) return res.status(503).type('html').send(pages.message('⏳ الرابط العام غير جاهز', 'لم يتم تحديد رابط اللوحة بعد (DASHBOARD_URL). حاول بعد قليل.'));
    const s = req.ensureSession();
    s.oauthState = randomId(16);
    const next = typeof req.query.next === 'string' && /^\/[\w\-/#?=&.]*$/.test(req.query.next) && !req.query.next.startsWith('//') ? req.query.next : '/';
    s.returnTo = next;
    res.redirect(302, discord.authorizeUrl(redirectUri(), s.oauthState));
  });

  app.get('/auth/callback', wrap(async (req, res) => {
    if (!discord.oauthConfigured()) return res.status(200).type('html').send(pages.notConfigured());
    const { code, state, error } = req.query;
    if (error) return res.redirect(302, '/#/?login=cancelled');
    const s = req.session;
    if (!s?.oauthState || typeof state !== 'string' || !safeEqual(state, s.oauthState) || typeof code !== 'string') {
      return res.status(400).type('html').send(pages.message('⚠️ فشل تسجيل الدخول', 'انتهت صلاحية طلب الدخول أو أنه غير صالح. ارجع وحاول مرة أخرى.', '/auth/login'));
    }
    delete s.oauthState;
    let tokens;
    try { tokens = await discord.exchangeCode(code, redirectUri()); } catch (e) {
      logger.warn('[dashboard] oauth exchange failed:', e.message);
      return res.status(400).type('html').send(pages.message('⚠️ فشل تسجيل الدخول', 'لم يقبل ديسكورد رمز الدخول. تأكد أن رابط إعادة التوجيه مضاف في Developer Portal ثم حاول مجدداً.', '/auth/login'));
    }
    const [user, guilds] = await Promise.all([discord.userInfo(tokens.access_token), discord.userGuilds(tokens.access_token)]);
    const returnTo = s.returnTo || '/';
    const ns = req.regenerateSession();
    delete ns.returnTo;
    Object.assign(ns, {
      user: { id: user.id, username: user.username, globalName: user.global_name || null, avatar: user.avatar || null },
      accessToken: tokens.access_token, refreshToken: tokens.refresh_token, tokenExpires: Date.now() + (tokens.expires_in || 604800) * 1000,
      guilds: trimGuilds(guilds), guildsAt: Date.now(),
    });
    logger.info(`[dashboard] login ${user.username} (${user.id})`);
    res.redirect(302, returnTo);
  }));

  app.post('/auth/logout', csrfProtection({ allowedOrigin: origin }), wrap(async (req, res) => {
    if (req.session?.accessToken) await discord.revokeToken(req.session.accessToken);
    req.destroySession();
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- API
  app.use('/api/guilds/:guildId/backups/restore', express.json({ limit: '8mb' }));
  app.use('/api', express.json({ limit: '200kb' }));
  app.use('/api', csrfProtection({ allowedOrigin: origin }));

  app.get('/api/me', (req, res) => {
    const s = req.session;
    // Public marketing stat: how many servers use the bot (count only, no ids/names).
    let botGuilds = null;
    try { const g = health?.()?.bot?.guilds; if (Number.isFinite(g)) botGuilds = g; } catch { /* health unavailable */ }
    res.json({
      loginConfigured: discord.oauthConfigured(), publicUrl: baseUrl(), redirectUri: redirectUri(),
      authenticated: Boolean(s?.user), user: s?.user || null, csrf: s?.user ? s.csrf : null, inviteUrl: discord.inviteUrl(),
      botGuilds,
    });
  });

  app.get('/api/meta', (req, res) => {
    res.json({
      games: games.list().map((g) => ({ id: g.id, name: g.name.ar, emoji: g.emoji })),
      modules: modules.modules.map(({ id, path: p, emoji, name, desc }) => ({ id, path: p, emoji, name, desc })),
      commands: commandList,
      defaults: { xp: config.xp, economy: config.economy, vipTiers: config.vipTiers, settings: defaults },
      shopTypes: SHOP_TYPES,
      welcomeDesigns: require('../config/welcomeDesigns').publicList(),
      fortniteStats: Boolean(config.fortniteApiKey),
    });
  });

  const requireAuth = (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'AUTH', message: 'سجّل الدخول أولاً.' }));
  app.use('/api/guilds', requireAuth);
  app.get('/api/health', requireAuth, (req, res) => {
    let h = { ok: true };
    try { if (health) h = health(); } catch (e) { h = { ok: false, error: e.message }; }
    res.set('Cache-Control', 'no-store').status(h.ok === false ? 503 : 200).json(h);
  });

  // personal dashboard preferences of the signed-in user (theme, language…) — synced across devices
  app.get('/api/me/prefs', requireAuth, (req, res) => res.json({ prefs: repo.dashboard.getPrefs(req.session.user.id) }));
  app.put('/api/me/prefs', requireAuth, (req, res) => {
    const prefs = sanitizePrefs(req.body?.prefs);
    if (!prefs) throw new HttpError(400, 'VALIDATION', 'بيانات غير صالحة.');
    repo.dashboard.savePrefs(req.session.user.id, prefs);
    res.json({ ok: true, prefs });
  });

  /** Re-fetch the user's guild list (permissions) when stale; refreshes the OAuth token if needed. */
  async function userGuilds(req, force = false) {
    const s = req.session;
    if (!force && s.guilds && Date.now() - (s.guildsAt || 0) < GUILDS_TTL) return s.guilds;
    try {
      if (s.tokenExpires && s.tokenExpires < Date.now() + 60_000 && s.refreshToken) {
        const t = await discord.refreshToken(s.refreshToken);
        Object.assign(s, { accessToken: t.access_token, refreshToken: t.refresh_token, tokenExpires: Date.now() + (t.expires_in || 604800) * 1000 });
      }
      s.guilds = trimGuilds(await discord.userGuilds(s.accessToken)); s.guildsAt = Date.now();
    } catch (e) {
      if (e.status === 401) { req.destroySession(); throw new HttpError(401, 'AUTH', 'انتهت الجلسة، سجّل الدخول مجدداً.'); }
      if (!s.guilds) throw e; // keep cached list on transient errors
    }
    return s.guilds;
  }

  // Profile hub (ZMN-style): the signed-in member's real NEXORA data across
  // every guild the bot knows them in — XP/level, coins, rep, backgrounds,
  // battle cards, VIP, recent activity and the shop items of those guilds.
  app.get('/api/me/profile', requireAuth, wrap(async (req, res) => {
    const uid = req.session.user.id;
    const { levelFromXp } = require('../systems/leveling');
    const rows = repo.members.guildsOf(uid);
    const guilds = [];
    for (const m of rows) {
      const info = await discord.guild(m.guild_id).catch(() => null);
      const known = (req.session.guilds || []).find((g) => g.id === m.guild_id);
      const guildName = info?.name || known?.name || 'سيرفر غير متاح حالياً';
      const lv = levelFromXp(m.xp || 0);
      guilds.push({
        guildId: m.guild_id, name: guildName, icon: info?.icon || known?.icon || null,
        xp: m.xp || 0, level: lv.level, xpCurrent: lv.current, xpNeeded: lv.needed,
        coins: m.coins || 0, messages: m.messages || 0, voiceMinutes: m.voice_minutes || 0,
        wins: m.wins || 0, losses: m.losses || 0, draws: m.draws || 0,
        dailyStreak: m.daily_streak || 0, lastActive: m.last_active || null,
        vipTier: m.vip_tier || null, vipExpires: m.vip_expires || null,
        rankXp: repo.members.rankOf(m.guild_id, uid, 'xp'), rankCoins: repo.members.rankOf(m.guild_id, uid, 'coins'),
        rep: repo.probot.repOf(m.guild_id, uid),
        backgrounds: repo.probot.backgrounds(m.guild_id, uid),
        cards: repo.probot.cards(m.guild_id, uid),
        shop: repo.economy.listItems(m.guild_id).map((i) => ({ ...i, guildId: m.guild_id, guildName })),
      });
    }
    const sum = (k) => guilds.reduce((a, g) => a + (g[k] || 0), 0);
    const totalXp = sum('xp'); const lv = levelFromXp(totalXp);
    res.json({ profile: {
      totals: { xp: totalXp, level: lv.level, xpCurrent: lv.current, xpNeeded: lv.needed, coins: sum('coins'),
        messages: sum('messages'), voiceMinutes: sum('voiceMinutes'), wins: sum('wins'), rep: sum('rep'),
        backgrounds: guilds.reduce((a, g) => a + g.backgrounds.length, 0),
        cards: guilds.reduce((a, g) => a + g.cards.reduce((x, c) => x + (c.copies || 1), 0), 0),
        guilds: guilds.length, premium: guilds.some((g) => g.vipTier && (!g.vipExpires || g.vipExpires > Date.now())) },
      guilds,
      activity: repo.members.activityOf(uid, daysAgoKey(14)),
    } });
  }));

  app.get('/api/guilds', wrap(async (req, res) => {
    const list = await userGuilds(req, req.query.refresh === '1');
    const botIn = await discord.botGuildIds();
    res.json({
      guilds: (await Promise.all(list.filter(canManage).map(async (g) => { let members = g.members ?? null; if (members == null && botIn.has(g.id)) { try { members = (await discord.guild(g.id)).approximate_member_count ?? null; } catch { members = null; } } return { id: g.id, name: g.name, icon: g.icon, owner: g.owner, members, botIn: botIn.has(g.id), inviteUrl: discord.inviteUrl(g.id) }; }))
        ).sort((a, b) => Number(b.botIn) - Number(a.botIn) || a.name.localeCompare(b.name)),
    });
  }));

  // ---- per-guild permission check on EVERY guild route
  const guild = express.Router({ mergeParams: true });
  app.use('/api/guilds/:guildId', wrap(async (req, res, next) => {
    const id = req.params.guildId;
    if (!SNOWFLAKE.test(id)) throw new HttpError(400, 'BAD_ID', 'معرّف سيرفر غير صالح.');
    const entry = (await userGuilds(req)).find((g) => g.id === id);
    if (!entry || !canManage(entry)) throw new HttpError(403, 'FORBIDDEN', 'ليست لديك صلاحية "إدارة السيرفر" في هذا السيرفر.');
    if (!(await discord.botGuildIds()).has(id)) throw new HttpError(404, 'BOT_NOT_IN_GUILD', 'البوت غير موجود في هذا السيرفر.');
    req.guildId = id;
    req.guildEntry = entry;
    req.audit = (action, detail) => repo.dashboard.audit(id, req.session.user.id, req.session.user.globalName || req.session.user.username, action, detail);
    next();
  }), guild);

  // Sensitive operations (backups, reset, moderation data, AI config): guild owner / Administrator
  // only, re-verified against a FRESH guild list (bypasses the 5-minute cache) so a just-revoked
  // permission stops working immediately. Manage Server keeps ordinary settings.
  const requireAdmin = wrap(async (req, res, next) => {
    const entry = (await userGuilds(req, true)).find((g) => g.id === req.guildId);
    if (!entry || !isAdminOrOwner(entry)) throw new HttpError(403, 'ADMIN_ONLY', 'هذه العملية لمالك السيرفر أو من عنده صلاحية Administrator فقط.');
    req.guildEntry = entry;
    next();
  });

  const ctxFor = async (g) => ({ guildId: g, channels: await discord.channels(g), roles: await discord.roles(g), commandNames });
  const userName = async (g, uid) => {
    const m = await discord.member(g, uid).catch(() => null);
    return m ? { id: uid, name: m.nick || m.user?.global_name || m.user?.username || uid, avatar: m.user?.avatar ? `https://cdn.discordapp.com/avatars/${uid}/${m.user.avatar}.png?size=64` : null } : { id: uid, name: `مستخدم ${uid.slice(-4)}`, avatar: null };
  };
  const withNames = async (g, rows, key = 'user_id') => {
    const ids = [...new Set(rows.map((r) => r[key]).filter(Boolean))].slice(0, 50);
    const names = Object.fromEntries((await Promise.all(ids.map((id) => userName(g, id)))).map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, user: names[r[key]] || null }));
  };

  guild.get('/overview', wrap(async (req, res) => {
    const g = req.guildId;
    const info = await discord.guild(g);
    const s = settings.get(g);
    const since7 = daysAgoKey(7); const since30 = daysAgoKey(30);
    const act = repo.stats.activePlayers(g, since7) || {};
    res.json({
      guild: { id: info.id, name: info.name, icon: info.icon, members: info.approximate_member_count, online: info.approximate_presence_count, boosts: info.premium_subscription_count || 0 },
      activity: { activePlayers7d: act.c || 0, messages7d: act.msgs || 0, voiceMinutes7d: act.vm || 0 },
      topGames: repo.stats.gamesRanking(g, since30).map((r) => ({ ...r, name: games.displayName(r.game) })),
      leaderboard: await withNames(g, repo.members.top(g, 'xp', 10)),
      richest: await withNames(g, repo.members.top(g, 'coins', 5)),
      topActive: await withNames(g, repo.stats.topActive(g, since7, 5)),
      topCommands: repo.stats.topCommands(g, 8),
      tickets: repo.tickets.stats(g) || { total: 0, open: 0 },
      counts: { activeGiveaways: repo.giveaways.active(g).length, tournaments: repo.tournaments.list(g).length, clans: repo.clans.list(g).length, openReports: repo.moderation.listReports(g).length },
      modules: modules.modules.map((m) => ({ id: m.id, emoji: m.emoji, name: m.name, enabled: modules.isEnabled(s, m) })),
    });
  }));

  guild.get('/discord', wrap(async (req, res) => {
    const g = req.guildId;
    const [info, channels, roles] = await Promise.all([discord.guild(g), discord.channels(g), discord.roles(g)]);
    res.json({
      guild: { id: info.id, name: info.name, icon: info.icon },
      channels: channels.map(({ id, name, type, parent_id, position }) => ({ id, name, type, parent_id, position })).sort((a, b) => a.position - b.position),
      roles: roles.filter((r) => r.id !== g && !r.managed).map(({ id, name, color, position }) => ({ id, name, color, position })).sort((a, b) => b.position - a.position),
    });
  }));

  guild.get('/settings', (req, res) => res.json({ settings: settings.get(req.guildId), vipTiers: rates.vipTiers(req.guildId), xp: rates.xp(req.guildId), economy: rates.economy(req.guildId) }));

  // Per-unit dashboard access (ZMN parity): settings.dashboardAccess.units
  // maps a settings namespace (security, staff, adhkar…) to role ids allowed
  // to change it. Owner/Administrator always pass; units not listed keep the
  // ordinary Manage Server rule. The member's roles come from Discord.
  async function unitAccess(req, paths) {
    const units = settings.get(req.guildId).dashboardAccess?.units || {};
    const restricted = [...new Set(paths.map((p) => p.split('.')[0]).filter((u) => Array.isArray(units[u]) && units[u].length))];
    if (!restricted.length) return true;
    const entry = (await userGuilds(req, true)).find((x) => x.id === req.guildId);
    if (entry && isAdminOrOwner(entry)) return true;
    const member = await discord.member(req.guildId, req.session.user.id).catch(() => null);
    const roles = member?.roles || [];
    return restricted.every((u) => units[u].some((r) => roles.includes(r)));
  }

  guild.patch('/settings', wrap(async (req, res) => {
    const g = req.guildId;
    // AI-admin-assistant settings (aiAdmin.*) are admin-only, like the AI config
    // routes: owner/Administrator re-verified fresh. Ordinary settings keep
    // working with Manage Server, as before.
    const paths = req.body?.changes && typeof req.body.changes === 'object' ? Object.keys(req.body.changes) : [];
    if (paths.some((p) => p === 'aiAdmin' || p.startsWith('aiAdmin.'))) {
      const entry = (await userGuilds(req, true)).find((x) => x.id === g);
      if (!entry || !isAdminOrOwner(entry)) throw new HttpError(403, 'ADMIN_ONLY', 'إعدادات مساعد الإدارة لمالك السيرفر أو من عنده صلاحية Administrator فقط.');
      req.guildEntry = entry;
    }
    if (!(await unitAccess(req, paths))) throw new HttpError(403, 'UNIT_FORBIDDEN', 'ما عندكش صلاحية تعديل الوحدة دي في اللوحة.');
    const entries = validatePatch(req.body?.changes, schema, await ctxFor(g));
    const raw = applyEntries(settings.getRaw(g), entries, schema);
    settings.save(g, raw);
    req.audit('settings.update', entries.map(([p]) => p).join(', '));
    res.json({ ok: true, settings: settings.get(g) });
  }));

  guild.post('/settings/reset', requireAdmin, (req, res) => { settings.reset(req.guildId); req.audit('settings.reset'); res.json({ ok: true, settings: settings.get(req.guildId) }); });

  // ---- custom messages (feature 44)
  const messageKeys = new Set(i18n.keys());
  guild.get('/messages', (req, res) => {
    const custom = settings.getMessages(req.guildId);
    res.json({ messages: [...messageKeys].map((key) => ({ key, default: i18n.raw(null, key), custom: custom[key] ?? null })) });
  });
  guild.put('/messages', (req, res) => {
    const { key, value } = req.body || {};
    if (!messageKeys.has(key)) throw new HttpError(400, 'VALIDATION', 'مفتاح رسالة غير معروف.');
    if (typeof value !== 'string' || !value.trim() || value.length > 2000) throw new HttpError(400, 'VALIDATION', 'النص مطلوب (حتى 2000 حرف).');
    settings.setMessage(req.guildId, key, value);
    req.audit('messages.set', key);
    res.json({ ok: true });
  });
  guild.delete('/messages/:key', (req, res) => {
    if (!messageKeys.has(req.params.key)) throw new HttpError(400, 'VALIDATION', 'مفتاح رسالة غير معروف.');
    settings.resetMessage(req.guildId, req.params.key);
    req.audit('messages.reset', req.params.key);
    res.json({ ok: true });
  });

  // ---- level roles (feature 16)
  guild.get('/level-roles', (req, res) => res.json({ levelRoles: repo.economy.levelRoles(req.guildId) }));
  guild.post('/level-roles', wrap(async (req, res) => {
    const g = req.guildId; const ctx = await ctxFor(g);
    const level = validateValue('level', { type: 'int', min: 1, max: 500 }, req.body?.level, ctx);
    const roleId = validateValue('roleId', { type: 'role' }, req.body?.roleId, ctx);
    if (!roleId) throw new HttpError(400, 'VALIDATION', 'اختر رتبة.');
    repo.economy.setLevelRole(g, level, roleId);
    req.audit('levelRoles.set', `${level} → ${roleId}`);
    res.json({ ok: true, levelRoles: repo.economy.levelRoles(g) });
  }));
  guild.delete('/level-roles/:level', (req, res) => {
    repo.economy.removeLevelRole(req.guildId, Number(req.params.level));
    req.audit('levelRoles.remove', req.params.level);
    res.json({ ok: true, levelRoles: repo.economy.levelRoles(req.guildId) });
  });

  // ---- shop (feature 28)
  async function shopItem(g, body) {
    const ctx = await ctxFor(g);
    const b = body || {};
    const type = validateValue('type', { type: 'enum', values: SHOP_TYPES }, b.type, ctx);
    const item = {
      name: validateValue('name', { type: 'str', max: 60, min: 1, nullable: false }, b.name, ctx),
      description: validateValue('description', { type: 'str', max: 200, min: 0, nullable: true }, b.description, ctx),
      type,
      price: validateValue('price', { type: 'int', min: 0, max: 100_000_000 }, b.price, ctx),
      roleId: type === 'role' ? validateValue('roleId', { type: 'role' }, b.roleId, ctx) : null,
      color: type === 'color' ? String(b.color || '').replace('#', '') : null,
      durationDays: validateValue('durationDays', { type: 'int', min: 1, max: 3650, nullable: true }, b.durationDays, ctx),
      stock: validateValue('stock', { type: 'int', min: 0, max: 1_000_000, nullable: true }, b.stock, ctx),
      data: type === 'vip' ? { tier: validateValue('tier', { type: 'enum', values: Object.keys(config.vipTiers) }, b.tier, ctx) } : {},
    };
    if (type === 'role' && !item.roleId) throw new ValidationError('roleId', 'اختر الرتبة التي تُباع.');
    if (type === 'color' && !/^[0-9a-f]{6}$/i.test(item.color)) throw new ValidationError('color', 'اللون يجب أن يكون HEX مثل ff0055.');
    return item;
  }
  guild.get('/shop', (req, res) => res.json({ items: repo.economy.listItems(req.guildId) }));
  guild.post('/shop', wrap(async (req, res) => {
    const item = await shopItem(req.guildId, req.body);
    const id = repo.economy.addItem(req.guildId, item);
    req.audit('shop.add', `#${id} ${item.name}`);
    res.json({ ok: true, id: Number(id), items: repo.economy.listItems(req.guildId) });
  }));
  guild.put('/shop/:id', wrap(async (req, res) => {
    const item = await shopItem(req.guildId, req.body);
    if (!repo.economy.updateItem(req.guildId, Number(req.params.id), item)) throw new HttpError(404, 'NOT_FOUND', 'العنصر غير موجود.');
    req.audit('shop.update', `#${req.params.id} ${item.name}`);
    res.json({ ok: true, items: repo.economy.listItems(req.guildId) });
  }));
  guild.delete('/shop/:id', (req, res) => {
    if (!repo.economy.removeItem(req.guildId, Number(req.params.id))) throw new HttpError(404, 'NOT_FOUND', 'العنصر غير موجود.');
    req.audit('shop.remove', `#${req.params.id}`);
    res.json({ ok: true, items: repo.economy.listItems(req.guildId) });
  });

  // ---- moderation
  guild.get('/moderation', requireAdmin, wrap(async (req, res) => {
    const g = req.guildId;
    res.json({
      warns: await withNames(g, repo.moderation.recentWarns(g, 50)),
      topWarned: await withNames(g, repo.moderation.warnCounts(g, 10)),
      cases: await withNames(g, repo.moderation.recentCases(g, 30)),
      reports: await withNames(g, repo.moderation.listReports(g), 'target_id'),
    });
  }));
  guild.delete('/warns/:id', requireAdmin, (req, res) => {
    if (!repo.moderation.removeWarn(req.guildId, Number(req.params.id))) throw new HttpError(404, 'NOT_FOUND', 'التحذير غير موجود.');
    req.audit('warns.remove', `#${req.params.id}`);
    res.json({ ok: true });
  });

  // ---- tickets / activities / logs
  guild.get('/tickets', (req, res) => res.json({ stats: repo.tickets.stats(req.guildId) || { total: 0, open: 0 } }));
  guild.get('/activities', (req, res) => {
    const g = req.guildId;
    res.json({
      tournaments: repo.tournaments.list(g).slice(0, 20).map((t) => ({ ...t, players: repo.tournaments.participants(t.id).length, game: games.displayName(t.game) })),
      giveaways: repo.giveaways.recent(g, 20),
      polls: repo.polls.recent(g, 20).map((p) => ({ ...p, tally: repo.polls.tally(p.id) })),
      events: repo.events.list(g).map((e) => ({ ...e, participants: repo.events.participants(e.id).length, game: e.game ? games.displayName(e.game) : null })),
      clans: repo.clans.list(g).slice(0, 20),
    });
  });
  guild.get('/logs', requireAdmin, wrap(async (req, res) => {
    const g = req.guildId;
    res.json({ audit: repo.dashboard.auditLog(g, 60), cases: await withNames(g, repo.moderation.recentCases(g, 30)) });
  }));

  // ---- backups (feature 40)
  guild.get('/backups', requireAdmin, (req, res) => res.json({ backups: repo.backup.list(req.guildId) }));
  guild.post('/backups', requireAdmin, wrap(async (req, res) => {
    const { jsonFile } = await repo.backup.createBackup(req.guildId, req.session.user.id);
    req.audit('backup.create', path.basename(jsonFile));
    res.json({ ok: true, backups: repo.backup.list(req.guildId) });
  }));
  const findBackup = (g, id) => repo.backup.list(g).find((b) => b.id === Number(id));
  guild.get('/backups/:id/download', requireAdmin, (req, res) => {
    const b = findBackup(req.guildId, req.params.id);
    const data = b && repo.backup.readFile(b.file);
    if (!data || data.guildId !== req.guildId) throw new HttpError(404, 'NOT_FOUND', 'النسخة غير موجودة.');
    res.set('Content-Disposition', `attachment; filename="${path.basename(b.file)}"`).type('application/json').send(JSON.stringify(data, null, 2));
  });
  guild.post('/backups/restore', requireAdmin, (req, res) => {
    const g = req.guildId; const b = req.body || {};
    let data = b.data;
    if (b.backupId != null) { const row = findBackup(g, b.backupId); data = row && repo.backup.readFile(row.file); }
    if (!data) throw new HttpError(404, 'NOT_FOUND', 'النسخة غير موجودة.');
    if (!repo.backup.validate(data)) throw new HttpError(400, 'VALIDATION', 'ملف النسخة غير صالح.');
    if (data.guildId !== g) throw new HttpError(400, 'VALIDATION', 'هذه النسخة لسيرفر آخر.');
    const n = repo.backup.importGuild(g, data, { settingsOnly: Boolean(b.settingsOnly) });
    req.audit('backup.restore', `${b.backupId ? `#${b.backupId}` : 'upload'}${b.settingsOnly ? ' (settings only)' : ''}`);
    res.json({ ok: true, tables: n });
  });

  // ---- ZMN parity: embed builder, analytics, applications, staff/attendance views
  guild.get('/embeds', (req, res) => res.json({ embeds: require('../systems/communityPlus').listEmbeds(req.guildId) }));
  guild.post('/embeds', wrap(async (req, res) => {
    const cp = require('../systems/communityPlus');
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, 'VALIDATION', 'اسم الإمبد مطلوب.');
    const data = cp.buildEmbedData(req.body?.data || {});
    cp.saveEmbed(req.guildId, name, data);
    req.audit('embed.save', name);
    res.json({ ok: true, embeds: cp.listEmbeds(req.guildId) });
  }));
  guild.delete('/embeds/:name', (req, res) => {
    require('../systems/communityPlus').deleteEmbed(req.guildId, req.params.name);
    req.audit('embed.delete', req.params.name);
    res.json({ ok: true });
  });
  guild.get('/analytics', wrap(async (req, res) => {
    const info = await discord.guild(req.guildId);
    res.json({ analytics: require('../systems/communityPlus').guildAnalytics({ id: req.guildId, memberCount: info?.approximate_member_count || 0 }) });
  }));
  guild.get('/applications', requireAdmin, wrap(async (req, res) => {
    res.json({ applications: await withNames(req.guildId, require('../systems/staff').listApplications(req.guildId, 'all', 50)) });
  }));
  guild.get('/staff', requireAdmin, wrap(async (req, res) => {
    const staff = require('../systems/staff');
    res.json({ attendance: staff.shiftReport(req.guildId, 30), applications: staff.listApplications(req.guildId, 'all', 20) });
  }));

  // ---------------------------------------------------------------- AI Intelligence page
  require('./aiRoutes').mountAi(guild, { wrap, HttpError, requireAdmin });

  app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND', message: 'غير موجود.' }));

  // ---------------------------------------------------------------- static SPA
  app.use(express.static(path.join(__dirname, 'public'), {
    index: 'index.html', maxAge: '5m',
    setHeaders: (res, file) => {
      const name = path.basename(file);
      if (name === 'sw.js') res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
      else if (['app.css','app.js','i18n.js','boot.js'].includes(name)) res.set('Cache-Control', 'no-cache');
      else if (name === 'index.html' || name === 'offline.html' || name === 'manifest.webmanifest') res.set('Cache-Control', 'no-cache');
      else if (file.includes(`${path.sep}fonts${path.sep}`) || file.includes(`${path.sep}icons${path.sep}`)) res.set('Cache-Control', 'public, max-age=604800');
    },
  }));
  app.get('/login-not-configured', (req, res) => res.type('html').send(pages.notConfigured()));
  app.get('/logout', (req, res) => res.redirect(302, '/#/logout'));
  // common alias people type/share: the SPA lives at /, so /dashboard goes there
  app.get(['/dashboard', '/dashboard/'], (req, res) => res.redirect(302, '/'));
  // friendly 404 page for unknown routes (API 404s stay JSON above)
  app.use((req, res, next) => (req.method === 'GET' || req.method === 'HEAD' ? res.status(404).type('html').send(pages.notFound()) : next()));

  // ---------------------------------------------------------------- errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ValidationError) return res.status(400).json({ error: 'VALIDATION', path: err.path, message: err.message });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, message: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'TOO_LARGE', message: 'الملف كبير جداً.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'BAD_JSON', message: 'بيانات غير صالحة.' });
    if (err.status && String(err.message).startsWith('Discord API')) { logger.warn('[dashboard]', err.message); return res.status(502).json({ error: 'DISCORD', message: 'تعذّر الاتصال بديسكورد، حاول بعد قليل.' }); }
    logger.error('[dashboard] error', err);
    res.status(500).json({ error: 'INTERNAL', message: 'حدث خطأ غير متوقع.' });
  });
  return app;
}

function trimGuilds(list = []) { return list.map(({ id, name, icon, owner, permissions, approximate_member_count }) => ({ id, name, icon, owner: Boolean(owner), permissions: String(permissions ?? '0'), members: approximate_member_count ?? null })); }

module.exports = { createApp, HttpError };
