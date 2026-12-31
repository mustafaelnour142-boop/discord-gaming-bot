'use strict';
/** ZMN staff system: pure helpers only (scoreAnswers, formatHours, shiftTotals, normalizeAnswers, configuredStaffRoles). No DB, no Discord. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const staff = require('../src/systems/staff');

const H = 3600000;
const long = 'x'.repeat(150);

test('scoreAnswers: empty / blank answers score 0', () => {
  assert.strictEqual(staff.scoreAnswers([], []), 0);
  assert.strictEqual(staff.scoreAnswers([''], ['q']), 0);
  assert.strictEqual(staff.scoreAnswers(['   ', '\n\t'], ['a', 'b']), 0);
  assert.strictEqual(staff.scoreAnswers(null, ['q']), 0);
});

test('scoreAnswers: full-length answers score 100, partial completeness scales', () => {
  assert.strictEqual(staff.scoreAnswers([long], ['q']), 100);
  assert.strictEqual(staff.scoreAnswers(['x'.repeat(600)], ['q']), 100, 'capped at 100');
  assert.strictEqual(staff.scoreAnswers([long, ''], ['a', 'b']), 50, 'one of two answered');
  assert.strictEqual(staff.scoreAnswers([long], ['a', 'b', 'c', 'd']), 25, 'missing answers count as 0');
});

test('scoreAnswers: short answers earn base + length fraction, longer beats shorter', () => {
  assert.strictEqual(staff.scoreAnswers(['yes'], ['q']), 41); // 0.4 + 0.6*(3/150)
  const short = staff.scoreAnswers(['a short answer'], ['q']);
  const medium = staff.scoreAnswers(['y'.repeat(75)], ['q']);
  assert.ok(short < medium && medium < 100, `${short} < ${medium} < 100`);
});

test('scoreAnswers: accepts {answer}[] and {question: answer} shapes', () => {
  assert.strictEqual(staff.scoreAnswers([{ question: 'q', answer: long }], ['q']), 100);
  assert.strictEqual(staff.scoreAnswers({ a: long, b: '' }, ['a', 'b']), 50);
});

test('normalizeAnswers: aligns strings, objects and maps; junk becomes []', () => {
  assert.deepStrictEqual(staff.normalizeAnswers(['a', 'b'], ['q1', 'q2']), ['a', 'b']);
  assert.deepStrictEqual(staff.normalizeAnswers([{ answer: 'a' }, {}], []), ['a', '']);
  assert.deepStrictEqual(staff.normalizeAnswers({ q1: 'a' }, ['q1', 'q2']), ['a', '']);
  assert.deepStrictEqual(staff.normalizeAnswers(null), []);
  assert.deepStrictEqual(staff.normalizeAnswers('nope'), []);
});

test('formatHours: minutes, whole hours, mixed, invalid', () => {
  assert.strictEqual(staff.formatHours(0), '0m');
  assert.strictEqual(staff.formatHours(-5000), '0m');
  assert.strictEqual(staff.formatHours(NaN), '0m');
  assert.strictEqual(staff.formatHours(undefined), '0m');
  assert.strictEqual(staff.formatHours(30000), '0m', 'under a minute floors to 0m');
  assert.strictEqual(staff.formatHours(45 * 60000), '45m');
  assert.strictEqual(staff.formatHours(H), '1h');
  assert.strictEqual(staff.formatHours(1.5 * H), '1h 30m');
  assert.strictEqual(staff.formatHours(2 * H + 5 * 60000), '2h 5m');
  assert.strictEqual(staff.formatHours(25 * H), '25h');
});

test('shiftTotals: sums closed + open shifts, clips to window, sorts desc', () => {
  const nowMs = 100 * H; const since = 90 * H;
  const rows = [
    { user_id: '1', clock_in: 95 * H, clock_out: 97 * H }, // 2h closed
    { user_id: '1', clock_in: 99 * H, clock_out: null }, // 1h open, counts to now
    { user_id: '2', clock_in: 89 * H, clock_out: 91 * H }, // clipped to 1h inside window
    { user_id: '3', clock_in: 80 * H, clock_out: 85 * H }, // entirely before window
    { user_id: '4', clock_in: 101 * H, clock_out: null }, // starts in the future
  ];
  assert.deepStrictEqual(staff.shiftTotals(rows, { since, nowMs }), [
    { userId: '1', ms: 3 * H, shifts: 2 },
    { userId: '2', ms: 1 * H, shifts: 1 },
  ]);
});

test('shiftTotals: empty / missing rows', () => {
  assert.deepStrictEqual(staff.shiftTotals([], { since: 0, nowMs: H }), []);
  assert.deepStrictEqual(staff.shiftTotals(null, { since: 0, nowMs: H }), []);
  assert.deepStrictEqual(staff.shiftTotals(undefined), []);
});

test('configuredStaffRoles: accept role + attendance staff roles, deduped, never manager roles', () => {
  const s = {
    staff: { managerRoles: ['m1'] },
    applications: { acceptRoleId: 'a' },
    attendance: { staffRoles: ['b', 'a', 'c'] },
  };
  assert.deepStrictEqual(staff.configuredStaffRoles(s), ['a', 'b', 'c']);
  assert.deepStrictEqual(staff.configuredStaffRoles({}), []);
  assert.deepStrictEqual(staff.configuredStaffRoles(), []);
  assert.deepStrictEqual(staff.configuredStaffRoles({ applications: {}, attendance: {} }), []);
});

test('component contract: prefix app, modal question cap 5', () => {
  assert.strictEqual(staff.customIdPrefix, 'app');
  assert.strictEqual(staff.MAX_QUESTIONS, 5);
  assert.strictEqual(typeof staff.handleComponent, 'function');
});
