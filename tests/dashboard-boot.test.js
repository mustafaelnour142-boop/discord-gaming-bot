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
  assert.match(pub('sw.js'), /const VERSION = 'nexora-zmn-fix-20261231';/);
});

test('visual fixes: guild card solid, hero stable, no floating gear', () => {
  const css = pub('app.css');
  assert.match(css, /\.guild-card\{[^}]*background:linear-gradient\(180deg,#2a0f5e,#170838\);color:#faf7ff/);
  assert.match(css, /\.guild-card \.gname\{[^}]*color:inherit/);
  assert.match(css, /\.badge\.ok\{background:#052e16;border-color:#22c55e;color:#86efac\}/);
  assert.match(css, /#nxGear\{display:none!important\}/);
  assert.doesNotMatch(pub('app.js'), /mountGear|gearBtn/);
  assert.match(css, /\.w-hero\{[^}]*opacity:1;animation:none/);
  assert.match(pub('index.html'), /app\.css\?v=20261231-zmn-fix/);
});

test('header avatar sized, scroll locked with overlays', () => {
  const css = pub('app.css'); const js = pub('app.js');
  assert.match(css, /\.avatar\{width:34px;height:34px;max-width:34px;max-height:34px/);
  assert.match(css, /\.topbar\{[^}]*max-height:calc\(var\(--top-h\)/);
  assert.match(css, /html\.scroll-locked,body\.scroll-locked\{overflow:hidden!important/);
  assert.match(js, /lockScroll\(\)/);
  assert.doesNotMatch(js, /href="#\/settings"/);
});

test('save bar hidden until dirty; toasts keep clear too', () => {
  const css = pub('app.css'); const js = pub('app.js'); const index = pub('index.html');
  // inner wrapper exists so the bar is styled and clickable (pointer-events:auto)
  assert.match(index, /<div class="savebar" id="saveBar" role="status" hidden aria-hidden="true">\s*<div class="inner">/);
  assert.match(css, /\.savebar \.inner\{pointer-events:auto/);
  // one helper syncs bar + body class; no direct class toggles left behind
  assert.match(js, /function setSaveBar\(show\)/);
  assert.match(js, /document\.body\.classList\.toggle\('has-savebar', Boolean\(show\)\)/);
  assert.doesNotMatch(js, /saveBar'\)\.classList\.(toggle|remove)/);
  assert.match(index, /id="saveBar" role="status" hidden/);
  assert.match(css, /body\.has-savebar \.toast-wrap\{bottom:calc\(106px \+ var\(--safe-b\)\)\}/);
  assert.match(css, /\.savebar\[hidden\]\{display:none\}/);
  assert.match(index, /app\.css\?v=20261231-zmn-fix/);
});

test('audit fixes: svg module icons, overlays, scrim, bidi, no emoji modules', () => {
  const css = pub('app.css'); const js = pub('app.js'); const icons = pub('icons.js');
  assert.match(icons, /const MOD_ICON = \{/);
  assert.match(js, /window\.NX_ICONS/);
  assert.match(js, /modIcon\(m\)/);
  assert.doesNotMatch(js, /\$\{m\.emoji\}/);
  assert.match(css, /\.scrim\{display:none\}/);
  assert.match(css, /\.dlg\{position:relative/);
  assert.match(css, /\.switch input\{width:100%;height:100%;min-height:0/);
  assert.match(css, /\.ltr,bdi\{direction:ltr;unicode-bidi:isolate\}/);
  assert.doesNotMatch(js, /gear-scrim/);
  assert.match(js, /sysSearch.*dispatchEvent|dispatchEvent\(new Event\('input'/);
});
