'use strict';
const fs = require('node:fs');
const path = require('node:path');
const logger = require('../utils/logger');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.js') ? [p] : [];
  });
}

/** Load all command modules: src/commands/<category>/<name>.js */
function loadCommands() {
  const base = path.join(__dirname, '..', 'commands');
  const commands = new Map();
  for (const file of walk(base)) {
    const mod = require(file);
    if (!mod?.data || typeof mod.execute !== 'function') { logger.warn(`[loader] skipped invalid command ${file}`); continue; }
    mod.category = mod.category || path.basename(path.dirname(file));
    mod.file = path.relative(base, file);
    if (commands.has(mod.data.name)) throw new Error(`Duplicate command name: ${mod.data.name}`);
    commands.set(mod.data.name, mod);
  }
  return commands;
}

/** Load event modules: src/events/<name>.js exporting { name, once?, execute(client, ...args) } */
function loadEvents() {
  return walk(path.join(__dirname, '..', 'events')).map((f) => require(f)).filter((e) => e?.name && typeof e.execute === 'function');
}

/** Component handlers registry (buttons/select menus/modals) keyed by customId prefix. */
function loadComponentHandlers(commands) {
  const registry = new Map();
  const register = (mod, src) => {
    if (!mod?.customIdPrefix || typeof mod.handleComponent !== 'function') return;
    for (const p of [].concat(mod.customIdPrefix)) {
      if (registry.has(p)) throw new Error(`Duplicate component prefix "${p}" (${src})`);
      registry.set(p, mod);
    }
  };
  for (const f of walk(path.join(__dirname, '..', 'systems'))) register(require(f), f);
  for (const c of commands.values()) register(c, c.file);
  return registry;
}

module.exports = { loadCommands, loadEvents, loadComponentHandlers, walk };
