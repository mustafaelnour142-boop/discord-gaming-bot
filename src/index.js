'use strict';
const { Client, GatewayIntentBits, Partials, Collection, ActivityType, Status } = require('discord.js');
const config = require('./config');
const logger = require('./utils/logger');
const { sendAlert } = require('./utils/alerts');
const db = require('./db');
const { loadCommands, loadEvents, loadComponentHandlers } = require('./handlers/loader');

/** Global safety nets. A rejected promise is logged and survived; an uncaught exception leaves the
 *  process in an unknown state, so shut down (bounded) and exit non-zero for a clean restart. */
let fatalShutdownStarted = false;
function installSafetyNets(onFatal) {
  process.on('unhandledRejection', (reason) => {
    logger.error('[unhandledRejection]', reason);
    sendAlert('unhandledRejection', reason).catch(() => {});
  });
  process.on('uncaughtException', (err) => {
    logger.error('[uncaughtException] shutting down for a clean restart', err);
    if (fatalShutdownStarted) return;
    fatalShutdownStarted = true;
    const force = setTimeout(() => process.exit(1), 5000);
    const done = () => { clearTimeout(force); process.exit(1); };
    // Alert first, but bounded: shutdown never waits on the webhook.
    Promise.race([sendAlert('uncaughtException', err).catch(() => {}), new Promise((r) => setTimeout(r, 2000))])
      .then(() => (onFatal ? onFatal(err) : stopBot()))
      .then(() => { try { db.close(); } catch { /* noop */ } })
      .catch(() => {})
      .finally(done);
  });
  process.on('warning', (w) => logger.warn('[process warning]', w.message));
}

const BASE_INTENTS = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.GuildVoiceStates,
  GatewayIntentBits.GuildModeration,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.GuildInvites,
  GatewayIntentBits.DirectMessages, // DM auto-reply with social links (not privileged)
];
// Application flags (Developer Portal toggles) → privileged intents
const APP_FLAGS = {
  GuildMembers: (1 << 14) | (1 << 15),
  MessageContent: (1 << 18) | (1 << 19),
  GuildPresences: (1 << 12) | (1 << 13),
};

/**
 * Ask Discord which privileged intents are enabled for this application, so a
 * missing toggle in the Developer Portal degrades features instead of crash-looping
 * with "Used disallowed intents". Falls back to requesting everything on failure.
 */
async function resolveIntents() {
  // GuildPresences (privileged) powers the live "who is playing Fortnite" panel. It is requested ONLY when the application flags confirm the
  // Developer Portal toggle is on (ENABLE_PRESENCE=false turns it off); if the flags can't be read it is requested only with ENABLE_PRESENCE=true.
  // A requested-but-disabled privileged intent would crash the login ("disallowed intents"), so it never gets guessed.
  const presenceMode = (process.env.ENABLE_PRESENCE || '').toLowerCase();
  const wanted = { GuildMembers: true, MessageContent: true, GuildPresences: presenceMode !== 'false' };
  let flags = null;
  // Discord/Cloudflare answers 429 (with retry-after) when the host's IP is rate limited — common on Render's shared
  // egress IPs. Guessing intents then would request the not-enabled MessageContent intent and crash the login
  // ("disallowed intents"), so wait for the limit to lift (bounded) and retry instead.
  for (let attempt = 1; attempt <= 3 && flags === null; attempt++) {
    try {
      const res = await fetch('https://discord.com/api/v10/applications/@me', { headers: { Authorization: `Bot ${config.token}` }, signal: AbortSignal.timeout(10_000) });
      if (res.ok) { flags = (await res.json()).flags ?? 0; break; }
      if (res.status === 401) { logger.error('[login] DISCORD_TOKEN غير صالح (401).'); process.exit(1); }
      const retryAfter = Number(res.headers.get('retry-after')) || 0;
      logger.warn(`[intents] applications/@me answered HTTP ${res.status} (retry-after ${retryAfter}s, cf-ray ${res.headers.get('cf-ray') || '-'})`);
      if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, Math.min(Math.max(retryAfter, 5), 900) * 1000 + 1000)); continue; }
      break;
    } catch (err) { logger.warn('[intents] could not read application flags:', err.message); break; }
  }
  const intents = [...BASE_INTENTS];
  const missing = [];
  for (const [name, want] of Object.entries(wanted)) {
    if (!want) continue;
    if (name === 'GuildPresences') { // optional: never a warning, never requested on a guess
      if (flags !== null ? (flags & APP_FLAGS[name]) : presenceMode === 'true') intents.push(GatewayIntentBits[name]);
      else logger.info('[intents] Presence Intent غير مفعّل في Developer Portal — لوحة «مين يلعب» تعتمد على الأزرار اليدوية.');
      continue;
    }
    if (flags === null || (flags & APP_FLAGS[name])) intents.push(GatewayIntentBits[name]);
    else missing.push(name);
  }
  if (missing.length) {
    logger.warn(`[intents] غير مفعّلة في Developer Portal: ${missing.join(', ')} — البوت يعمل بوضع محدود. فعّلها من Bot → Privileged Gateway Intents ثم أعد التشغيل (pm2 restart discord-gaming-bot).`);
    if (missing.includes('MessageContent')) logger.warn('[intents] بدون Message Content: فلتر الكلمات/الروابط والتثبيت بالكلمات لن يقرأ نص الرسائل (XP والأوامر تعمل).');
    if (missing.includes('GuildMembers')) logger.warn('[intents] بدون Server Members: الترحيب وسجل الدخول/الخروج لن يعملا.');
  }
  return intents;
}

let client = null;
let startPromise = null;

/** Real gateway state per shard (client.isReady() / client.ws.status stay "Ready" after a shard drops). */
function gatewayState(c = client) {
  const shards = c?.ws?.shards ? [...c.ws.shards.values()] : [];
  const ready = Boolean(c && c.isReady() && shards.length > 0 && shards.every((sh) => sh.status === Status.Ready));
  return { ready, shards: shards.map((sh) => ({ id: sh.id, status: sh.status, ping: sh.ping })) };
}

async function main({ handleSignals }) {
  const intents = await resolveIntents();
  client = new Client({
    intents,
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.GuildMember, Partials.User],
    allowedMentions: { parse: ['users'], repliedUser: false }, // role pings must be opted into per-message (allowedMentions.roles) so relayed user/AI text cannot ping roles
    presence: { activities: [{ name: '🎮 Fortnite • FC • GTA • skate. • Free Fire | /help', type: ActivityType.Playing }] },
  });

  client.commands = new Collection(loadCommands());
  client.components = loadComponentHandlers(client.commands);

  for (const event of loadEvents()) {
    const fn = async (...args) => {
      try { await event.execute(client, ...args); } catch (err) { logger.error(`[event:${event.name}]`, err); }
    };
    if (event.once) client.once(event.name, fn); else client.on(event.name, fn);
  }

  client.on('error', (e) => { logger.error('[client]', e); sendAlert('clientError', e).catch(() => {}); });
  client.rest.on('rateLimited', (i) => logger.warn(`[rest] rate limited: ${i.method} ${i.route} retry in ${i.retryAfter}ms (global ${i.global})`));
  client.rest.on('invalidRequestWarning', (i) => logger.warn(`[rest] invalid requests warning: ${i.count}`));
  client.on('debug', (m) => { if (/Fetched Gateway|Connecting to|Identifying|Session Info|Resum|Reconnect|Destroy|Invalid|zombie|Close/i.test(m) && !/heartbeat/i.test(m)) logger.info('[discord]', String(m).replace(/\s+/g, ' ').slice(0, 200)); });
  client.on('shardError', (e) => { logger.error('[shard]', e); sendAlert('shardError', e).catch(() => {}); });
  // Gateway lifecycle: a silently dropped/stuck shard used to be invisible (client.ws.status never leaves Ready).
  client.on('shardDisconnect', (ev, id) => {
    logger.warn(`[gateway] shard ${id} disconnected (code ${ev?.code})`);
    sendAlert('gatewayDisconnect', `shard ${id} code ${ev?.code}`).catch(() => {});
  });
  client.on('shardReconnecting', (id) => logger.warn(`[gateway] shard ${id} reconnecting`));
  client.on('shardResume', (id, replayed) => logger.info(`[gateway] shard ${id} resumed (${replayed} events replayed)`));
  client.on('shardReady', (id) => logger.info(`[gateway] shard ${id} ready`));
  client.on('invalidated', () => { logger.error('[gateway] session invalidated'); sendAlert('gatewayInvalidated', 'session invalidated').catch(() => {}); });

  if (handleSignals) {
    const shutdown = async (signal) => {
      logger.info(`[bot] ${signal} received, shutting down...`);
      await stopBot();
      db.close();
      process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  }

  logger.info('[bot] logging in to Discord...');
  const loginTimer = setTimeout(() => logger.warn('[bot] still waiting for Discord login after 60s (REST/gateway not answering)'), 60_000);
  loginTimer.unref();
  client.once('clientReady', () => clearTimeout(loginTimer));
  client.once('ready', () => clearTimeout(loginTimer));
  client.login(config.token).catch((err) => {
    logger.error('[login] فشل تسجيل الدخول — تأكد من DISCORD_TOKEN والـ Intents:', err.message);
    process.exit(1);
  });
  return client;
}

/**
 * Start the Discord bot. Used standalone (`node src/index.js`, PM2) and by the combined
 * single-process entry for Render (`src/render.js`). Returns a promise for the discord.js Client.
 */
function startBot({ handleSignals = true } = {}) {
  if (startPromise) return startPromise;
  if (!config.token) {
    logger.error('DISCORD_TOKEN غير موجود. انسخ .env.example إلى .env واملأ القيم.');
    process.exit(1);
  }
  db.init();
  startPromise = main({ handleSignals });
  return startPromise;
}

async function stopBot() {
  try { require('./systems/scheduler').stop(); } catch { /* noop */ }
  try { if (client) await client.destroy(); } catch { /* noop */ }
}

module.exports = { startBot, stopBot, getClient: () => client, installSafetyNets, gatewayState, resolveIntents };

if (require.main === module) {
  installSafetyNets();
  startBot();
}
