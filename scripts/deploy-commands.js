'use strict';
/**
 * Registers slash commands with Discord.
 *   npm run deploy           → to GUILD_ID (instant, recommended while developing)
 *   npm run deploy:global    → globally (may take up to 1 hour to appear)
 *   node scripts/deploy-commands.js --clear   → remove guild commands
 */
const { REST, Routes } = require('discord.js');
const config = require('../src/config');
const { loadCommands } = require('../src/handlers/loader');

(async () => {
  if (!config.token || !config.clientId) { console.error('❌ DISCORD_TOKEN و CLIENT_ID مطلوبان في ملف .env'); process.exit(1); }
  const global = process.argv.includes('--global');
  const clear = process.argv.includes('--clear');
  const body = clear ? [] : [...loadCommands().values()].map((c) => c.data.toJSON());
  const rest = new REST({ version: '10' }).setToken(config.token);
  try {
    if (!global && !config.guildId) { console.error('❌ ضع GUILD_ID في .env أو استخدم --global'); process.exit(1); }
    const route = global ? Routes.applicationCommands(config.clientId) : Routes.applicationGuildCommands(config.clientId, config.guildId);
    const data = await rest.put(route, { body });
    console.log(`✅ تم تسجيل ${data.length} أمر ${global ? 'عالمياً' : `في السيرفر ${config.guildId}`}`);
  } catch (err) {
    console.error('❌ فشل التسجيل:', err.message);
    if (err.rawError) console.error(JSON.stringify(err.rawError, null, 2));
    process.exit(1);
  }
})();
