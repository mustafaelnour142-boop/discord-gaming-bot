'use strict';
/** node scripts/backup-settings.js <guildId> <outFile>  (DATABASE_PATH=:memory: → temp replica of the remote DB). Writes the raw guild_settings JSON. */
const fs = require('node:fs');
const config = require('../src/config');
const db = require('../src/db'); db.init(config.databasePath);
const [guildId, out] = process.argv.slice(2);
const row = db.get().prepare('SELECT data FROM guild_settings WHERE guild_id = ?').get(guildId);
fs.writeFileSync(out, JSON.stringify({ guildId, savedAt: new Date().toISOString(), raw: row ? JSON.parse(row.data) : null }, null, 2));
console.log('backup written', out);
process.exit(0);
