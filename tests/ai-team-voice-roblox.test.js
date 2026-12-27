'use strict';
const test = require('node:test');
const assert = require('node:assert');
const team = require('../src/systems/ai/team');
const voice = require('../src/systems/voiceAi');
const games = require('../src/config/games');

test('ai team: routing puts the skilled member first, others back up', () => {
  assert.equal(team.route('classify')[0], 'groq');
  assert.equal(team.route('admin')[0], 'gemini2');
  assert.equal(team.route('knowledge')[0], 'gemini');
  assert.deepEqual([...team.route('chat')].sort(), ['cerebras', 'gemini', 'gemini2', 'groq', 'huggingface', 'mistral', 'openrouter', 'sambanova']);
  assert.match(team.teamBrief('groq'), /مساعد الإدارة/);
  assert.match(team.teamBrief('gemini'), /Groq/);
});

test('ai team: handoff when a member cannot solve it, shared context kept', async () => {
  team._reset();
  const seen = [];
  const { by, result, handoffs } = await team.runAsTeam({
    guildId: 'g1', task: 'admin',
    attempts: {
      gemini2: async () => { throw new Error('quota'); },
      groq: async (h) => { seen.push(h); return null; },
      gemini: async (h) => { seen.push(h); return 'done'; },
    },
    note: 'خلّص مهمة الإدارة',
  });
  assert.equal(by, 'gemini');
  assert.equal(result, 'done');
  assert.equal(handoffs.length, 1); // gemini2 fails, gemini (next teammate) solves
  assert.equal(seen[0].from, 'gemini2');
  assert.match(team.contextFor('g1'), /خلّص مهمة الإدارة/);
});

test('voice: smart barge-in ignores noise, interrupts on sustained speech', () => {
  assert.equal(voice.shouldInterrupt({ modelSpeaking: true, sustainedMs: 120, rms: 2000 }), false);
  assert.equal(voice.shouldInterrupt({ modelSpeaking: true, sustainedMs: 900, rms: 50 }), false);
  assert.equal(voice.shouldInterrupt({ modelSpeaking: true, sustainedMs: 600, rms: 400 }), true);
  assert.equal(voice.shouldInterrupt({ modelSpeaking: false, sustainedMs: 0, rms: 0 }), true);
  const names = voice.VOICE_TOOLS[0].functionDeclarations.map((f) => f.name);
  assert.ok(names.includes('execute_admin_command'));
  assert.ok(names.includes('confirm_admin_command'));
  const setup = voice.buildSetup({ model: 'm', guildName: 'UCHIHA CLAN' }).setup;
  assert.match(setup.systemInstruction.parts[0].text, /freundlich/);
  assert.match(setup.systemInstruction.parts[0].text, /Roblox/);
  assert.match(setup.systemInstruction.parts[0].text, /execute_admin_command/);
});

test('voice commands: non-admin refused, dangerous waits for confirmation', async () => {
  const member = (id, admin) => ({
    id, displayName: 'M' + id, user: { id, username: 'u' + id, bot: false },
    permissions: { has: () => admin, any: () => admin }, roles: { cache: new Map(), highest: { position: admin ? 10 : 1 } }, guild: { id: 'g-voice', ownerId: '1' },
  });
  const admin = member('1', true); const regular = member('2', false); const target = member('3', false);
  const guild = {
    id: 'g-voice', name: 'T', ownerId: '1',
    members: { cache: new Map([['1', admin], ['2', regular], ['3', target]]), me: member('9', true) },
    roles: { cache: new Map(), everyone: { id: 'g-voice' } },
    channels: { cache: new Map() },
  };
  const session = { lastSpeakerId: '2', invokerId: '1', pendingVoice: null };
  assert.match(await voice.runVoiceCommand(guild, session, 'اعمل باند ل u3'), /للإدارة بس/);
  session.lastSpeakerId = '1';
  const ask = await voice.runVoiceCommand(guild, session, 'اعمل باند ل u3 بسبب السب');
  assert.match(ask, /تأكيد مطلوب/);
  assert.ok(session.pendingVoice, 'pending confirmation stored, not executed');
  assert.match(await voice.confirmVoiceCommand(guild, session, false), /لغيت/);
  assert.equal(session.pendingVoice, null);
});

test('roblox: registered game with modes, ranks, news and template role/channel', () => {
  const r = games.get('roblox');
  assert.ok(r);
  assert.ok(r.modes.includes('Blox Fruits'));
  assert.ok(r.ranks.length >= 4);
  assert.equal(r.news.type, 'rss');
  assert.ok(games.choices('en').some((c) => c.value === 'roblox'));
  const templates = require('../src/systems/templates');
  const gaming = templates.TEMPLATES.gaming;
  assert.ok(gaming.roles.some((x) => /Roblox/.test(x.name)));
  const chans = gaming.categories.flatMap((c) => (c.channels || []).map((x) => x.name));
  assert.ok(chans.some((n) => /roblox/.test(n)));
  assert.ok(chans.some((n) => /blox-fruits/.test(n)));
});
