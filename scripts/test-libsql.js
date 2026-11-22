#!/usr/bin/env node
'use strict';
/**
 * Runs the whole test-suite on the libsql driver.
 *  1) local libsql file mode (always)
 *  2) embedded-replica mode against a throw-away local `sqld` (libSQL server = what Turso runs) when the
 *     binary is available: set SQLD_BIN=/path/to/sqld (download: github.com/tursodatabase/libsql/releases, "libsql-server").
 *     Each test file gets its own fresh sqld so files cannot see each other's data.
 * No Turso account or network credentials are needed.
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const root = path.join(__dirname, '..');
const files = fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('tests', f));
const baseEnv = { ...process.env, DB_DRIVER: 'libsql' };
delete baseEnv.TURSO_DATABASE_URL; delete baseEnv.TURSO_AUTH_TOKEN; delete baseEnv.LIBSQL_URL;

function runNodeTest(fileList, env) {
  const r = spawnSync(process.execPath, ['--require', './tests/fixtures/test-env.js', '--test', ...fileList], { cwd: root, env, encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  const num = (k) => Number((out.match(new RegExp(`(?:ℹ|#) ${k} (\\d+)`)) || [])[1] || 0); // spec (TTY/Node 24) or TAP (Node 22)
  return { code: r.status, pass: num('pass'), fail: num('fail'), out };
}

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitHealth(port) {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('sqld did not start');
}

(async () => {
  let failed = false;
  console.log('▶ libsql (local file mode)');
  const local = runNodeTest(files, baseEnv);
  console.log(`  pass ${local.pass}  fail ${local.fail}`);
  if (local.code !== 0) { failed = true; console.log(local.out); }

  const bin = process.env.SQLD_BIN;
  if (!bin || !fs.existsSync(bin)) {
    console.log('▷ embedded-replica mode skipped (set SQLD_BIN to a libsql-server `sqld` binary to enable)');
    process.exit(failed ? 1 : 0);
  }
  console.log('▶ libsql embedded replica ↔ local sqld (per test file)');
  let pass = 0; let fail = 0;
  for (const f of files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqld-'));
    const port = await freePort();
    const proc = spawn(bin, ['--http-listen-addr', `127.0.0.1:${port}`, '--db-path', path.join(dir, 'data')], { stdio: 'ignore' });
    try {
      await waitHealth(port);
      const r = runNodeTest([f], { ...baseEnv, TEST_LIBSQL_URL: `http://127.0.0.1:${port}` });
      pass += r.pass; fail += r.fail;
      console.log(`  ${r.code === 0 ? '✔' : '✖'} ${f}  (pass ${r.pass}, fail ${r.fail})`);
      if (r.code !== 0) { failed = true; console.log(r.out); }
    } finally {
      proc.kill('SIGKILL');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log(`  total pass ${pass}  fail ${fail}`);
  process.exit(failed ? 1 : 0);
})();
