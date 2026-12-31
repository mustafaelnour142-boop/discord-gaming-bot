'use strict';
/**
 * Single-process entry for Render (free Web Service): runs the Discord bot AND the web dashboard together.
 *
 *  - Listens on process.env.PORT (Render sets it) on 0.0.0.0, exposes GET /health.
 *  - Public URL = DASHBOARD_URL or RENDER_EXTERNAL_URL (Render sets it) → OAuth redirect <url>/auth/callback.
 *  - Keep-alive: Render free services sleep after 15 min without *inbound* HTTP traffic (the bot's outbound
 *    Discord connection does not count), so the process pings its own public /health every
 *    KEEPALIVE_MINUTES (default 10). An external pinger (UptimeRobot / cron-job.org) is the backup — see docs/RENDER_AR.md.
 *  - Database: set DB_DRIVER=libsql + TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (Render's disk is ephemeral).
 */
const logger = require('./utils/logger');
const db = require('./db');
const { startBot, stopBot, getClient, installSafetyNets, gatewayState } = require('./index');
const { startDashboard, resolvePublicUrl } = require('./dashboard/server');

installSafetyNets();

const startedAt = Date.now();
const UNHEALTHY_AFTER_MS = Number(process.env.HEALTH_GRACE_MINUTES || 5) * 60_000;
// Before the first successful login Discord may be rate limiting this host (HTTP 429, retry-after ~10 min): don't let
// Render's health check kill the instance (and restart the login attempts) while we are legitimately waiting.
const FIRST_LOGIN_GRACE_MS = Number(process.env.FIRST_LOGIN_GRACE_MINUTES || 25) * 60_000;
let everReady = false;
let lastReadyAt = 0;

db.init();
const info = db.info();
if (process.env.RENDER && !info.replica) {
  logger.warn('[render] ⚠️ لا توجد قاعدة بيانات خارجية (TURSO_DATABASE_URL) — البيانات ستُمسح عند كل إعادة تشغيل/نوم على Render!');
}

function health() {
  const client = getClient();
  const gw = gatewayState(client);
  const ready = gw.ready;
  if (ready) { lastReadyAt = Date.now(); everReady = true; }
  const since = lastReadyAt || startedAt;
  const ok = ready || Date.now() - since < (everReady ? UNHEALTHY_AFTER_MS : FIRST_LOGIN_GRACE_MS);
  return {
    ok,
    bot: { ready, shards: gw.shards.map((x) => x.status), ping: ready ? client.ws.ping : null, guilds: ready ? client.guilds.cache.size : 0, user: ready ? client.user.tag : null },
    db: { driver: info.driver, remote: info.replica },
    uptimeSec: Math.round(process.uptime()),
  };
}

const port = Number(process.env.PORT || process.env.SERVER_PORT || process.env.DASHBOARD_PORT || 10000); // SERVER_PORT = Wispbyte/Pterodactyl allocated port
const host = process.env.HOST || '0.0.0.0';
const publicUrl = resolvePublicUrl();
const { server } = startDashboard({ port, host, publicUrl, health, trustProxy: process.env.TRUST_PROXY || (process.env.RENDER ? 1 : 'loopback') });

// ---- gateway watchdog: a shard stuck outside Ready (silent disconnect) makes every slash command time out
// ("The application did not respond"), so restart the process (Render brings it back) instead of staying a zombie.
const WATCHDOG_MS = Number(process.env.GATEWAY_WATCHDOG_MINUTES ?? 3) * 60_000;
if (WATCHDOG_MS > 0) {
  let downSince = 0;
  setInterval(() => {
    if (!getClient()) return;
    if (gatewayState(getClient()).ready) { downSince = 0; everReady = true; return; }
    downSince = downSince || Date.now();
    // first login may legitimately wait out a Discord 429 (see FIRST_LOGIN_GRACE_MS); a shard that dropped after being ready may not
    if (Date.now() - downSince >= (everReady ? WATCHDOG_MS : FIRST_LOGIN_GRACE_MS)) { logger.error('[watchdog] gateway not ready for too long — exiting so Render restarts the bot'); process.exit(1); }
  }, 30_000).unref();
}

startBot({ handleSignals: false }).catch((e) => { logger.error('[render] bot failed to start', e); process.exit(1); });

// ---- keep-alive self ping ----
const minutes = Number(process.env.KEEPALIVE_MINUTES ?? 10);
const base = (process.env.KEEPALIVE_URL || (publicUrl !== 'auto' ? publicUrl : '') || '').replace(/\/+$/, '');
if (base && minutes > 0) {
  const target = base.endsWith('/health') ? base : `${base}/health`;
  const ping = async () => {
    try {
      const res = await fetch(target, { headers: { 'User-Agent': 'gbot-keepalive' }, signal: AbortSignal.timeout(20_000) });
      logger.debug?.(`[keepalive] ${res.status}`);
    } catch (e) { logger.warn(`[keepalive] ping failed: ${e.message}`); }
  };
  setInterval(ping, Math.max(1, minutes) * 60_000).unref();
  setTimeout(ping, 60_000).unref();
  logger.info(`[keepalive] self-ping ${target} every ${minutes} min`);
} else {
  logger.info('[keepalive] disabled (no RENDER_EXTERNAL_URL / KEEPALIVE_URL, or KEEPALIVE_MINUTES=0)');
}

// ---- Turso heartbeat: reads are served locally by the embedded replica, so a quiet server could leave the
// remote DB untouched for days; Turso's free plan archives databases after 10 days without activity.
if (info.replica) {
  const beat = () => {
    try { db.get().prepare("INSERT INTO bot_meta (key, value, updated_at) VALUES ('heartbeat', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(new Date().toISOString(), Date.now()); } catch (e) { logger.warn(`[db] heartbeat failed: ${e.message}`); }
  };
  beat();
  setInterval(beat, 12 * 3600_000).unref();
}

// ---- graceful shutdown (Render sends SIGTERM on deploy/restart) ----
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info(`[render] ${signal} received, shutting down...`);
  const force = setTimeout(() => process.exit(0), 10_000);
  force.unref();
  server.close();
  await stopBot();
  db.close();
  clearTimeout(force);
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
