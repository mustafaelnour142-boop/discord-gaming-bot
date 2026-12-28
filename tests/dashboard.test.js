'use strict';
/* Web dashboard: auth guard, OAuth flow, per-guild permission checks, CSRF, settings save, CRUD. No network. */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.sqlite');
process.env.BACKUP_DIR = path.join(tmp, 'backups');
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');
const db = require('../src/db');
db.init(process.env.DATABASE_PATH);
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const { createApp } = require('../src/dashboard/app');
const { canManage, isAdminOrOwner, createDiscordClient, BOT_PERMISSIONS } = require('../src/dashboard/discord');
const { loadCommands } = require('../src/handlers/loader');

const PUBLIC = 'https://dash.example.com';
const G_OK = '100000000000000001';       // user is admin, bot is in
const G_NOPERM = '100000000000000002';   // user has no manage permission
const G_NOBOT = '100000000000000003';    // user admin, bot not in
const TEXT = '200000000000000001'; const VOICE = '200000000000000002'; const CAT = '200000000000000003';
const ROLE = '300000000000000001'; const MANAGED = '300000000000000002';

function fakeDiscord({ configured = true, manageOnly = false } = {}) {
  const calls = [];
  return {
    calls,
    oauthConfigured: () => configured,
    authorizeUrl: (redirect, state) => `https://discord.com/oauth2/authorize?redirect_uri=${encodeURIComponent(redirect)}&state=${state}`,
    inviteUrl: (g) => `https://discord.com/oauth2/authorize?client_id=x${g ? `&guild_id=${g}` : ''}`,
    exchangeCode: async (code, redirect) => { calls.push(['exchange', code, redirect]); if (code !== 'good') { const e = new Error('Discord API 400'); e.status = 400; throw e; } return { access_token: 'at', refresh_token: 'rt', expires_in: 604800 }; },
    refreshToken: async () => ({ access_token: 'at2', refresh_token: 'rt2', expires_in: 604800 }),
    revokeToken: async () => null,
    userInfo: async () => ({ id: '400000000000000001', username: 'musafa', global_name: 'Musafa', avatar: null }),
    userGuilds: async () => [
      { id: G_OK, name: 'Gaming', icon: null, owner: false, permissions: manageOnly ? '32' : '8' },
      { id: G_NOPERM, name: 'Other', icon: null, owner: false, permissions: '1024' },
      { id: G_NOBOT, name: 'NoBot', icon: null, owner: true, permissions: '0' },
    ],
    botGuildIds: async () => new Set([G_OK, G_NOPERM]),
    guild: async (id) => ({ id, name: 'Gaming', icon: null, approximate_member_count: 42, approximate_presence_count: 7 }),
    channels: async () => [{ id: TEXT, name: 'general', type: 0, position: 1, parent_id: CAT }, { id: VOICE, name: 'Voice', type: 2, position: 2 }, { id: CAT, name: 'Cat', type: 4, position: 0 }],
    roles: async (g) => [{ id: g, name: '@everyone', position: 0 }, { id: ROLE, name: 'Fortnite', color: 0, position: 2 }, { id: MANAGED, name: 'Bot', managed: true, position: 3 }],
    member: async (g, uid) => ({ user: { id: uid, username: `u${uid.slice(-2)}` } }),
  };
}

const servers = [];
async function start(opts) {
  const discord = fakeDiscord(opts);
  const app = createApp({ discord, publicUrl: () => PUBLIC, commands: loadCommands(), logger: { info() {}, warn() {}, error() {} } });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r)); servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const req = async (method, p, { body, csrf, origin, headers = {} } = {}) => {
    const h = { ...headers }; if (cookie) h.Cookie = cookie; if (body !== undefined) h['Content-Type'] = 'application/json';
    if (csrf) h['X-CSRF-Token'] = csrf; if (origin) h.Origin = origin;
    const res = await fetch(base + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = res.headers.get('set-cookie'); if (sc) { const m = sc.match(/gbd_sid=([^;]*)/); if (m) cookie = m[1] ? `gbd_sid=${m[1]}` : ''; }
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  /** Run the OAuth flow end-to-end with the fake Discord; returns csrf token. */
  const login = async () => {
    const r = await req('GET', '/auth/login');
    const state = new URL(r.headers.get('location')).searchParams.get('state');
    const cb = await req('GET', `/auth/callback?code=good&state=${state}`);
    assert.strictEqual(cb.status, 302);
    return (await req('GET', '/api/me')).json.csrf;
  };
  return { req, login, discord, base };
}
test.after(() => { for (const s of servers) s.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('canManage: owner, Administrator or Manage Server only', () => {
  assert.ok(canManage({ owner: true, permissions: '0' }));
  assert.ok(canManage({ permissions: '8' }));
  assert.ok(canManage({ permissions: String(0x20) }));
  assert.ok(!canManage({ permissions: '1024' }));
  assert.ok(!canManage(null));
});

test('login not configured: friendly Arabic page instead of crashing', async () => {
  const { req } = await start({ configured: false });
  const me = await req('GET', '/api/me');
  assert.strictEqual(me.json.loginConfigured, false);
  assert.strictEqual(me.json.authenticated, false);
  const page = await req('GET', '/auth/login');
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /تسجيل الدخول غير مُعدّ/);
  assert.match(page.text, /dir="rtl"/);
  const home = await req('GET', '/');
  assert.strictEqual(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

test('auth guard: API requires login', async () => {
  const { req } = await start();
  assert.strictEqual((await req('GET', '/api/guilds')).status, 401);
  assert.strictEqual((await req('GET', `/api/guilds/${G_OK}/settings`)).status, 401);
  assert.strictEqual((await req('PATCH', `/api/guilds/${G_OK}/settings`, { body: { changes: { theme: 'light' } } })).status, 403, 'unsafe method without session → CSRF reject');
});

test('OAuth login: redirect to Discord with state + exact redirect URI; bad state/code rejected', async () => {
  const { req, discord } = await start();
  const r = await req('GET', '/auth/login');
  assert.strictEqual(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.strictEqual(loc.origin + loc.pathname, 'https://discord.com/oauth2/authorize');
  assert.strictEqual(loc.searchParams.get('redirect_uri'), `${PUBLIC}/auth/callback`);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.match(r.headers.get('set-cookie'), /Secure/);
  const state = loc.searchParams.get('state');
  assert.strictEqual((await req('GET', '/auth/callback?code=good&state=WRONG')).status, 400, 'state mismatch');
  assert.strictEqual((await req('GET', `/auth/callback?code=bad&state=${state}`)).status, 400, 'state was consumed / bad code');
  const r2 = await req('GET', '/auth/login');
  const st2 = new URL(r2.headers.get('location')).searchParams.get('state');
  const bad = await req('GET', `/auth/callback?code=bad&state=${st2}`);
  assert.strictEqual(bad.status, 400);
  assert.ok(discord.calls.some((c) => c[0] === 'exchange' && c[2] === `${PUBLIC}/auth/callback`));
});

test('guild list: only manageable guilds, with bot flag and invite link', async () => {
  const { req, login } = await start();
  await login();
  const me = await req('GET', '/api/me');
  assert.strictEqual(me.json.user.username, 'musafa');
  const { guilds } = (await req('GET', '/api/guilds')).json;
  assert.deepStrictEqual(guilds.map((g) => g.id).sort(), [G_OK, G_NOBOT].sort());
  assert.strictEqual(guilds.find((g) => g.id === G_OK).botIn, true);
  assert.strictEqual(guilds.find((g) => g.id === G_NOBOT).botIn, false);
  assert.match(guilds.find((g) => g.id === G_NOBOT).inviteUrl, new RegExp(G_NOBOT));
});

test('per-guild permission check on every guild route', async () => {
  const { req, login } = await start();
  await login();
  for (const p of ['settings', 'overview', 'discord', 'moderation', 'shop', 'backups', 'logs', 'messages', 'activities']) {
    assert.strictEqual((await req('GET', `/api/guilds/${G_NOPERM}/${p}`)).status, 403, `${p} without Manage Server`);
    assert.strictEqual((await req('GET', `/api/guilds/${G_NOBOT}/${p}`)).status, 404, `${p} bot not in guild`);
    assert.strictEqual((await req('GET', `/api/guilds/${G_OK}/${p}`)).status, 200, `${p} allowed`);
  }
  assert.strictEqual((await req('GET', '/api/guilds/123/settings')).status, 400, 'bad id');
});

test('settings save: CSRF + origin required, validated against real channels/roles, applied to the bot settings', async () => {
  const { req, login } = await start();
  const csrf = await login();
  const url = `/api/guilds/${G_OK}/settings`;
  const changes = { theme: 'light', 'channels.welcome': TEXT, 'tempVoice.hubChannel': VOICE, 'categories.tickets': CAT, 'gameRoles.fortnite': ROLE, 'automod.bannedWords': ['كلمة', ' كلمة ', 'bad'], 'automod.allowedDomains': ['https://YouTube.com/x'], 'fun.enabled': false, 'rates.daily': 500, 'vipTiers.gold.price': 9999, 'cooldowns.ping': 10, 'permissions.fun': 'mod', disabledCommands: ['fun'] };
  assert.strictEqual((await req('PATCH', url, { body: { changes } })).status, 403, 'missing CSRF');
  assert.strictEqual((await req('PATCH', url, { body: { changes }, csrf: 'nope' })).status, 403, 'wrong CSRF');
  assert.strictEqual((await req('PATCH', url, { body: { changes }, csrf, origin: 'https://evil.example' })).status, 403, 'cross-origin');
  const ok = await req('PATCH', url, { body: { changes }, csrf, origin: PUBLIC });
  assert.strictEqual(ok.status, 200, ok.text);
  const s = settings.get(G_OK);
  assert.strictEqual(s.theme, 'light');
  assert.strictEqual(s.channels.welcome, TEXT);
  assert.strictEqual(s.gameRoles.fortnite, ROLE);
  assert.deepStrictEqual(s.automod.bannedWords, ['كلمة', 'bad']);
  assert.deepStrictEqual(s.automod.allowedDomains, ['youtube.com']);
  assert.strictEqual(s.fun.enabled, false);
  assert.strictEqual(require('../src/systems/rates').economy(G_OK).dailyAmount, 500);
  assert.strictEqual(require('../src/systems/rates').vipTiers(G_OK).gold.price, 9999);
  assert.strictEqual(s.cooldowns.ping, 10);
  // null on an override = back to default
  await req('PATCH', url, { body: { changes: { 'rates.daily': null } }, csrf });
  assert.strictEqual(settings.get(G_OK).rates.daily, undefined);

  const bad = async (c, why) => { const r = await req('PATCH', url, { body: { changes: c }, csrf }); assert.strictEqual(r.status, 400, why); return r.json; };
  assert.strictEqual((await bad({ 'channels.welcome': '999999999999999999' }, 'unknown channel')).path, 'channels.welcome');
  await bad({ 'channels.welcome': VOICE }, 'wrong channel type');
  await bad({ 'tempVoice.hubChannel': TEXT }, 'hub must be voice');
  await bad({ 'roles.vip': MANAGED }, 'managed role');
  await bad({ 'roles.vip': G_OK }, '@everyone');
  await bad({ 'automod.spamMessages': 999 }, 'out of range');
  await bad({ 'automod.antiLinks': 'yes' }, 'not boolean');
  await bad({ 'welcome.image': 'javascript:alert(1)' }, 'non-https url');
  await bad({ 'automod.allowedDomains': ['not a domain'] }, 'bad domain');
  await bad({ disabledCommands: ['config'] }, 'cannot disable /config');
  await bad({ '__proto__.polluted': true }, 'unknown path');
  await bad({ 'channels.welcome.x': TEXT }, 'unknown nested path');
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(settings.get(G_OK).channels.welcome, TEXT, 'failed patch changed nothing');
  // audit log recorded
  assert.ok(repo.dashboard.auditLog(G_OK).some((a) => a.action === 'settings.update'));
});

test('dashboard edits reach the bot process live (cross-connection cache invalidation)', () => {
  const g = '100000000000000009';
  assert.strictEqual(settings.get(g).theme, 'dark'); // cached in "bot"
  if (db.info().replica) {
    // Remote (Turso) mode: another writer goes through its own embedded replica; we see it after a sync.
    const { open } = require('../src/db/driver');
    const other = open(path.join(tmp, 'other-replica.db')).conn;
    other.prepare('INSERT INTO guild_settings (guild_id, data, updated_at) VALUES (?, ?, ?)').run(g, JSON.stringify({ theme: 'light' }), Date.now());
    other.close();
    assert.ok(db.sync());
  } else {
    const other = new Database(process.env.DATABASE_PATH); // simulates the dashboard process
    other.prepare('INSERT INTO guild_settings (guild_id, data, updated_at) VALUES (?, ?, ?)').run(g, JSON.stringify({ theme: 'light' }), Date.now());
    other.close();
  }
  assert.strictEqual(settings.get(g).theme, 'light');
});

test('messages, level roles, shop CRUD, warns, backups', async () => {
  const { req, login } = await start();
  const csrf = await login();
  const G = `/api/guilds/${G_OK}`;
  // custom messages (feature 44)
  assert.strictEqual((await req('PUT', `${G}/messages`, { body: { key: 'welcome.title', value: 'هلا {user}' }, csrf })).status, 200);
  assert.strictEqual(require('../src/utils/i18n').t(G_OK, 'welcome.title', { user: 'X' }), 'هلا X');
  assert.strictEqual((await req('PUT', `${G}/messages`, { body: { key: 'nope.key', value: 'x' }, csrf })).status, 400);
  const list = (await req('GET', `${G}/messages`)).json.messages;
  assert.strictEqual(list.find((m) => m.key === 'welcome.title').custom, 'هلا {user}');
  assert.strictEqual((await req('DELETE', `${G}/messages/welcome.title`, { csrf })).status, 200);
  // level roles
  assert.strictEqual((await req('POST', `${G}/level-roles`, { body: { level: 10, roleId: ROLE }, csrf })).json.levelRoles[0].role_id, ROLE);
  assert.strictEqual((await req('POST', `${G}/level-roles`, { body: { level: 10, roleId: MANAGED }, csrf })).status, 400);
  assert.strictEqual((await req('DELETE', `${G}/level-roles/10`, { csrf })).json.levelRoles.length, 0);
  // shop
  const add = await req('POST', `${G}/shop`, { body: { name: 'لون ذهبي', type: 'color', color: '#ffd700', price: 500 }, csrf });
  assert.strictEqual(add.status, 200, add.text);
  const id = add.json.id;
  assert.strictEqual((await req('PUT', `${G}/shop/${id}`, { body: { name: 'VIP شهر', type: 'vip', tier: 'gold', price: 9000, durationDays: 30 }, csrf })).json.items[0].type, 'vip');
  assert.strictEqual((await req('POST', `${G}/shop`, { body: { name: 'x', type: 'role', price: 1 }, csrf })).status, 400, 'role item needs a role');
  assert.strictEqual((await req('POST', `${G}/shop`, { body: { name: 'x', type: 'color', color: 'zzz', price: 1 }, csrf })).status, 400);
  assert.strictEqual((await req('DELETE', `${G}/shop/${id}`, { csrf })).status, 200);
  assert.strictEqual((await req('DELETE', `${G}/shop/${id}`, { csrf })).status, 404);
  // warns: cannot delete another guild's warn
  const wOther = repo.moderation.addWarn(G_NOPERM, '1', '2', 'x');
  assert.strictEqual((await req('DELETE', `${G}/warns/${wOther}`, { csrf })).status, 404);
  const wMine = repo.moderation.addWarn(G_OK, '1', '2', 'spam');
  assert.strictEqual((await req('GET', `${G}/moderation`)).json.warns[0].reason, 'spam');
  assert.strictEqual((await req('DELETE', `${G}/warns/${wMine}`, { csrf })).status, 200);
  // backups: create → download → restore; foreign backup rejected
  assert.strictEqual((await req('POST', `${G}/backups`, { body: {}, csrf })).status, 200);
  const b = (await req('GET', `${G}/backups`)).json.backups[0];
  const dl = await req('GET', `${G}/backups/${b.id}/download`);
  assert.strictEqual(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /attachment/);
  assert.strictEqual(dl.json.guildId, G_OK);
  assert.strictEqual((await req('POST', `${G}/backups/restore`, { body: { backupId: b.id, settingsOnly: true }, csrf })).status, 200);
  assert.strictEqual((await req('POST', `${G}/backups/restore`, { body: { data: { ...dl.json, guildId: G_NOPERM } }, csrf })).status, 400, 'other guild backup');
  assert.strictEqual((await req('POST', `${G}/backups/restore`, { body: { data: { hello: 1 } }, csrf })).status, 400, 'invalid file');
  // overview works with data
  const o = (await req('GET', `${G}/overview`)).json;
  assert.strictEqual(o.guild.members, 42);
  assert.ok(Array.isArray(o.modules) && o.modules.length > 10);
  // logout
  assert.strictEqual((await req('POST', '/auth/logout', { body: {}, csrf })).status, 200);
  assert.strictEqual((await req('GET', '/api/guilds')).status, 401);
});


// ---------------------------------------------------------------- redesigned web app (PWA shell, prefs, i18n, 404)
test('personal preferences: login + CSRF required, whitelisted keys only, stored per user', async () => {
  const { req, login } = await start();
  assert.strictEqual((await req('GET', '/api/me/prefs')).status, 401);
  const csrf = await login();
  assert.deepStrictEqual((await req('GET', '/api/me/prefs')).json, { prefs: null });
  const body = { prefs: { theme: 'light', lang: 'de', accent: '#10b981', compact: true, navClosed: ['setup', 'setup', 'evil'], defaultPage: 'economy', evil: '<script>', toasts: 'yes', updatedAt: 123 } };
  assert.strictEqual((await req('PUT', '/api/me/prefs', { body })).status, 403, 'missing CSRF');
  assert.strictEqual((await req('PUT', '/api/me/prefs', { body, csrf, origin: 'https://evil.example' })).status, 403, 'cross-origin');
  const ok = await req('PUT', '/api/me/prefs', { body, csrf, origin: PUBLIC });
  assert.strictEqual(ok.status, 200, ok.text);
  assert.deepStrictEqual(ok.json.prefs, { theme: 'light', accent: '#10b981', lang: 'de', defaultPage: 'economy', updatedAt: 123, compact: true });
  body.prefs.navClosed = ['setup', 'data'];
  assert.deepStrictEqual((await req('PUT', '/api/me/prefs', { body, csrf, origin: PUBLIC })).json.prefs.navClosed, ['setup', 'data']);
  assert.strictEqual((await req('GET', '/api/me/prefs')).json.prefs.lang, 'de');
  assert.strictEqual((await req('PUT', '/api/me/prefs', { body: { prefs: [1, 2] }, csrf, origin: PUBLIC })).status, 400);
});

test('web app shell: PWA files, cache headers, friendly 404 and logout shortcut', async () => {
  const { req } = await start();
  const home = await req('GET', '/');
  assert.strictEqual(home.status, 200);
  for (const f of ['/boot.js', '/i18n.js', '/app.js', '/app.css']) assert.match(home.text, new RegExp(f.replace('.', '\\.')), f);
  assert.doesNotMatch(home.text, /<script>(?!<)/, 'no inline scripts (CSP)');
  const sw = await req('GET', '/sw.js');
  assert.strictEqual(sw.status, 200); assert.match(sw.headers.get('cache-control'), /no-cache/); assert.strictEqual(sw.headers.get('service-worker-allowed'), '/');
  assert.doesNotMatch(sw.text, /caches\.match\(['"]\/api/, 'API responses are never cached');
  const mf = await req('GET', '/manifest.webmanifest');
  const manifest = JSON.parse(mf.text);
  assert.strictEqual(manifest.display, 'standalone'); assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const i of manifest.icons) assert.strictEqual((await req('GET', i.src)).status, 200, i.src);
  for (const f of ['/offline.html', '/fonts/inter.woff2', '/fonts/cairo.woff2', '/icons/apple-touch-icon.png']) assert.strictEqual((await req('GET', f)).status, 200, f);
  const nf = await req('GET', '/does-not-exist');
  assert.strictEqual(nf.status, 404); assert.match(nf.text, /404/); assert.match(nf.headers.get('content-type'), /html/);
  const api404 = await req('GET', '/api/nope');
  assert.strictEqual(api404.status, 404); assert.strictEqual(api404.json.error, 'NOT_FOUND');
  const lo = await req('GET', '/logout');
  assert.strictEqual(lo.status, 302); assert.strictEqual(lo.headers.get('location'), '/#/logout');
  for (const p of ['/dashboard', '/dashboard/']) {
    const dash = await req('GET', p);
    assert.strictEqual(dash.status, 302, p); assert.strictEqual(dash.headers.get('location'), '/', p);
  }
});

test('dashboard i18n: every interface string exists in ar/en/de, every original page is still in the menu', () => {
  const vm = require('node:vm');
  const pub = path.join(__dirname, '../src/dashboard/public');
  const sandbox = { window: {}, document: { documentElement: {} }, NodeFilter: {} };
  vm.runInNewContext(fs.readFileSync(path.join(pub, 'i18n.js'), 'utf8'), sandbox);
  const I = sandbox.window.I18N;
  const keys = Object.keys(I.UI.en);
  for (const l of Object.keys(I.LANGS)) assert.deepStrictEqual(keys.filter((k) => !(k in I.UI[l])), [], `missing ${l} keys`);
  for (const row of I.CONTENT) assert.strictEqual(row.length, 3, row[0]);
  I.setLang('en');
  assert.strictEqual(I.tr('🏅 لوحة الصدارة (XP)'), '🏅 Leaderboard (XP)');
  assert.strictEqual(I.tr('3 فائز'), '3 winner(s)');
  assert.strictEqual(sandbox.document.documentElement.dir, 'ltr');
  I.setLang('ar');
  assert.strictEqual(I.tr('حذف'), 'حذف'); assert.strictEqual(sandbox.document.documentElement.dir, 'rtl');
  const js = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
  const pages = [...js.matchAll(/^\s*P\.(\w+) = /gm)].map((m) => m[1]);
  assert.ok(pages.length >= 17, 'all original pages still defined');
  const navBlock = js.slice(js.indexOf('const NAV = ['), js.indexOf('const PAGE_GROUP'));
  for (const p of pages) {
    assert.match(navBlock, new RegExp(`\\['${p}'`), `page ${p} missing from the menu`);
    assert.ok(I.UI.en[`p.${p}`] && I.UI.en[`d.${p}`], `title/description for ${p}`);
  }
});

test('invite URL uses least-privilege permissions, not Administrator; isAdminOrOwner tiers', () => {
  const url = createDiscordClient({ clientId: '123' }).inviteUrl('999');
  const perms = new URL(url).searchParams.get('permissions');
  assert.strictEqual(perms, BOT_PERMISSIONS);
  assert.strictEqual(BigInt(perms) & 8n, 0n, 'Administrator bit must not be requested');
  assert.ok(isAdminOrOwner({ owner: true, permissions: '0' }));
  assert.ok(isAdminOrOwner({ permissions: '8' }));
  assert.ok(!isAdminOrOwner({ permissions: '32' }), 'Manage Server alone is not admin tier');
  assert.ok(canManage({ permissions: '32' }));
});

test('public health endpoints return only { ok }; details require login', async () => {
  const { req } = await start();
  assert.deepStrictEqual((await req('GET', '/health')).json, { ok: true });
  assert.deepStrictEqual((await req('GET', '/healthz')).json, { ok: true });
  assert.strictEqual((await req('GET', '/api/health')).status, 401);
});

test('Manage Server tier: ordinary settings OK, sensitive operations forbidden', async () => {
  const { req, login } = await start({ manageOnly: true });
  const csrf = await login();
  const G = `/api/guilds/${G_OK}`;
  assert.strictEqual((await req('GET', `${G}/settings`)).status, 200);
  assert.strictEqual((await req('GET', `${G}/overview`)).status, 200);
  for (const p of ['backups', 'moderation', 'logs']) {
    assert.strictEqual((await req('GET', `${G}/${p}`)).status, 403, `${p} is admin-only`);
  }
  assert.strictEqual((await req('POST', `${G}/settings/reset`, { body: {}, csrf })).status, 403);
  assert.strictEqual((await req('POST', `${G}/backups/restore`, { body: { data: {} }, csrf })).status, 403);
  assert.strictEqual((await req('PUT', `${G}/ai/config`, { body: {}, csrf })).status, 403);
});
