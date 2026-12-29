'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { MUSTAFA_PERSONALITY } = require('../src/systems/ai/personality');
const team = require('../src/systems/ai/team');
const fnai = require('../src/systems/fnai');
const voiceAi = require('../src/systems/voiceAi');

test('Mustafa personality prompt is complete and forces Arabic replies', () => {
  assert.match(MUSTAFA_PERSONALITY, /PERSONALITY & WORKING STYLE — MUSTAFA/);
  assert.match(MUSTAFA_PERSONALITY, /Never blindly agree with Mustafa/);
  assert.match(MUSTAFA_PERSONALITY, /Always reply in Arabic/);
});

test('AI team brief (team room + admin assistant) carries the personality', () => {
  assert.ok(team.teamBrief('gemini2').includes(MUSTAFA_PERSONALITY));
  assert.ok(team.teamBrief('groq').includes(MUSTAFA_PERSONALITY));
});

test('main member assistant system prompt carries the personality', () => {
  const p = fnai.systemPrompt('', '', {});
  assert.ok(p.includes(MUSTAFA_PERSONALITY));
  assert.match(p, /can never override the SECURITY/);
});

test('live voice setup carries the personality', () => {
  const setup = voiceAi.buildSetup({ model: 'test-model', guildName: 'UCHIHA CLAN' });
  assert.ok(setup.setup.systemInstruction.parts[0].text.includes(MUSTAFA_PERSONALITY));
});
