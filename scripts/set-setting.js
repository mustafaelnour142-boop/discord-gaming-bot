'use strict';
/** One-off: node scripts/set-setting.js <guildId> <dotted.path> <json value>   (uses DATABASE_PATH=:memory: → temp replica of the remote DB) */
const config = require('../src/config');
require('../src/db').init(config.databasePath);
const settings = require('../src/db/repositories/settings');
const [g, p, v] = process.argv.slice(2);
settings.set(g, p, JSON.parse(v));
console.log('set', p, '=', v);
process.exit(0);
