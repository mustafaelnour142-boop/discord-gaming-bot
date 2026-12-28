'use strict';
/** 2026-12-28: «Anpassen» professional questions — 12 options max per question, one after another. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const defaults = require('../src/config/defaults');
const { buildSchema, validatePatch } = require('../src/dashboard/schema');
const ob = require('../src/systems/onboardingPrompts');

test('one question each, 12 options max, professional order country→language→age→gender', () => {
  assert.equal(ob.ARAB_COUNTRIES.length, 22); // still the reference list
  const q = ob.buildQuestions({});
  assert.deepEqual(q.map((x) => x.key), ['country', 'language', 'age', 'gender']);
  for (const x of q) {
    assert.ok(x.options.length <= 12, `${x.key} has ${x.options.length} options`);
    for (const o of x.options) { assert.ok(o.emoji, o.title); assert.ok(o.description, o.title); }
  }
  assert.equal(q[0].options.length, 12);
  // every Arab country is named in a region description; continents covered
  const countryText = q[0].options.map((o) => `${o.title} ${o.description}`).join(' ');
  for (const [, n] of ob.ARAB_COUNTRIES) assert.ok(countryText.includes(n), n);
  for (const n of ['أوروبا', 'آسيا', 'أمريكا الشمالية', 'أمريكا الجنوبية', 'أوقيانوسيا']) assert.ok(countryText.includes(n), n);
  assert.equal(q[1].options.length, 12);
  assert.equal(q[1].options[0].title, 'العربية');
  assert.equal(q[1].singleSelect, false); // languages multi-select
  assert.deepEqual(q[2].options.map((o) => o.title), ['أقل من 18', '18+', '22+', '26+', '30+']);
  assert.deepEqual(q[3].options.map((o) => o.title), ['ذكر', 'أنثى', 'أفضل عدم القول']);
  // dropdowns for long lists, cards for age/gender; routing pre-join only
  assert.deepEqual(q.map((x) => x.type), [1, 1, 0, 0]);
  assert.deepEqual(q.map((x) => x.preJoin), [true, true, false, false]);
  assert.equal(ob.buildQuestions({ gender: false, age: false }).length, 2); // dashboard toggles
});

test('settings in defaults + schema + dashboard UI', () => {
  assert.equal(defaults.onboarding.enabled, true);
  const schema = buildSchema([]);
  const ctx = { channels: [], roles: [], commandNames: [], guildId: '999999999999999999' };
  const paths = ['onboarding.enabled', 'onboarding.autoSync', 'onboarding.country', 'onboarding.gender', 'onboarding.age', 'onboarding.language', 'onboarding.required'];
  const out = validatePatch(Object.fromEntries(paths.map((p) => [p, true])), schema, ctx);
  assert.equal(out.length, paths.length);
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'src/dashboard/public/app.js'), 'utf8');
  for (const p of paths) assert.ok(appJs.includes(`'${p}'`), `UI missing ${p}`);
});

function fakeGuild({ enabled = true, prompts = [], manageGuild = true, editLands = true } = {}) {
  const roles = new Map();
  let live = prompts;
  const guild = {
    id: 'g-anpassen-test',
    members: { me: { permissions: { has: () => manageGuild } } },
    roles: {
      everyone: { id: 'everyone' },
      cache: { find: (fn) => [...roles.values()].find(fn) },
      fetch: async () => {},
      create: async ({ name }) => { const r = { id: `r${roles.size + 1}`, name }; roles.set(r.id, r); return r; },
    },
    channels: { cache: new Map(Array.from({ length: 8 }, (_, i) => [`c${i}`, {
      id: `c${i}`, type: 0, permissionsFor: () => ({ has: () => true }),
    }])) },
    fetchOnboarding: async () => ({ enabled, prompts: new Map(live.map((p, i) => [p.id || `live${i}`, {
      ...p, options: new Map((Array.isArray(p.options) ? p.options : [...p.options.values()]).map((o, j) => [o.id || `o${j}`, {
        ...o, roles: o.roles instanceof Map ? o.roles : new Map((o.roles || []).map((r) => [r, r])),
        channels: o.channels instanceof Map ? o.channels : new Map(),
      }])),
    }])), defaultChannels: new Map() }),
    editOnboarding: async (edit) => { guild.edited = edit; if (editLands) live = edit.prompts; },
    _roles: roles,
  };
  return guild;
}
const prompt = (id, title, options = []) => ({
  id, title, singleSelect: true, required: false, inOnboarding: true, type: 0,
  options: new Map(options.map((o, i) => [`o${i}`, { id: `o${i}`, title: o, description: null, roles: new Map([[`role-${o}`, `role-${o}`]]), channels: new Map() }])),
});

test('sync replaces old country/language prompts, keeps games prompt, creates roles', async () => {
  const guild = fakeGuild({ prompts: [prompt('p1', 'من وين انت؟', ['السودان', 'مصر']), prompt('p2', 'إيش لعبتك المفضلة؟', ['Fortnite'])] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, true);
  assert.equal(r.questions, 4); // one question each, 12 options max, no split parts
  assert.equal(r.kept, 1);
  const titles = guild.edited.prompts.map((p) => p.title);
  assert.ok(titles.includes('إيش لعبتك المفضلة؟'));
  assert.ok(!titles.includes('من وين انت؟')); // replaced, not duplicated
  for (const x of ob.buildQuestions({})) assert.ok(titles.includes(x.title), x.title);
  // every new prompt/option carries an id (Discord requires one even for new)
  for (const p of guild.edited.prompts) {
    assert.ok(p.id, p.title);
    assert.ok(p.options.length <= ob.MAX_OPTIONS, p.title);
    for (const o of p.options) assert.ok(o.id, `${p.title} / ${o.title}`);
  }
  assert.ok(r.createdRoles >= 30);
  assert.ok([...guild._roles.values()].some((x) => x.name === '🇸🇩 السودان ومصر'));
  assert.ok([...guild._roles.values()].some((x) => x.name === '🗣️ العربية'));
});

test('sync skips guilds where onboarding is off (unless forced by admin)', async () => {
  const guild = fakeGuild({ enabled: false });
  const r = await ob.sync(guild);
  assert.equal(r.ok, false);
  assert.equal(r.skipped, 'onboardingOff');
  assert.equal(guild.edited, undefined); // no roles/prompts created silently
});

// Live failure 2026-12-28 (UCHIHA CLAN): old questions stayed, zero new roles.
// Root cause: invite permissions lacked ManageGuild, which Discord's
// onboarding API requires even to READ prompts, and the skip was log-only.
test('no Manage Server: sync stops before roles and reports noPermission', async () => {
  const guild = fakeGuild({ manageGuild: false, prompts: [prompt('p1', 'من وين انت؟', ['الخليج', 'الشام'])] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, false);
  assert.equal(r.skipped, 'noPermission');
  assert.equal(guild._roles.size, 0);
  assert.equal(guild.edited, undefined);
  const { execFileSync } = require('node:child_process');
  const out = execFileSync(process.execPath, ['scripts/invite-url.js'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.ok(out.includes('permissions=1374816824566'), out); // invite now carries ManageGuild
});

test('prompts exist but enabled=false: still replaced, flag not flipped', async () => {
  const guild = fakeGuild({ enabled: false, prompts: [
    prompt('p1', 'منطقتك؟', ['الخليج', 'الشام', 'أوروبا']), // neutral title, region answers
    prompt('p2', 'لغتك؟', ['العربية', 'الإنجليزية']),
    prompt('p3', 'إيش لعبتك المفضلة؟', ['Fortnite', 'Roblox']),
  ] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, true);
  assert.equal(r.deletedOld, 2); // «احذف القديم»: old copies deleted, none kept
  assert.equal(r.kept, 1); // games prompt kept, region+language replaced
  assert.equal(guild.edited.enabled, false);
  const titles = guild.edited.prompts.map((p) => p.title);
  assert.ok(!titles.includes('منطقتك؟') && !titles.includes('لغتك؟'));
  assert.ok(titles.includes('إيش لعبتك المفضلة؟'));
  for (const x of ob.buildQuestions({})) assert.ok(titles.includes(x.title), x.title);
});

test('old prompts with spelling variants are deleted too, games survive', async () => {
  const guild = fakeGuild({ prompts: [
    prompt('p1', 'اختر منطقتك', ['شمال افريقيا', 'الشرق الاوسط', 'اوروبا']),
    prompt('p2', 'بتتكلم ايه؟', ['عربى', 'انجليزى']),
    prompt('p3', 'إيش لعبتك المفضلة؟', ['Fortnite', 'Free Fire', 'Roblox']),
  ] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, true);
  assert.equal(r.deletedOld, 2);
  const titles = guild.edited.prompts.map((p) => p.title);
  assert.deepEqual(titles.filter((t) => !ob.buildQuestions({}).some((x) => x.title === t)), ['إيش لعبتك المفضلة؟']);
});

test('edit that does not land is reported, not claimed as synced', async () => {
  const guild = fakeGuild({ editLands: false, prompts: [prompt('p1', 'من وين انت؟', ['السودان'])] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, false);
  assert.equal(r.skipped, 'verifyFailed');
});

// Live failure 2026-12-28 #2 (UCHIHA CLAN): Manage Server granted, PR #52
// live, /setup anpassen still returned editFailed and old questions stayed.
// Root cause: Discord caps an onboarding prompt at 12 options; the country
// prompt had 29 and language 20, so the whole PUT was rejected. New options
// also went out without ids, and default channels were never checked for
// the 7-total / 5-sendable constraint.
test('edit failure surfaces the exact Discord reason, not bare editFailed', async () => {
  const guild = fakeGuild({ prompts: [prompt('p1', 'من وين انت؟', ['الخليج', 'الشام'])] });
  guild.editOnboarding = async () => {
    const e = new Error('Invalid Form Body');
    e.code = 50035;
    e.rawError = { errors: { prompts: { 0: { options: { _errors: [{ code: 'BASE_TYPE_MAX_LENGTH', message: 'Must be 12 or fewer in length.' }] } } } } };
    throw e;
  };
  const r = await ob.sync(guild, { force: true });
  assert.equal(r.ok, false);
  assert.equal(r.skipped, 'editFailed');
  assert.match(r.error, /50035/);
  assert.match(r.error, /12 or fewer/);
});

test('default channels repaired to 7 total / 5 sendable before editing', async () => {
  const guild = fakeGuild({ enabled: false, prompts: [prompt('p1', 'من وين انت؟', ['الخليج'])] });
  const r = await ob.sync(guild, { force: true });
  assert.equal(r.ok, true);
  assert.equal(guild.edited.enabled, true);
  assert.ok(guild.edited.defaultChannels.length >= 7);
});

test('not enough sendable channels: clear preflight error, no roles created', async () => {
  const guild = fakeGuild({ enabled: false, prompts: [prompt('p1', 'من وين انت؟', ['الخليج'])] });
  guild.channels.cache = new Map([['c0', { id: 'c0', type: 0, permissionsFor: () => ({ has: () => true }) }]]);
  const r = await ob.sync(guild, { force: true });
  assert.equal(r.ok, false);
  assert.equal(r.skipped, 'defaultChannels');
  assert.match(r.error, /7 قنوات/);
  assert.equal(guild._roles.size, 0);
  assert.equal(guild.edited, undefined);
});

// Mustafa (2026-12-28): «خلي كل سؤال يظهر بعد الآخر» + professional look
// like other servers: one logical sequence, age/gender post-join.
test('all questions appear one after another in one logical sequence', async () => {
  const guild = fakeGuild({ prompts: [
    prompt('p1', 'متى تلعب عادة؟', ['بالليل']),
    prompt('p2', 'وش لغتك؟', ['العربية', 'English']),
    prompt('p3', 'إيش لعبتك المفضلة؟', ['Fortnite']),
    prompt('p4', 'وش الجهاز اللي تلعب عليه؟', ['PS5']),
  ] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, true);
  assert.deepEqual(guild.edited.prompts.map((p) => p.title), [
    'إيش لعبتك المفضلة؟',
    ob.TITLES.country, ob.TITLES.language,
    'وش الجهاز اللي تلعب عليه؟', 'متى تلعب عادة؟',
    ob.TITLES.age, ob.TITLES.gender,
  ]);
  const byTitle = Object.fromEntries(guild.edited.prompts.map((p) => [p.title, p]));
  assert.equal(byTitle[ob.TITLES.country].inOnboarding, true);
  assert.equal(byTitle[ob.TITLES.language].inOnboarding, true);
  assert.equal(byTitle[ob.TITLES.age].inOnboarding, false); // post-join
  assert.equal(byTitle[ob.TITLES.gender].inOnboarding, false); // post-join
  for (const p of guild.edited.prompts) assert.ok(p.options.length <= 12, p.title);
});

// Live failure 2026-12-28: TOO_MANY_ONBOARDING_PROMPTS — total prompts
// (kept manual + new) must never exceed Discord's cap.
test('total prompts capped at MAX_PROMPTS, new questions always included', async () => {
  const many = Array.from({ length: 12 }, (_, i) => prompt('k' + i, 'سؤال إضافي ' + i, ['خيار']));
  const guild = fakeGuild({ prompts: [prompt('p0', 'إيش لعبتك المفضلة؟', ['Fortnite']), ...many] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, true);
  assert.ok(guild.edited.prompts.length <= ob.MAX_PROMPTS, guild.edited.prompts.length);
  for (const t of Object.values(ob.TITLES)) assert.ok(guild.edited.prompts.some((p) => p.title === t), t);
});
