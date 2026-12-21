'use strict';
/**
 * Opt-in global slash-command registration on startup (REGISTER_GLOBAL_COMMANDS=true).
 * Lets the bot be published for any server without shell access to the host
 * (e.g. Render) to run `npm run deploy:global`. Runs once per process, after
 * the client is ready. Afterwards the guild-scoped commands of every guild
 * the bot serves (client.guilds.cache) are cleared so no server shows every
 * command twice (global + guild); GUILD_ID is attempted too when set and not
 * already in the cache (it may be stale / a guild the bot left). Per-guild
 * clear failures only warn. Failure is logged, never fatal: the bot keeps
 * running with whatever commands Discord already has.
 */
const { REST, Routes } = require('discord.js');
const config = require('../config');
const logger = require('./logger');

let attempted = false;

/**
 * Register all loaded commands globally. Returns true on success, false when
 * disabled, already attempted this process, or registration failed.
 * opts: { env, rest, token, clientId, guildId } — injectable for tests.
 */
async function registerGlobalCommands(client, opts = {}) {
  const env = opts.env || process.env;
  if (String(env.REGISTER_GLOBAL_COMMANDS || '').trim().toLowerCase() !== 'true') return false;
  if (attempted) return false;
  attempted = true;

  const token = opts.token ?? config.token;
  const clientId = opts.clientId || config.clientId || client?.user?.id;
  const guildId = opts.guildId ?? config.guildId;
  if (!token || !clientId) {
    logger.warn('[commands] REGISTER_GLOBAL_COMMANDS=true لكن DISCORD_TOKEN/CLIENT_ID غير مكتملين — تخطّي تسجيل الأوامر عالمياً.');
    return false;
  }

  try {
    const body = [...(client?.commands?.values() || [])].map((c) => c.data.toJSON());
    const rest = opts.rest || new REST({ version: '10' }).setToken(token);
    const data = await rest.put(Routes.applicationCommands(clientId), { body });
    const count = Array.isArray(data) ? data.length : body.length;
    logger.info(`[commands] ✅ تم تسجيل ${count} أمر عالمياً — قد تستغرق حتى ساعة للظهور في كل السيرفرات.`);
    // Clear guild-scoped duplicates everywhere the bot currently serves,
    // plus GUILD_ID when set and not cached (attempt only — may be stale).
    const guildIds = new Set();
    const cache = client?.guilds?.cache;
    if (cache && typeof cache.keys === 'function') {
      for (const id of cache.keys()) if (id) guildIds.add(String(id));
    } else if (cache && typeof cache.values === 'function') {
      for (const guild of cache.values()) if (guild?.id) guildIds.add(String(guild.id));
    }
    if (guildId) guildIds.add(String(guildId));

    let cleared = 0;
    for (const id of guildIds) {
      try {
        await rest.put(Routes.applicationGuildCommands(clientId, id), { body: [] });
        cleared += 1;
      } catch (err) {
        logger.warn(`[commands] ⚠️ فشل مسح أوامر السيرفر ${id} المحلية: ${err.message} — قد تظهر الأوامر مكررة فيه مؤقتاً.`);
      }
    }
    if (guildIds.size) {
      logger.info(`[commands] 🧹 تم مسح الأوامر المحلية في ${cleared} من ${guildIds.size} سيرفر لمنع تكرار الأوامر.`);
    }
    return true;
  } catch (err) {
    logger.error(`[commands] ❌ فشل تسجيل الأوامر عالمياً: ${err.message} — البوت يكمل العمل بالأوامر المسجلة حالياً.`);
    if (err.rawError) logger.error('[commands] تفاصيل الخطأ:', JSON.stringify(err.rawError));
    return false;
  }
}

module.exports = { registerGlobalCommands, _reset: () => { attempted = false; } };
