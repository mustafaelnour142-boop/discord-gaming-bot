'use strict';
/** 2026-12-28: «Anpassen» questions — all Arab countries + continents, gender, age brackets, top-20 languages. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const defaults = require('../src/config/defaults');
const { buildSchema, validatePatch } = require('../src/dashboard/schema');
const ob = require('../src/systems/onboardingPrompts');

test('country = 22 Arab countries + continents, gender, age brackets, 20 languages incl. Arabic', () => {
  assert.equal(ob.ARAB_COUNTRIES.length, 22);
  const names = ob.ARAB_COUNTRIES.map(([, n]) => n);
  for (const n of ['السودان', 'مصر', 'السعودية', 'المغرب', 'فلسطين', 'اليمن']) assert.ok(names.includes(n), n);
  assert.equal(ob.LANGUAGES.length, 20);
  assert.equal(ob.LANGUAGES[0][1], 'العربية');
  const q = ob.buildQuestions({});
  assert.deepEqual(q.map((x) => x.key), ['country', 'gender', 'age', 'language']);
  assert.equal(q[0].options.length, 22 + ob.CONTINENTS.length);
  assert.ok(q[0].options.some((o) => o.title === 'أوروبا'));
  assert.deepEqual(q[1].options.map((o) => o.title), ['ذكر', 'أنثى', 'أفضل عدم القول']);
  assert.deepEqual(q[2].options.map((o) => o.title), ['أقل من 18', '18+', '22+', '26+', '30+']);
  assert.equal(q[3].options.length, 20);
  assert.equal(q[3].singleSelect, false); // languages multi-select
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
      cache: { find: (fn) => [...roles.values()].find(fn) },
      fetch: async () => {},
      create: async ({ name }) => { const r = { id: `r${roles.size + 1}`, name }; roles.set(r.id, r); return r; },
    },
    channels: { cache: new Map() },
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
  options: new Map(options.map((o, i) => [`o${i}`, { id: `o${i}`, title: o, description: null, roles: new Map(), channels: new Map() }])),
});

test('sync replaces old country/language prompts, keeps games prompt, creates roles', async () => {
  const guild = fakeGuild({ prompts: [prompt('p1', 'من وين انت؟', ['السودان', 'مصر']), prompt('p2', 'إيش لعبتك المفضلة؟', ['Fortnite'])] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, true);
  assert.equal(r.questions, 4);
  assert.equal(r.kept, 1);
  const titles = guild.edited.prompts.map((p) => p.title);
  assert.ok(titles.includes('إيش لعبتك المفضلة؟'));
  assert.ok(!titles.includes('من وين انت؟')); // replaced, not duplicated
  assert.ok(titles.includes(ob.TITLES.country) && titles.includes(ob.TITLES.gender)
    && titles.includes(ob.TITLES.age) && titles.includes(ob.TITLES.language));
  assert.ok(r.createdRoles >= 50);
  assert.ok([...guild._roles.values()].some((x) => x.name === '🇸🇩 السودان'));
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
  for (const t of Object.values(ob.TITLES)) assert.ok(titles.includes(t), t);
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
  assert.deepEqual(titles.filter((t) => !Object.values(ob.TITLES).includes(t)), ['إيش لعبتك المفضلة؟']);
});

test('edit that does not land is reported, not claimed as synced', async () => {
  const guild = fakeGuild({ editLands: false, prompts: [prompt('p1', 'من وين انت؟', ['السودان'])] });
  const r = await ob.sync(guild);
  assert.equal(r.ok, false);
  assert.equal(r.skipped, 'verifyFailed');
});
