'use strict';
/**
 * Dashboard entry point (PM2 app "discord-dashboard"), also used by the combined Render entry (src/render.js).
 *   DASHBOARD_PORT (default 3000), DASHBOARD_HOST (default 127.0.0.1)
 *   DASHBOARD_URL  public https URL, or "auto" to read the cloudflared quick-tunnel
 *                  hostname from its metrics server (CLOUDFLARED_METRICS, default 127.0.0.1:20241)
 *                  (falls back to RENDER_EXTERNAL_URL on Render)
 *   DASHBOARD_TUNNEL=true  with "auto": also run cloudflared in-process (downloads the
 *                  binary once if missing) — for single-process hosts with no public
 *                  port and no PM2 tunnel app (e.g. Wispbyte)
 *   DISCORD_CLIENT_SECRET  enables Discord login (without it a friendly page is shown)
 */
const config = require('../config');
const logger = require('../utils/logger');
const db = require('../db');
const { createDiscordClient } = require('./discord');
const { createApp } = require('./app');
const { loadCommands } = require('../handlers/loader');
const { startTunnel } = require('./tunnel');

/** Resolve the public base URL setting: explicit URL, RENDER_EXTERNAL_URL, or 'auto' (cloudflared). */
function resolvePublicUrl(env = process.env) {
  const configured = (env.DASHBOARD_URL || '').trim();
  if (configured && configured !== 'auto') return configured.replace(/\/+$/, '');
  if (!configured && env.RENDER_EXTERNAL_URL) return env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, '');
  return 'auto';
}

/**
 * Start the dashboard HTTP server. Returns { app, server, publicUrl() }.
 * @param {object} o
 * @param {number} o.port
 * @param {string} o.host
 * @param {string} [o.publicUrl]  URL or 'auto'
 * @param {() => object} [o.health]  extra status for GET /health
 */
function startDashboard({ port, host, publicUrl: wanted = resolvePublicUrl(), health = null, trustProxy } = {}) {
  if (!config.token || !config.clientId) { logger.error('[dashboard] DISCORD_TOKEN و CLIENT_ID مطلوبان.'); process.exit(1); }
  db.init();

  let publicUrl = wanted && wanted !== 'auto' ? wanted : null;
  async function detectTunnel() {
    const metrics = process.env.CLOUDFLARED_METRICS || '127.0.0.1:20241';
    try {
      const res = await fetch(`http://${metrics}/quicktunnel`, { signal: AbortSignal.timeout(3000) });
      const { hostname } = await res.json();
      if (hostname) {
        const url = `https://${hostname}`;
        if (url !== publicUrl) {
          publicUrl = url;
          logger.info(`[dashboard] 🌐 public URL: ${url}`);
          logger.info(`[dashboard] 🔁 OAuth2 redirect URI (add it in Developer Portal → OAuth2 → Redirects): ${url}/auth/callback`);
        }
      }
    } catch { /* tunnel not up yet */ }
  }
  if (!publicUrl) { detectTunnel(); setInterval(detectTunnel, 15_000).unref(); } else logger.info(`[dashboard] public URL: ${publicUrl} — redirect URI: ${publicUrl}/auth/callback`);

  const discord = createDiscordClient({ token: config.token, clientId: config.clientId, clientSecret: process.env.DISCORD_CLIENT_SECRET || '' });
  const app = createApp({ discord, publicUrl: () => publicUrl, commands: loadCommands(), logger, health, ...(trustProxy != null ? { trustProxy } : {}) });
  setInterval(() => { try { require('../db/repositories').dashboard.purgeSessions(); } catch { /* ignore */ } }, 3600_000).unref();

  const server = app.listen(port, host, () => {
    logger.info(`[dashboard] ✅ listening on http://${host}:${port} — login ${discord.oauthConfigured() ? 'enabled' : 'NOT configured (set DISCORD_CLIENT_SECRET)'}`);
  });
  // Single-process hosts (Wispbyte): no PM2 tunnel app and no public port, so
  // run cloudflared here when asked. detectTunnel above picks the hostname up
  // from its metrics endpoint and logs the public URL + redirect URI.
  let tunnel = null;
  if (!publicUrl && process.env.DASHBOARD_TUNNEL === 'true') {
    tunnel = startTunnel({ port, logger });
    server.on('close', () => tunnel.stop());
  }
  return { app, server, publicUrl: () => publicUrl, tunnel };
}

module.exports = { startDashboard, resolvePublicUrl };

if (require.main === module) {
  process.on('unhandledRejection', (r) => logger.error('[dashboard] unhandledRejection', r));
  // uncaughtException handler is installed below, once the HTTP server exists (clean restart, exit 1).
  const { server } = startDashboard({
    port: Number(process.env.DASHBOARD_PORT || 3000),
    host: process.env.DASHBOARD_HOST || '127.0.0.1',
    publicUrl: (process.env.DASHBOARD_URL || 'auto').trim() === 'auto' ? 'auto' : resolvePublicUrl(),
  });
  const stop = () => { server.close(); db.close(); process.exit(0); };
  let fatal = false;
  process.on('uncaughtException', (e) => {
    logger.error('[dashboard] uncaughtException, shutting down for a clean restart', e);
    if (fatal) return; fatal = true;
    setTimeout(() => process.exit(1), 5000).unref();
    server.close(() => { try { db.close(); } catch { /* noop */ } process.exit(1); });
  });
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
