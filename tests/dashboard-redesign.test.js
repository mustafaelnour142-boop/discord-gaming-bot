'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pub = path.join(__dirname, '..', 'src', 'dashboard', 'public');
const app = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(pub, 'app.css'), 'utf8');
const i18n = fs.readFileSync(path.join(pub, 'i18n.js'), 'utf8');

test('sidebar groups follow the SaaS spec and keep every page', () => {
  for (const g of ['overview', 'server', 'community', 'notifications', 'ai', 'tools']) assert.match(app, new RegExp(`\\['${g}',`));
  for (const p of ['overview','general','systems','moderation','tickets','channels','logs','welcome','leveling','economy','activities','gameroles','tempvoice','messages','vip','news','ai','aiadmin','aimod','voice','backups']) assert.match(app, new RegExp(`P\\.${p} =`));
});
test('about, servers search and settings sections exist', () => {
  assert.match(app, /function renderAbout/);
  assert.match(app, /guildSearch/);
  for (const s of ['set-server','set-bot','set-developer','set-legal']) assert.match(app, new RegExp(s));
  assert.match(app, /Mustafa Elnour/);
});
test('voice settings live on their own page, not duplicated', () => {
  assert.equal((app.match(/voiceAi\.enabled/g) || []).length, 1);
  assert.match(i18n, /'p\.voice'/);
});
test('premium dark tokens and phone layout', () => {
  assert.match(css, /Premium SaaS rebuild/);
  assert.match(css, /@media\(max-width:860px\)/);
  assert.match(css, /min-height:44px/);
});
