'use strict';
/**
 * Offline validation (no Discord token needed):
 *  - every command/event/system module loads without errors
 *  - slash command JSON builds and respects Discord limits
 *  - component customId prefixes are unique
 *  - every locale key referenced in code exists in ar.json; en.json ⊂ ar.json
 *  - database migrations run on a fresh in-memory DB
 */
process.env.DATABASE_PATH = ':memory:';
const path = require('node:path');
const { loadCommands, loadEvents, loadComponentHandlers, walk } = require('../src/handlers/loader');
const i18n = require('../src/utils/i18n');
const { extract } = require('./extract-keys');

const errors = []; const warnings = [];
const fail = (m) => errors.push(m);

// 1) DB
const db = require('../src/db');
db.init(':memory:');
const tables = db.get().prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
console.log(`🗄️  DB migrations OK — ${tables.length} tables`);

// 2) modules
// src/render.js starts the whole app on require → syntax-checked only; index.js / dashboard/server.js are require-safe.
for (const f of walk(path.join(__dirname, '..', 'src')).filter((x) => !x.endsWith(path.join('src', 'render.js')) && !x.includes(`${path.sep}public${path.sep}`))) { try { require(f); } catch (e) { fail(`require failed: ${path.relative(process.cwd(), f)} → ${e.message}`); } }
{
  const r = require('node:child_process').spawnSync(process.execPath, ['--check', path.join(__dirname, '..', 'src', 'render.js')], { encoding: 'utf8' });
  if (r.status !== 0) fail(`syntax error in src/render.js: ${r.stderr}`);
}
const commands = loadCommands();
const events = loadEvents();
const components = loadComponentHandlers(commands);
console.log(`📦 Loaded ${commands.size} commands, ${events.length} events, ${components.size} component handlers`);

// 3) Discord limits
const NAME_RE = /^[-_\p{L}\p{N}]{1,32}$/u;
let totalSubs = 0;
function checkOptions(cmdName, opts = [], depth = 0) {
  if (opts.length > 25) fail(`/${cmdName}: more than 25 options/subcommands at depth ${depth}`);
  let seenOptional = false;
  for (const o of opts) {
    if (!NAME_RE.test(o.name) || o.name !== o.name.toLowerCase()) fail(`/${cmdName}: invalid option name "${o.name}"`);
    if (!o.description || o.description.length > 100) fail(`/${cmdName} ${o.name}: description length ${o.description?.length}`);
    if (o.choices && o.choices.length > 25) fail(`/${cmdName} ${o.name}: >25 choices`);
    if (o.type === 1 || o.type === 2) { if (o.type === 1) totalSubs++; checkOptions(cmdName, o.options || [], depth + 1); continue; }
    if (!o.required) seenOptional = true; else if (seenOptional) fail(`/${cmdName} ${o.name}: required option after optional`);
  }
}
const charCount = (j) => { let n = j.name.length + j.description.length; const walkO = (os = []) => { for (const o of os) { n += o.name.length + o.description.length; for (const c of o.choices || []) n += c.name.length + String(c.value).length; walkO(o.options); } }; walkO(j.options); return n; };
const json = [];
for (const [name, c] of commands) {
  let j;
  try { j = c.data.toJSON(); } catch (e) { fail(`/${name}: toJSON failed → ${e.message}`); continue; }
  json.push(j);
  if (!NAME_RE.test(j.name)) fail(`/${name}: invalid name`);
  if (!j.description || j.description.length > 100) fail(`/${name}: description length`);
  checkOptions(name, j.options);
  if (charCount(j) > 4000) fail(`/${name}: exceeds 4000 characters (${charCount(j)})`);
  if (!['general', 'moderation', 'admin', 'gaming', 'economy', 'community', 'fun'].includes(c.category)) warnings.push(`/${name}: unknown category ${c.category}`);
  if (!i18n.has(`help.categories.${c.category}`)) fail(`missing help.categories.${c.category}`);
  if (c.permission && !['everyone', 'mod', 'admin', 'owner'].includes(c.permission)) fail(`/${name}: bad permission ${c.permission}`);
}
if (json.length > 100) fail(`too many top-level commands: ${json.length} > 100`);
console.log(`✅ Slash JSON built: ${json.length} top-level commands, ${totalSubs} subcommands (limit 100 top-level)`);

// 4) locale keys
const used = extract();
const IGNORE = new Set(['inactive.days', 'tickets.maxOpen']);
const dynamic = [
  ...['general', 'moderation', 'admin', 'gaming', 'economy', 'community', 'fun'].map((c) => `help.categories.${c}`),
  ...['everyone', 'mod', 'admin', 'owner'].map((l) => `permissions.levels.${l}`),
  ...['support', 'report', 'tournament', 'partnership', 'vip', 'other'].map((c) => `tickets.categories.${c}`),
  ...['kick', 'ban', 'unban', 'timeout', 'untimeout', 'mute', 'unmute', 'warn'].map((a) => `mod.actions.${a}`),
  ...Object.keys(require('../src/config/defaults').channels).map((k) => `config.channelTypes.${k}`),
  ...['welcome', 'leave', 'automod', 'logging', 'leveling', 'economy', 'news'].map((m) => `setup.moduleNames.${m}`),
  ...['warned', 'timed_out', 'dismissed', 'pending'].map((s) => `reports.status.${s}`),
  ...['registration', 'running', 'finished', 'cancelled'].map((s) => `tournaments.statuses.${s}`),
  ...['scheduled', 'open', 'closed'].map((s) => `events.statuses.${s}`),
  ...['casual', 'tournament', 'clanwar'].map((s) => `matches.types.${s}`),
  ...['xp', 'coins', 'wins', 'messages', 'voice_minutes', 'clans'].map((s) => `leaderboard.types.${s}`),
  ...['daily', 'weekly'].map((s) => `challenges.${s}`),
  ...['purchased', 'earned', 'granted'].map((s) => `vip.sources.${s}`),
];
// error keys returned as plain strings (e.g. permissions.canModerate)
const fs = require('node:fs');
for (const f of walk(path.join(__dirname, '..', 'src'))) for (const m of fs.readFileSync(f, 'utf8').matchAll(/'(errors\.[a-zA-Z]+)'/g)) dynamic.push(m[1]);
let missing = 0;
for (const k of [...used.keys(), ...dynamic]) {
  if (IGNORE.has(k)) continue;
  if (!i18n.has(k)) { fail(`missing locale key: ${k}${used.get(k) ? ` (used in ${used.get(k)})` : ''}`); missing++; }
}
console.log(`🌐 Locale: ${used.size + dynamic.length} key references checked, ${missing} missing, ${i18n.keys().length} Arabic strings`);
const arKeys = new Set(i18n.keys());
for (const k of i18n.keys(i18n.locales.en)) if (!k.startsWith('_') && !arKeys.has(k)) warnings.push(`en.json has key not in ar.json: ${k}`);

// 5) placeholder sanity: {vars} in ar and en match
for (const k of i18n.keys(i18n.locales.en)) {
  if (k.startsWith('_') || !arKeys.has(k)) continue;
  const v = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const resolve = (o) => k.split('.').reduce((x, p) => x?.[p], o);
  if (v(resolve(i18n.locales.en)) !== v(resolve(i18n.locales.ar))) warnings.push(`placeholder mismatch in ${k}`);
}

// 6) system registry + dashboard settings schema
{
  const modules = require('../src/config/modules');
  const defaults = require('../src/config/defaults');
  const { loadCommands, loadComponentHandlers } = require('../src/handlers/loader');
  const cmds = loadCommands(); const comps = loadComponentHandlers(cmds);
  for (const m of modules.modules) {
    for (const c of m.commands || []) if (!cmds.has(c)) errors.push(`modules.js: ${m.id} references unknown command /${c}`);
    for (const c of m.components || []) if (!comps.has(c)) errors.push(`modules.js: ${m.id} references unknown component prefix ${c}`);
    if (modules.getPath(defaults, m.path) !== true) errors.push(`modules.js: default for ${m.path} should be true`);
  }
  const schema = require('../src/dashboard/schema').buildSchema([...cmds.keys()]);
  const dynamic = ['cooldowns.', 'permissions.', 'rates.', 'vipTiers.', 'gameRoles.'];
  let checked = 0;
  for (const p of Object.keys(schema)) {
    if (dynamic.some((d) => p.startsWith(d))) continue;
    checked++;
    if (modules.getPath(defaults, p) === undefined) errors.push(`dashboard schema path not in defaults: ${p}`);
  }
  console.log(`🖥️  Dashboard: ${Object.keys(schema).length} editable settings (${checked} checked against defaults), ${modules.modules.length} toggleable systems`);
}

// 7) Render deployment files
{
  const root = path.join(__dirname, '..');
  const yaml = fs.existsSync(path.join(root, 'render.yaml')) ? fs.readFileSync(path.join(root, 'render.yaml'), 'utf8') : '';
  if (!yaml) fail('render.yaml missing');
  for (const k of ['DISCORD_TOKEN', 'CLIENT_ID', 'GUILD_ID', 'DISCORD_CLIENT_SECRET', 'FORTNITE_API_KEY', 'SESSION_SECRET', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'DASHBOARD_URL', 'DB_DRIVER']) {
    if (!new RegExp(`key: ${k}\\b`).test(yaml)) fail(`render.yaml: env var ${k} missing`);
  }
  for (const k of ['DISCORD_TOKEN', 'DISCORD_CLIENT_SECRET', 'FORTNITE_API_KEY', 'TURSO_AUTH_TOKEN']) {
    if (!new RegExp(`key: ${k}\\s*\\n\\s*sync: false`).test(yaml)) fail(`render.yaml: ${k} must be "sync: false" (secret)`);
  }
  if (!/plan: free/.test(yaml) || !/healthCheckPath: \/health/.test(yaml) || !/startCommand: node src\/render\.js/.test(yaml)) fail('render.yaml: plan/healthCheckPath/startCommand');
  const nodeVer = fs.existsSync(path.join(root, '.node-version')) ? fs.readFileSync(path.join(root, '.node-version'), 'utf8').trim() : '';
  if (!/^\d+\.\d+\.\d+$/.test(nodeVer)) fail('.node-version must pin an exact Node version');
  const pkg = require('../package.json');
  if (!pkg.engines?.node || !/</.test(pkg.engines.node)) fail('package.json engines.node needs an upper bound');
  if (!pkg.dependencies.libsql) fail('libsql dependency missing');
  console.log(`☁️  Render: render.yaml OK, Node ${nodeVer} (engines ${pkg.engines.node})`);
}

for (const w of warnings) console.warn('⚠️ ', w);
if (errors.length) { for (const e of errors) console.error('❌', e); console.error(`\n${errors.length} error(s)`); process.exit(1); }
console.log('\n🎉 All validations passed');
db.close();
process.exit(0);
