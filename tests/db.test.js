'use strict';
// Database driver layer: runs on every driver (sqlite / libsql local / libsql embedded replica ↔ sqld).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'db-test-'));
process.env.BACKUP_DIR = path.join(tmp, 'backups');
const db = require('../src/db');
const file1 = path.join(tmp, 'a.db');
db.init(file1);
const repo = require('../src/db/repositories');

test.after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('driver info and repository-compatible statement API', () => {
  const info = db.info();
  assert.ok(['sqlite', 'libsql'].includes(info.driver));
  const c = db.get();
  c.exec('CREATE TABLE IF NOT EXISTS t_api (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, value TEXT)');
  const id = c.prepare('INSERT INTO t_api (key, value) VALUES (@key, @value)').run({ key: 'k1', value: 'v1' }).lastInsertRowid;
  assert.strictEqual(Number(id), 1);
  const row = c.prepare('SELECT * FROM t_api WHERE id = ?').get(id);
  assert.deepStrictEqual(Object.keys(row), ['id', 'key', 'value'], 'no _metadata / upper-case keys leak');
  assert.strictEqual(c.prepare('SELECT value FROM t_api WHERE key = :k').pluck().get({ k: 'k1' }), 'v1');
  assert.strictEqual(c.prepare('SELECT count(*) FROM t_api').pluck().get(), 1);
  assert.strictEqual(typeof c.pragma('data_version', { simple: true }), 'number');
  assert.strictEqual(c.prepare('SELECT * FROM t_api WHERE id = ?').get(999), undefined);
});

test('read-your-writes stays correct across many get() calls (replica snapshot regression)', () => {
  for (let i = 0; i < 25; i++) {
    repo.members.addCoins('g-db', 'u1', 2);
    assert.strictEqual(repo.members.get('g-db', 'u1').coins, (i + 1) * 2);
  }
  const tx = repo.members; // transactions with reads inside
  db.get().transaction(() => { tx.addCoins('g-db', 'u2', 5); assert.strictEqual(tx.get('g-db', 'u2').coins, 5); })();
  assert.throws(() => db.get().transaction(() => { tx.addCoins('g-db', 'u3', 5); throw new Error('rollback'); })());
  assert.strictEqual(db.get().prepare('SELECT count(*) n FROM members WHERE user_id = ?').get('u3').n, 0);
});

test('backups survive losing the backup folder (stored in the DB)', async () => {
  repo.settings.set('g-db', 'theme', 'light');
  const { jsonFile } = await repo.backup.createBackup('g-db', 'u1');
  const name = path.basename(jsonFile);
  fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true }); // Render free: disk wiped on restart
  const data = repo.backup.readFile(name);
  assert.ok(data && repo.backup.validate(data));
  assert.strictEqual(data.guildId, 'g-db');
  assert.ok(!('data' in repo.backup.list('g-db')[0]), 'list() does not ship payloads');
  assert.strictEqual(repo.backup.readFile('../../etc/passwd'), null);
});

test('data and dashboard sessions persist when the local file is lost (remote mode) / reopened (local)', () => {
  repo.dashboard.saveSession('sess-1', { user: { id: '1' } }, 60_000);
  repo.settings.set('g-db', 'prefixNote', 'kept');
  db.close();
  repo.settings.resetCacheState();
  let reopen = file1;
  if (db.info().replica || process.env.TURSO_DATABASE_URL) {
    // Embedded replica: delete the replica entirely – everything must come back from the remote primary.
    for (const f of fs.readdirSync(tmp)) if (f.startsWith('a.db')) fs.rmSync(path.join(tmp, f), { force: true });
    reopen = path.join(tmp, 'fresh-replica.db');
  }
  db.init(reopen);
  assert.deepStrictEqual(repo.dashboard.getSession('sess-1'), { user: { id: '1' } });
  assert.strictEqual(repo.settings.get('g-db').prefixNote, 'kept');
  assert.strictEqual(repo.members.get('g-db', 'u1').coins, 50);
  const versions = db.get().prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
  assert.deepStrictEqual(versions, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
});

test('SESSION_SECRET: session ids hashed and session data encrypted at rest', () => {
  const session = require('../src/dashboard/session');
  const { dashboard } = require('../src/db/repositories');
  const sid = session.randomId();
  const codec = session.sessionCodec('s3cret');
  dashboard.saveSession(codec.id(sid), codec.encode({ user: { id: '42' }, accessToken: 'oauth-token-value' }), 60_000);
  assert.strictEqual(dashboard.getSession(sid), null, 'raw cookie id is not the DB key');
  const raw = db.get().prepare('SELECT data FROM dashboard_sessions WHERE id = ?').get(codec.id(sid)).data;
  assert.doesNotMatch(raw, /oauth-token-value|"42"/, 'nothing readable at rest');
  assert.deepStrictEqual(codec.decode(dashboard.getSession(codec.id(sid))), { user: { id: '42' }, accessToken: 'oauth-token-value' });
  assert.strictEqual(session.sessionCodec('other').decode(dashboard.getSession(codec.id(sid))), null, 'wrong secret → no session');
  const plain = session.sessionCodec('');
  assert.strictEqual(plain.enabled, false);
  assert.strictEqual(plain.id(sid), sid);
});
