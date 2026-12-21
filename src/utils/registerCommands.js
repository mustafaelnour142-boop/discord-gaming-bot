'use strict';
/**
 * Opt-in global slash-command registration on startup (REGISTER_GLOBAL_COMMANDS=true).
 * Lets the bot be published for any server without shell access to the host
 * (e.g. Render) to run `npm run deploy:global`. Runs once per process, after
 * the client is ready. When GUILD_ID is set, that guild's guild-scoped
 * commands are cleared afterwards so the home server does not show every
 * command twice (global + guild). Failure is logged, never fatal: the bot
 * keeps running with whatever commands Discord already has.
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
    if (guildId) {
      try {
        await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });
        logger.info(`[commands] 🧹 تم مسح أوامر السيرفر ${guildId} المحلية لمنع تكرار الأوامر فيه.`);
      } catch (err) {
        logger.warn(`[commands] ⚠️ نجح التسجيل العالمي لكن فشل مسح أوامر السيرفر ${guildId} المحلية: ${err.message} — قد تظهر الأوامر مكررة فيه مؤقتاً.`);
      }
    }
    return true;
  } catch (err) {
    logger.error(`[commands] ❌ فشل تسجيل الأوامر عالمياً: ${err.message} — البوت يكمل العمل بالأوامر المسجلة حالياً.`);
    if (err.rawError) logger.error('[commands] تفاصيل الخطأ:', JSON.stringify(err.rawError));
    return false;
  }
}

module.exports = { registerGlobalCommands, _reset: () => { attempted = false; } };
