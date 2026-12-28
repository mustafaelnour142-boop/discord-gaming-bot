'use strict';
/**
 * Discord HTTP access for the dashboard (separate process from the gateway bot):
 *  - bot REST calls with the bot token (guild info, channels, roles, members) — cached
 *  - OAuth2 helpers for user login (identify + guilds)
 * All functions are injectable in tests via createApp({ discord }).
 */
const API = 'https://discord.com/api/v10';
const PERM = { ADMINISTRATOR: 0x8n, MANAGE_GUILD: 0x20n };
// Least-privilege invite permissions (same list as scripts/invite-url.js) — NOT Administrator:
// ViewChannel, SendMessages, SendMessagesInThreads, EmbedLinks, AttachFiles, ReadMessageHistory,
// AddReactions, UseExternalEmojis, ManageMessages, ManageChannels, ManageRoles, ManageNicknames,
// KickMembers, BanMembers, ModerateMembers, Connect, Speak, MoveMembers, MuteMembers,
// MentionEveryone, ViewAuditLog, ManageGuild (Manage Server — Discord's onboarding/
// Anpassen API refuses to even READ the questions without it; its absence is why
// the Anpassen auto-sync silently never replaced the old questions).
const BOT_PERMISSIONS = '1374816824566';

function createDiscordClient({ token, clientId, clientSecret, fetchImpl = fetch } = {}) {
  const cache = new Map();
  async function cached(key, ttlMs, fn) {
    const hit = cache.get(key);
    if (hit && hit.exp > Date.now()) return hit.value;
    if (hit?.pending) return hit.pending;
    const pending = fn().then((value) => { cache.set(key, { value, exp: Date.now() + ttlMs }); return value; })
      .catch((e) => { cache.delete(key); throw e; });
    cache.set(key, { ...(hit || {}), exp: 0, pending });
    return pending;
  }

  async function request(path, { auth, method = 'GET', body, form, retries = 2 } = {}) {
    const headers = { 'User-Agent': 'DiscordBot (discord-gaming-bot-dashboard, 1.0)' };
    if (auth) headers.Authorization = auth;
    let payload;
    if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
    else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetchImpl(API + path, { method, headers, body: payload, signal: AbortSignal.timeout(10_000) });
    if (res.status === 429 && retries > 0) {
      const data = await res.json().catch(() => ({}));
      await new Promise((r) => setTimeout(r, Math.min(5000, (data.retry_after || 1) * 1000)));
      return request(path, { auth, method, body, form, retries: retries - 1 });
    }
    if (!res.ok) { const err = new Error(`Discord API ${res.status} on ${path}`); err.status = res.status; throw err; }
    return res.status === 204 ? null : res.json();
  }
  const bot = (path) => request(path, { auth: `Bot ${token}` });

  return {
    oauthConfigured: () => Boolean(clientId && clientSecret),
    authorizeUrl: (redirectUri, state) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'identify guilds', redirect_uri: redirectUri, state, prompt: 'none' })}`,
    inviteUrl: (guildId) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: clientId, permissions: BOT_PERMISSIONS, scope: 'bot applications.commands', ...(guildId ? { guild_id: guildId, disable_guild_select: 'true' } : {}) })}`,
    exchangeCode: (code, redirectUri) => request('/oauth2/token', { method: 'POST', form: { client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code, redirect_uri: redirectUri } }),
    refreshToken: (refresh) => request('/oauth2/token', { method: 'POST', form: { client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: refresh } }),
    revokeToken: (tok) => request('/oauth2/token/revoke', { method: 'POST', form: { client_id: clientId, client_secret: clientSecret, token: tok } }).catch(() => null),
    userInfo: (accessToken) => request('/users/@me', { auth: `Bearer ${accessToken}` }),
    userGuilds: (accessToken) => request('/users/@me/guilds', { auth: `Bearer ${accessToken}` }),

    botGuildIds: () => cached('botGuilds', 60_000, async () => new Set((await bot('/users/@me/guilds?limit=200')).map((g) => g.id))),
    guild: (id) => cached(`guild:${id}`, 60_000, () => bot(`/guilds/${id}?with_counts=true`)),
    channels: (id) => cached(`channels:${id}`, 30_000, () => bot(`/guilds/${id}/channels`)),
    roles: (id) => cached(`roles:${id}`, 30_000, () => bot(`/guilds/${id}/roles`)),
    member: (gid, uid) => cached(`member:${gid}:${uid}`, 600_000, () => bot(`/guilds/${gid}/members/${uid}`).catch((e) => (e.status === 404 ? null : Promise.reject(e)))),
    invalidate: (prefix) => { for (const k of cache.keys()) if (!prefix || k.startsWith(prefix)) cache.delete(k); },
  };
}

/** Can this OAuth guild entry be managed by the user? (owner, Administrator or Manage Server) */
function canManage(g) {
  if (!g) return false;
  if (g.owner) return true;
  try { const p = BigInt(g.permissions ?? 0); return (p & PERM.ADMINISTRATOR) === PERM.ADMINISTRATOR || (p & PERM.MANAGE_GUILD) === PERM.MANAGE_GUILD; } catch { return false; }
}

/** Sensitive dashboard operations: guild owner or Administrator only (Manage Server is not enough). */
function isAdminOrOwner(g) {
  if (!g) return false;
  if (g.owner) return true;
  try { const p = BigInt(g.permissions ?? 0); return (p & PERM.ADMINISTRATOR) === PERM.ADMINISTRATOR; } catch { return false; }
}

module.exports = { createDiscordClient, canManage, isAdminOrOwner, PERM, BOT_PERMISSIONS };
