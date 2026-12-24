'use strict';
/* Dashboard boot resilience: no endless splash. Static checks on the shipped
   client files (the SPA has no DOM test harness): API timeout, non-blocking
   prefs sync, splash watchdog + retry, localized timeout message. */
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');

const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard', 'public', f), 'utf8');

test('every shipped dashboard script parses (a syntax error = endless splash)', () => {
  const vm = require('node:vm');
  const dir = path.join(__dirname, '..', 'src', 'dashboard', 'public');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    assert.doesNotThrow(() => new vm.Script(pub(f), { filename: f }), f);
  }
});

test('api() has a hard timeout via AbortController', () => {
  const app = pub('app.js');
  assert.match(app, /async function api\(path, \{ method = 'GET', body, timeout = 20_000 \} = \{\}\)/);
  assert.match(app, /new AbortController\(\)/);
  assert.match(app, /signal: ctrl\.signal/);
  assert.match(app, /e\.code = ctrl\.signal\.aborted \? 'TIMEOUT' : 'NETWORK'/);
  // Long operations opt into a longer budget instead of failing at 20s.
  assert.ok((app.match(/timeout: 120_000/g) || []).length >= 5, 'long ops have 120s timeout');
});

test('boot path: session+meta in parallel, prefs sync does not block splash', () => {
  const app = pub('app.js');
  assert.match(app, /Promise\.all\(\[api\('\/api\/me'\), S\.meta \? Promise\.resolve\(S\.meta\) : api\('\/api\/meta'\)\]\)/);
  assert.match(app, /if \(!S\.metaPrefs\) \{ S\.metaPrefs = true; pullPrefs\(\); \}/);
  assert.doesNotMatch(app, /await pullPrefs\(\)/);
});

test('splash watchdog offers retry after 15s', () => {
  const boot = pub('boot.js');
  assert.match(boot, /setTimeout\(function \(\) \{[\s\S]*?splashRetry[\s\S]*?\}, 15000\)/);
  assert.match(boot, /location\.reload\(\)/);
  const index = pub('index.html');
  assert.match(index, /<button class="splash-retry" id="splashRetry" type="button" hidden>/);
  assert.match(pub('app.css'), /\.splash-retry \{/);
});

test('timeout message exists in ar/en/de and SW cache version bumped', () => {
  const i18n = pub('i18n.js');
  assert.strictEqual((i18n.match(/'e\.timeout':/g) || []).length, 3);
  assert.match(pub('sw.js'), /const VERSION = 'nexora-fix1-20261224';/);
});

test('visual fixes: guild card + gear panel solid, hero stable', () => {
  const css = pub('app.css');
  assert.match(css, /\.guild-card\{background:linear-gradient\(180deg,#2a0a52,#150736\)!important;color:#faf5ff!important/);
  assert.match(css, /\.guild-card \.gname\{color:inherit!important;opacity:1!important/);
  assert.match(css, /\.guild-card \.badge\.ok\{background:#052e16!important;color:#86efac!important/);
  assert.match(css, /\.gear-panel\{background:#150736!important;color:#faf5ff!important;backdrop-filter:none!important/);
  assert.match(css, /\.w-hero\{opacity:1!important;animation:none!important/);
  assert.match(pub('index.html'), /app\.css\?v=20261224-fix1/);
});
