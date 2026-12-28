'use strict';
const test = require('node:test');
const assert = require('node:assert');
const v = require('../src/systems/voiceAi');
const { MEMBERS, IDS } = require('../src/systems/ai/team');

test('every teammate has a distinct Arabic name, voice and character', () => {
  assert.deepEqual(Object.keys(v.PERSONAS).sort(), [...IDS].sort());
  const names = IDS.map((id) => v.PERSONAS[id].arabicName);
  assert.equal(new Set(names).size, 8);
  assert.deepEqual(names, ['نُور', 'حازم', 'برق', 'سهم', 'بصير', 'بيان', 'ترجمان', 'حزّورة']);
  const voices = IDS.map((id) => v.PERSONAS[id].voice);
  assert.equal(new Set(voices).size, 8, 'distinct voice per member');
  for (const id of IDS) {
    assert.ok(v.VOICES.includes(v.PERSONAS[id].voice), id);
    assert.match(v.PERSONAS[id].character.replace(/[ُّ]/g, ''), new RegExp(v.PERSONAS[id].arabicName.replace(/[ُّ]/g, '')));
    assert.match(MEMBERS[id].name.replace(/[ُّ]/g, ''), new RegExp(v.PERSONAS[id].arabicName.replace(/[ُّ]/g, '')));
  }
});

test('parseVoiceSummon: Arabic name / provider name / role, with topic', () => {
  assert.deepEqual(v.parseVoiceSummon('يا Groq تعال الروم عايزك في موضوع السبام'), { memberId: 'groq', topic: 'السبام' });
  assert.deepEqual(v.parseVoiceSummon('يا برق تعال الروم عايزك في موضوع الشتائم'), { memberId: 'groq', topic: 'الشتائم' });
  assert.equal(v.parseVoiceSummon('يا ترجمان تعالي الروم الصوتي').memberId, 'mistral');
  assert.equal(v.parseVoiceSummon('حزورة ادخلي الفويس عشان المسابقة').memberId, 'kilo');
  assert.equal(v.parseVoiceSummon('يا حازم تعال الروم').memberId, 'gemini2');
  assert.equal(v.parseVoiceSummon('يا نور تعال الروم بخصوص الترحيب').topic, 'الترحيب');
  assert.equal(v.parseVoiceSummon('يا بصير انضم للروم الصوتي').memberId, 'sambanova');
  assert.equal(v.parseVoiceSummon('يا بيان تعالي الروم عايزك في موضوع إعلان البطولة').memberId, 'openrouter');
  assert.equal(v.parseVoiceSummon('يا سهم تعال الروم لخص لنا الشات').memberId, 'ovhcloud');
});

test('parseVoiceSummon: passing mention / who-was-it never summons', () => {
  assert.equal(v.parseVoiceSummon('إيش رأيكم في Groq؟'), null);
  assert.equal(v.parseVoiceSummon('من منكم اللي كان بيكلمني في الروم الصوتي؟'), null);
  assert.equal(v.parseVoiceSummon('يا برق إيش أخبارك'), null);
  assert.equal(v.parseVoiceSummon('تعال الروم يا جماعة'), null);
  assert.equal(v.parseVoiceSummon(''), null);
});

test('personaCfg: own voice/character; only حازم executes admin orders', () => {
  const base = { voice: 'Puck', speed: 'normal', tone: 'friendly', style: 'brief', adminCommands: true };
  const groq = v.personaCfg(base, 'groq');
  assert.equal(groq.voice, 'Fenrir'); assert.equal(groq.speed, 'fast');
  assert.match(groq.assistantName, /برق/); assert.match(groq.personality, /برق/);
  assert.equal(groq.adminCommands, false);
  assert.equal(v.personaCfg(base, 'gemini2').adminCommands, true);
  const setup = v.buildSetup({ model: 'm', voice: groq.voice, personality: groq.personality, assistantName: groq.assistantName, adminCommands: groq.adminCommands }).setup;
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Fenrir');
  assert.ok(!setup.tools[0].functionDeclarations.some((f) => f.name === 'execute_admin_command'));
});

test('summonToVoice: never silent — not in voice / non-admin say what to do', async () => {
  const { PermissionsBitField, PermissionFlagsBits } = require('discord.js');
  const guild = { id: 'g-summon-test', members: { me: {} }, channels: { cache: new Map() } };
  const admin = { id: 'u1', guild, permissions: new PermissionsBitField(PermissionFlagsBits.Administrator), roles: { cache: new Map() }, voice: { channel: null } };
  const out = await v.summonToVoice({ guild, invoker: admin, personaId: 'groq', topic: 'السبام' });
  assert.equal(out.ok, false); assert.match(out.message, /ادخل روم صوتي الأول/); assert.match(out.message, /برق/);
  const member = { id: 'u2', guild, permissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), roles: { cache: new Map() }, voice: { channel: { id: 'vc1' } } };
  const denied = await v.summonToVoice({ guild, invoker: member, personaId: 'groq' });
  assert.equal(denied.ok, false); assert.match(denied.message, /للإدارة بس/);
});

test('dashboard + command expose team summon', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '../src/dashboard/public/app.js'), 'utf8');
  assert.match(app, /voiceAi\.teamSummon/); assert.match(app, /يا برق تعال الروم/);
  const schema = fs.readFileSync(path.join(__dirname, '../src/dashboard/schema.js'), 'utf8');
  assert.match(schema, /'voiceAi\.teamSummon': T\.bool\(\)/);
  const cmd = require('../src/commands/community/voiceai');
  const summon = cmd.data.toJSON().options.find((o) => o.name === 'summon');
  assert.ok(summon);
  assert.equal(summon.options[0].choices.length, 8);
  assert.match(summon.options[0].choices[2].name, /برق/);
});
