'use strict';
// Extracts locale keys referenced in source via t(...), reply.*(...), UserError(...), eph(...), deny(...)
const fs = require('node:fs');
const path = require('node:path');
const { walk } = require('../src/handlers/loader');
const CALL = /(?:\bt|reply\.(?:ok|info|warn|fail)|UserError|\beph|\bdeny)\(/g;
const KEY = /'([a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+)+)'/g;
function extract() {
  const keys = new Map();
  for (const file of walk(path.join(__dirname, '..', 'src'))) {
    // The dashboard SPA has its own i18n dictionary (src/dashboard/public/i18n.js);
    // its t() keys are not bot locale keys and must not be checked against ar.json.
    if (file.includes(`${path.sep}dashboard${path.sep}public${path.sep}`)) continue;
    const src = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = CALL.exec(src))) {
      // take the argument text up to the matching close paren
      let depth = 1; let i = m.index + m[0].length; const start = i;
      while (i < src.length && depth) { const c = src[i]; if (c === '(') depth++; else if (c === ')') depth--; i++; }
      const args = src.slice(start, i - 1);
      // only first-level string keys (ignore nested calls' settings paths)
      for (const k of args.matchAll(KEY)) if (!k[1].startsWith('../')) keys.set(k[1], path.relative(path.join(__dirname, '..'), file));
    }
  }
  // automod reason keys are returned as plain strings
  for (const file of walk(path.join(__dirname, '..', 'src', 'systems'))) for (const k of fs.readFileSync(file, 'utf8').matchAll(/'(automod\.reasons\.[a-z]+)'/g)) keys.set(k[1], file);
  return keys;
}
module.exports = { extract };
if (require.main === module) { const k = extract(); console.log([...k.keys()].sort().join('\n')); console.error(k.size, 'keys'); }
