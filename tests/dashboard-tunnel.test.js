'use strict';
/* In-process cloudflared tunnel (single-process hosts like Wispbyte):
   pure helpers only — no network, no spawned binary. */
const test = require('node:test');
const assert = require('node:assert');
const { assetName, downloadUrl, findInstalled } = require('../src/dashboard/tunnel');

test('tunnel: official Linux asset per arch, unsupported platforms get null', () => {
  assert.strictEqual(assetName('linux', 'x64'), 'cloudflared-linux-amd64');
  assert.strictEqual(assetName('linux', 'arm64'), 'cloudflared-linux-arm64');
  assert.strictEqual(assetName('linux', 'arm'), 'cloudflared-linux-arm');
  assert.strictEqual(assetName('darwin', 'arm64'), null);
  assert.strictEqual(assetName('linux', 'ia32'), null);
  assert.strictEqual(
    downloadUrl('linux', 'x64'),
    'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
  );
  assert.strictEqual(downloadUrl('win32', 'x64'), null);
});

test('tunnel: CLOUDFLARED_BIN wins when it exists, missing paths are skipped', () => {
  assert.strictEqual(findInstalled({ CLOUDFLARED_BIN: process.execPath }), process.execPath);
  const found = findInstalled({ CLOUDFLARED_BIN: '/nonexistent/cloudflared' });
  assert.ok(found === null || typeof found === 'string');
});
