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

function fakeGuild({ enabled = true, prompts = [] } = {}) {
  const roles = new Map();
  const guild = {
    id: 'g-anpassen-test',
    members: { me: { permissions: { has: () => true } } },
    roles: {
      cache: { find: (fn) => [...roles.values()].find(fn) },
      fetch: async () => {},
      create: async ({ name }) => { const r = { id: `r${roles.size + 1}`, name }; roles.set(r.id, r); return r; },
    },
    channels: { cache: new Map() },
    fetchOnboarding: async () => ({ enabled, prompts: new Map(prompts.map((p) => [p.id, p])), defaultChannels: new Map() }),
    editOnboarding: async (edit) => { guild.edited = edit; },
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
