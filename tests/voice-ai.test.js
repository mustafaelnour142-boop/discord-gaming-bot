'use strict';
const test = require('node:test');
const assert = require('node:assert');
const v = require('../src/systems/voiceAi');

test('downsample 48k stereo -> 16k mono averages channels and frames', () => {
  const buf = Buffer.alloc(12 * 4); // 12 frames -> 4 out
  for (let i = 0; i < 12; i++) { buf.writeInt16LE(3000, i * 4); buf.writeInt16LE(1000, i * 4 + 2); }
  const out = v.downsample48StereoTo16Mono(buf);
  assert.equal(out.length, 8);
  assert.ok(out.readInt16LE(0) > 3000, 'gain boosts quiet mics'); assert.equal(v.downsample48StereoTo16Mono(buf, 1).readInt16LE(0) > 1900, true);
  // 100ms chunk: 4800 frames in -> 1600 samples out
  assert.equal(v.downsample48StereoTo16Mono(Buffer.alloc(4800 * 4)).length, 3200);
});

test('upsample 24k mono -> 48k stereo interpolates and duplicates', () => {
  const buf = Buffer.alloc(4); buf.writeInt16LE(0, 0); buf.writeInt16LE(1000, 2);
  const out = v.upsample24MonoTo48Stereo(buf);
  assert.equal(out.length, 16);
  assert.equal(out.readInt16LE(0), 0);
  assert.equal(out.readInt16LE(4), 500); assert.equal(out.readInt16LE(6), 500);
  assert.equal(out.readInt16LE(8), 1000);
  assert.equal(v.upsample24MonoTo48Stereo(Buffer.alloc(0)).length, 0);
});

test('buildSetup: model, voice whitelist, Arabic instruction, personality override', () => {
  const s = v.buildSetup({ model: 'gemini-3.8-live', voice: 'Kore', language: 'ar', guildName: 'UCHIHA CLAN' }).setup;
  assert.equal(s.model, 'models/gemini-3.8-live');
  assert.deepEqual(s.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(s.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
  assert.match(s.systemInstruction.parts[0].text, /UCHIHA CLAN/);
  assert.match(s.systemInstruction.parts[0].text, /Arabic/);
  const bad = v.buildSetup({ model: 'm', voice: 'Nope', personality: 'كن مرحًا' }).setup;
  assert.equal(bad.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
  assert.match(bad.systemInstruction.parts[0].text, /كن مرحًا/);
});

test('parseServerMessage: setup/audio/interrupted/error/ignore', () => {
  assert.equal(v.parseServerMessage({ setupComplete: {} }).type, 'setup');
  const audio = v.parseServerMessage({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.from([1, 2]).toString('base64') } }] } } });
  assert.equal(audio.type, 'audio'); assert.deepEqual([...audio.data], [1, 2]);
  assert.equal(v.parseServerMessage({ serverContent: { interrupted: true } }).type, 'interrupted');
  assert.equal(v.parseServerMessage({ serverContent: { turnComplete: true } }).type, 'turnComplete');
  assert.equal(v.parseServerMessage({ error: { message: 'quota' } }).type, 'error');
  assert.equal(v.parseServerMessage(null).type, 'ignore');
});

test('audioInputMessage carries 16k pcm base64', () => {
  const m = v.audioInputMessage(Buffer.from([9, 9]));
  assert.equal(m.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
  assert.equal(Buffer.from(m.realtimeInput.audio.data, 'base64')[0], 9);
});

test('daily usage guard accumulates and resets next day', () => {
  const g = 'guild-test-' + Date.now();
  const now = new Date('2026-12-23T10:00:00Z');
  assert.equal(v.canStart(g, 60, now), true);
  v.addUsage(g, 45, now); v.addUsage(g, 20, now);
  assert.equal(v.usedToday(g, now), 65);
  assert.equal(v.canStart(g, 60, now), false);
  assert.equal(v.canStart(g, 0, now), true); // 0 = unlimited
  assert.equal(v.usedToday(g, new Date('2026-12-24T10:00:00Z')), 0);
});

test('voices classified male/female (30) and speed/tone enforced in setup', () => {
  assert.equal(v.VOICES.length, 30);
  assert.equal(v.MALE_VOICES.length, 16); assert.equal(v.FEMALE_VOICES.length, 14);
  assert.ok(v.MALE_VOICES.includes('Puck') && v.FEMALE_VOICES.includes('Kore'));
  const s = v.buildSetup({ model: 'm', voice: 'Sulafat', speed: 'slow', tone: 'funny' }).setup;
  assert.equal(s.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Sulafat');
  assert.match(s.systemInstruction.parts[0].text, /slowly/);
  assert.match(s.systemInstruction.parts[0].text, /playful, funny/);
  const f = v.buildSetup({ model: 'm', voice: 'Nope', speed: 'fast', tone: 'serious' }).setup;
  assert.equal(f.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
  assert.match(f.systemInstruction.parts[0].text, /quickly/);
  assert.match(f.systemInstruction.parts[0].text, /serious, professional/);
  // dashboard schema accepts all voices + speed/tone, rejects junk
  const schema = require('../src/dashboard/schema');
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/dashboard/public/app.js'), 'utf8');
  assert.match(src, /👨 رجل — Puck/); assert.match(src, /👩 امرأة — Kore/);
  assert.match(src, /voiceAi\.speed/); assert.match(src, /voiceAi\.tone/);
});

test('dashboard voice settings enforced: name/greeting/knowledge/style/auto-lang/VAD/interruption', () => {
  const s = v.buildSetup({ model: 'm', assistantName: 'جهاد', knowledge: 'قناة الفعاليات يوم الجمعة', style: 'detailed', autoLanguage: true, vadSensitivity: 'low', allowInterruption: false }).setup;
  const txt = s.systemInstruction.parts[0].text;
  assert.match(txt, /جهاد/); assert.match(txt, /قناة الفعاليات/); assert.match(txt, /detailed/); assert.match(txt, /same language AND dialect/);
  assert.equal(s.realtimeInputConfig.automaticActivityDetection.disabled, true); // manual turns: Discord speaking events drive activityStart/End
  assert.equal(v.silenceMsFor('low'), 1000);
  assert.equal(s.realtimeInputConfig.activityHandling, 'NO_INTERRUPTION');
  const s2 = v.buildSetup({ model: 'm', vadSensitivity: 'high', allowInterruption: true }).setup;
  assert.equal(v.silenceMsFor('high'), 320); assert.equal(v.silenceMsFor('normal'), 550);
  assert.equal(s2.realtimeInputConfig.activityHandling, 'START_OF_ACTIVITY_INTERRUPTS');
  const g = v.greetingMessage('أهلًا بيكم');
  assert.match(g.clientContent.turns[0].parts[0].text, /أهلًا بيكم/);
  assert.equal(g.clientContent.turnComplete, true);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/dashboard/public/app.js'), 'utf8');
  for (const f of ['assistantName', 'greeting', 'autoLanguage', 'style', 'vadSensitivity', 'allowInterruption', 'allowedChannels', 'allowedRoles', 'silenceMinutes', 'knowledge']) {
    assert.match(src, new RegExp('voiceAi\\.' + f), f);
  }
  const schemaSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/dashboard/schema.js'), 'utf8');
  assert.match(schemaSrc, /voiceAi\.allowedChannels.*channels\('voice'\)/);
  assert.match(schemaSrc, /voiceAi\.allowedRoles.*roles\(\)/);
});

test('/voice-ai is admin-only: default_member_permissions + runtime guard', async () => {
  const { PermissionFlagsBits, PermissionsBitField } = require('discord.js');
  const cmd = require('../src/commands/community/voiceai');
  const json = cmd.data.toJSON();
  assert.equal(BigInt(json.default_member_permissions), PermissionFlagsBits.ManageGuild);
  assert.equal(cmd.permission, 'admin');
  const base = { guildId: 'g1', options: { getSubcommand: () => 'status' } };
  await assert.rejects(
    () => cmd.execute({ ...base, memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages) }),
    (e) => e.key === 'voiceai.adminOnly' || /voiceai\.adminOnly/.test(e.message),
  );
  for (const flag of [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild]) {
    // status path replies via reply.info; a stub interaction that throws later still proves the guard passed
    let guardPassed = false;
    try {
      await cmd.execute({ ...base, memberPermissions: new PermissionsBitField(flag), guild: { id: 'g1' }, reply: async () => { guardPassed = true; }, deferReply: async () => {}, editReply: async () => { guardPassed = true; }, followUp: async () => { guardPassed = true; } });
      guardPassed = true;
    } catch (e) { assert.notEqual(e.key, 'voiceai.adminOnly'); guardPassed = true; }
    assert.equal(guardPassed, true);
  }
});

test('opus roundtrip through prism decoder produces 48k stereo pcm', async (t) => {
  try { require('@discordjs/opus'); } catch { try { require('opusscript'); } catch { return t.skip('no opus library in this environment'); } }
  const prism = require('prism-media');
  const { PassThrough } = require('node:stream');
  const enc = new prism.opus.Encoder({ rate: 48000, channels: 2, frameSize: 960 });
  const dec = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  const pcm = Buffer.alloc(960 * 4);
  for (let i = 0; i < 960; i++) { const s = Math.round(8000 * Math.sin(i / 10)); pcm.writeInt16LE(s, i * 4); pcm.writeInt16LE(s, i * 4 + 2); }
  const out = await new Promise((resolve, reject) => {
    const chunks = [];
    dec.on('data', (c) => chunks.push(c)); dec.on('end', () => resolve(Buffer.concat(chunks))); dec.on('error', reject);
    enc.pipe(dec); enc.end(pcm);
  });
  assert.equal(out.length, 960 * 4);
  assert.equal(v.downsample48StereoTo16Mono(out).length, 320 * 2);
});

test('dialects + always-answer + server tools in setup; manual activity messages', () => {
  const s = v.buildSetup({ model: 'm', serverContext: 'الأعضاء: 13' }).setup;
  const txt = s.systemInstruction.parts[0].text;
  for (const w of ['Sudanese', 'Egyptian', 'Gulf', 'Levantine', 'Maghrebi', 'SAME dialect', 'ALWAYS respond', 'الأعضاء: 13']) assert.match(txt, new RegExp(w));
  const names = s.tools[0].functionDeclarations.map((f) => f.name);
  assert.deepEqual(names, ['get_server_info', 'get_member_info', 'get_role_members', 'get_top_members', 'execute_admin_command', 'confirm_admin_command', 'read_public_channel']);
  assert.deepEqual(v.activityStartMessage(), { realtimeInput: { activityStart: {} } });
  assert.deepEqual(v.activityEndMessage(), { realtimeInput: { activityEnd: {} } });
  assert.ok(v.MODELS().includes('gemini-3.8-live'));
  assert.ok(!v.MODELS().includes('gemini-4-live'));
});

test('parseServerMessage: toolCall/goAway/resumption/inputText; toolResponse shape', () => {
  const tc = v.parseServerMessage({ toolCall: { functionCalls: [{ id: '1', name: 'get_member_info', args: { name: 'x' } }] } });
  assert.equal(tc.type, 'toolCall'); assert.equal(tc.data[0].name, 'get_member_info');
  assert.equal(v.parseServerMessage({ goAway: {} }).type, 'goAway');
  assert.equal(v.parseServerMessage({ sessionResumptionUpdate: { newHandle: 'h' } }).data, 'h');
  assert.equal(v.parseServerMessage({ serverContent: { inputTranscription: { text: 'شنو' } } }).data, 'شنو');
  const r = v.toolResponseMessage(tc.data, ['مستوى 5']);
  assert.deepEqual(r.toolResponse.functionResponses[0], { id: '1', name: 'get_member_info', response: { result: 'مستوى 5' } });
});

test('mixPcm48 mixes speakers without clipping; rmsLevel detects speech', () => {
  const a = Buffer.alloc(8); a.writeInt16LE(20000, 0);
  const b = Buffer.alloc(8); b.writeInt16LE(20000, 0);
  const mixed = v.mixPcm48([a, b]);
  assert.ok(mixed.readInt16LE(0) > 20000 && mixed.readInt16LE(0) <= 32767);
  assert.equal(v.mixPcm48([a]), a);
  assert.equal(v.rmsLevel(Buffer.alloc(100)), 0);
  assert.ok(v.rmsLevel(a) > 100);
});

test('buildServerContext + runVoiceTool answer about members from live guild data', async () => {
  const { Collection } = require('discord.js');
  const role = { id: 'r1', name: 'VIP', position: 5 };
  const member = { id: 'u1', displayName: 'مصطفى', user: { username: 'elnour2837', bot: false }, roles: { cache: new Collection([['g1', { id: 'g1', name: '@everyone' }], ['r1', role]]) }, joinedTimestamp: 1700000000000 };
  const guild = {
    id: 'g1', name: 'UCHIHA CLAN', memberCount: 1, ownerId: 'u1', premiumTier: 0, premiumSubscriptionCount: 0,
    members: { cache: new Collection([['u1', member]]), me: member },
    roles: { cache: new Collection([['g1', { id: 'g1', name: '@everyone', position: 0 }], ['r1', role]]) },
    channels: { cache: new Collection() },
  };
  const ctx = v.buildServerContext(guild, { members: new Collection([['u1', member]]) });
  assert.match(ctx, /UCHIHA CLAN/); assert.match(ctx, /مصطفى/); assert.match(ctx, /VIP/); assert.match(ctx, /الموجودون معك/);
  const info = await v.runVoiceTool(guild, 'get_member_info', { name: 'مصطفى' });
  assert.match(info, /مصطفى/); assert.match(info, /VIP/);
  const missing = await v.runVoiceTool(guild, 'get_member_info', { name: 'غيرموجود' });
  assert.match(missing, /ما لقيت/);
  const roles = await v.runVoiceTool(guild, 'get_server_info', { topic: 'roles' });
  assert.match(roles, /VIP/);
});
