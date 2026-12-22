'use strict';
// Automatic scheduled backups: due-check, retention, manual backups untouched, restore round-trip.
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');

const H = 3600_000;

test('auto backup: created when due, skipped while fresh, taken again after 24h', () => {
  const g = 'g-auto';
  settings.set(g, 'theme', 'light');
  repo.members.addCoins(g, 'u', 321);
  const t0 = Date.now();

  const first = repo.backup.autoBackupIfDue(g, { nowMs: t0 });
  assert.strictEqual(first.created, true);
  assert.match(first.file, /^guild-g-auto-auto-.*\.json$/);

  const fresh = repo.backup.autoBackupIfDue(g, { nowMs: t0 + 23 * H });
  assert.strictEqual(fresh.created, false, 'no duplicate within 24h (restart-safe)');

  const due = repo.backup.autoBackupIfDue(g, { nowMs: t0 + 24 * H });
  assert.strictEqual(due.created, true);
  assert.strictEqual(repo.backup.list(g).filter((b) => b.created_by === 'auto').length, 2);
});

test('auto backup payload restores (round-trip through the stored DB copy)', () => {
  const g = 'g-auto-restore';
  settings.set(g, 'theme', 'light');
  repo.members.addCoins(g, 'u', 500);
  const { file } = repo.backup.autoBackupIfDue(g, { nowMs: Date.now() });

  repo.members.addCoins(g, 'u', 1000);
  settings.set(g, 'theme', 'dark');
  const data = repo.backup.readFile(file);
  assert.ok(data && repo.backup.validate(data), 'stored payload validates incl. checksum');
  repo.backup.importGuild(g, data);
  assert.strictEqual(repo.members.get(g, 'u').coins, 500);
  assert.strictEqual(settings.get(g).theme, 'light');
});

test('retention keeps newest 7 auto backups and never prunes manual ones', async () => {
  const g = 'g-auto-keep';
  const manual = await repo.backup.createBackup(g, 'owner-1');
  const manualName = manual.jsonFile.split('/').pop();
  const t0 = Date.now();
  for (let i = 0; i < 9; i++) repo.backup.autoBackupIfDue(g, { nowMs: t0 + i * 25 * H });
  const rows = repo.backup.list(g);
  assert.strictEqual(rows.filter((b) => b.created_by === 'auto').length, 7);
  assert.ok(rows.some((b) => b.file === manualName && b.created_by === 'owner-1'), 'manual backup kept');
  // Other guilds are not pruned by this guild's retention.
  repo.backup.autoBackupIfDue('g-auto-other', { nowMs: t0 });
  assert.strictEqual(repo.backup.list('g-auto-other').length, 1);
});
