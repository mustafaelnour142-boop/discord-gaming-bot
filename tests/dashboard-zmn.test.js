'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pub = path.join(__dirname, '..', 'src', 'dashboard', 'public');
const app = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(pub, 'app.css'), 'utf8');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const backend = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard', 'app.js'), 'utf8');

test('ZMN literal layout tokens, purple accent, phone drawer', () => {
  assert.match(css, /ZMN literal rebuild/);
  assert.match(css, /--bg:#050607/);
  assert.match(css, /--surface:#111214/);
  assert.match(css, /--line:#26282c/);
  assert.match(css, /--a1:#a855f7/);
  assert.match(css, /width:min\(85vw,320px\)/);
  assert.match(css, /\.topbar\{height:56px/);
});

test('profile hub pages and real-data profile API', () => {
  for (const p of ['premium', 'collection', 'shop', 'wallet', 'community']) assert.match(app, new RegExp(`#/profile/${p}`));
  assert.match(app, /PROFILE HUB/);
  assert.match(app, /profile-cover/);
  assert.match(backend, /\/api\/me\/profile/);
  assert.match(backend, /guildsOf/);
});

test('overview follows ZMN sections', () => {
  for (const h of ['Server Statistics', 'Your Stats', 'Server health', 'Module Management', 'Server Analytics', 'Compare periods']) assert.match(app, new RegExp(h));
  assert.doesNotMatch(app, /premium-banner/);
});

test('guild filters, compact language select, single footer', () => {
  assert.match(app, /data-gfilter="all"/);
  assert.match(app, /lang-select/);
  assert.doesNotMatch(app, /lang-pill/);
  assert.doesNotMatch(html, /<footer/);
});

test('audit fixes: aliases, Latin digits, readable buttons, no duplicates', () => {
  for (const a of ['modules', 'protection', 'commands', 'levels', 'events', 'games', 'embed']) assert.match(app, new RegExp(`${a}: '`));
  assert.match(app, /PAGE_ALIASES\[m\[2\]\]/);
  assert.match(app, /numberingSystem: 'latn'/);
  assert.match(css, /body \.btn\.btn-primary[^}]*color:#fff/);
  assert.match(css, /\.collapse-btn\{display:none\}/);
  assert.doesNotMatch(app, /side-premium|premiumBanner|mountGear|id="themeBtn"|settingsLogout/);
  assert.match(app, /guildEmpty/);
  assert.match(app, /MODULE_PAGE\[m\.id\]/);
  assert.doesNotMatch(app, /GEMINI_API_KEY/);
  assert.match(backend, /سيرفر غير متاح حالياً/);
});
