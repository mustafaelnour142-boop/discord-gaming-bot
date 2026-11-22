'use strict';
// Combined Render entry (bot + dashboard in one process): PORT/0.0.0.0, /health, public URL from RENDER_EXTERNAL_URL,
// keep-alive scheduling and graceful SIGTERM. Discord is stubbed (tests/fixtures/offline-discord.js).
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

test('render entry: one process serves /health + dashboard, self-ping configured, graceful SIGTERM', async () => {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'render-test-'));
  const env = {
    ...process.env,
    DISCORD_TOKEN: 'offline-test-token', CLIENT_ID: '123456789012345678', DISCORD_CLIENT_SECRET: '',
    PORT: String(port), RENDER: 'true', RENDER_EXTERNAL_URL: `http://127.0.0.1:${port}`, DASHBOARD_URL: '',
    DATABASE_PATH: path.join(tmp, 'bot.sqlite'), BACKUP_DIR: path.join(tmp, 'backups'), SESSION_SECRET: 'test-secret', LOG_LEVEL: 'info',
  };
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'offline-discord.js'), path.join(__dirname, '..', 'src', 'render.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  try {
    let health = null;
    for (let i = 0; i < 100 && !health; i++) {
      await new Promise((r) => setTimeout(r, 100));
      try { const r = await fetch(`http://127.0.0.1:${port}/health`); health = { status: r.status, body: await r.json() }; } catch { /* not up */ }
    }
    assert.ok(health, `server did not start:\n${out}`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.ok, true);
    assert.strictEqual(health.body.bot.ready, false); // offline stub never becomes ready – still healthy within the grace period
    assert.ok(['sqlite', 'libsql'].includes(health.body.db.driver));
    const meta = await (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
    assert.strictEqual(meta.publicUrl, `http://127.0.0.1:${port}`, 'public URL falls back to RENDER_EXTERNAL_URL');
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.strictEqual(page.status, 200, 'dashboard SPA served from the same process');
    assert.match(out, /\[keepalive\] self-ping http:\/\/127\.0\.0\.1:\d+\/health every 10 min/);
    assert.match(out, /listening on http:\/\/0\.0\.0\.0:/);
    assert.doesNotMatch(out, /offline-test-token|test-secret/, 'secrets are never logged');
    const code = await new Promise((res) => { child.once('exit', res); child.kill('SIGTERM'); });
    assert.strictEqual(code, 0, `graceful exit expected:\n${out}`);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
