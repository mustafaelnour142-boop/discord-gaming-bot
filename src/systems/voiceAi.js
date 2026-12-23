'use strict';
/**
 * Live voice AI: the bot joins a voice channel and talks with members in Arabic
 * through the Gemini Live API (BidiGenerateContent WebSocket, native audio).
 * Discord Opus (48kHz stereo) ⇄ PCM s16le: 16kHz mono in, 24kHz mono out.
 * Server-side VAD + barge-in come from Gemini; `interrupted` flushes playback.
 */
const { PassThrough } = require('node:stream');
const logger = require('../utils/logger');
const gemini = require('./ai/gemini');
const { settings } = require('../db/repositories');

const MALE_VOICES = ['Puck', 'Charon', 'Fenrir', 'Orus', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Algenib', 'Rasalgethi', 'Alnilam', 'Schedar', 'Achird', 'Zubenelgenubi', 'Sadachbia', 'Sadaltager'];
const FEMALE_VOICES = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Callirrhoe', 'Autonoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Gacrux', 'Pulcherrima', 'Vindemiatrix', 'Sulafat'];
const VOICES = [...MALE_VOICES, ...FEMALE_VOICES];
const SPEEDS = ['slow', 'normal', 'fast'];
const TONES = ['friendly', 'calm', 'energetic', 'serious', 'funny'];
const MODELS = () => [process.env.GEMINI_LIVE_MODEL, 'gemini-4-live', 'gemini-live-2.5-flash-native-audio'].filter(Boolean);
const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

/* ---------- pure audio conversion (unit-tested) ---------- */
/** 48kHz stereo s16le → 16kHz mono s16le (average channels, take every 3rd frame averaged). */
function downsample48StereoTo16Mono(buf) {
  const frames = Math.floor(buf.length / 4);
  const outFrames = Math.floor(frames / 3);
  const out = Buffer.alloc(outFrames * 2);
  for (let i = 0; i < outFrames; i++) {
    let sum = 0;
    for (let j = 0; j < 3; j++) {
      const off = (i * 3 + j) * 4;
      sum += (buf.readInt16LE(off) + buf.readInt16LE(off + 2)) / 2;
    }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / 3))), i * 2);
  }
  return out;
}
/** 24kHz mono s16le → 48kHz stereo s16le (linear interpolation, duplicated channels). */
function upsample24MonoTo48Stereo(buf) {
  const n = Math.floor(buf.length / 2);
  if (!n) return Buffer.alloc(0);
  const out = Buffer.alloc(n * 2 * 4);
  for (let i = 0; i < n * 2; i++) {
    const pos = i / 2; const lo = Math.floor(pos); const hi = Math.min(n - 1, lo + 1);
    const v = Math.round(buf.readInt16LE(lo * 2) * (1 - (pos - lo)) + buf.readInt16LE(hi * 2) * (pos - lo));
    out.writeInt16LE(v, i * 4); out.writeInt16LE(v, i * 4 + 2);
  }
  return out;
}

/* ---------- Gemini Live protocol (unit-tested) ---------- */
// Gemini Live has no native speed/tone parameters; enforce via system instruction.
function speedInstruction(speed) {
  return speed === 'slow' ? 'Speak slowly and clearly, with calm pauses between sentences.'
    : speed === 'fast' ? 'Speak quickly and energetically, keep sentences short.'
    : 'Speak at a natural, moderate pace.';
}
function toneInstruction(tone) {
  return { calm: 'Use a calm, relaxed tone.', energetic: 'Use an energetic, enthusiastic tone.', serious: 'Use a serious, professional tone.', funny: 'Use a playful, funny tone with light humor.', friendly: 'Use a warm, friendly tone.' }[tone] || 'Use a warm, friendly tone.';
}
function buildSetup({ model, voice = 'Puck', language = 'ar', personality, guildName, speed = 'normal', tone = 'friendly', assistantName, knowledge, style = 'brief', autoLanguage = false, vadSensitivity = 'normal', allowInterruption = true }) {
  const lang = autoLanguage ? 'the same language the speaker uses (detect it automatically each turn)'
    : language === 'en' ? 'English' : language === 'de' ? 'German' : 'Arabic (reply in Arabic dialect, friendly and brief)';
  const name = (assistantName || '').trim() || 'NEXORA';
  const persona = (personality || '').trim() ||
    `You are ${name}, the friendly AI of the Discord gaming server "${guildName || ''}". Talk naturally like a friend in voice chat, be helpful about games (Fortnite, Free Fire, GTA) and the server. Never mention you are a language model unless asked.`;
  const styleText = { brief: 'Keep answers very brief (1-2 short sentences).', detailed: 'Give detailed, thorough answers when asked.', funny: 'Be funny and playful, joke lightly.', formal: 'Be formal and polite.' }[style] || 'Keep answers very brief (1-2 short sentences).';
  const know = (knowledge || '').trim() ? `\nServer knowledge provided by the admins (use it to answer questions about this server):\n${knowledge.trim().slice(0, 4000)}` : '';
  const vad = { low: ['START_SENSITIVITY_LOW', 'END_SENSITIVITY_LOW', 1200], normal: ['START_SENSITIVITY_HIGH', 'END_SENSITIVITY_HIGH', 800], high: ['START_SENSITIVITY_HIGH', 'END_SENSITIVITY_HIGH', 400] }[vadSensitivity] || ['START_SENSITIVITY_HIGH', 'END_SENSITIVITY_HIGH', 800];
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES.includes(voice) ? voice : 'Puck' } } },
      },
      systemInstruction: { parts: [{ text: `${persona}\nYour name is ${name}. Speak in ${lang}. ${styleText} ${speedInstruction(speed)} ${toneInstruction(tone)}${know}` }] },
      realtimeInputConfig: { automaticActivityDetection: { startOfSpeechSensitivity: vad[0], endOfSpeechSensitivity: vad[1], prefixPaddingMs: 300, silenceDurationMs: vad[2] }, activityHandling: allowInterruption === false ? 'NO_INTERRUPTION' : 'START_OF_ACTIVITY_INTERRUPTS' },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}
/** Parse one server message → {type:'setup'|'audio'|'interrupted'|'turnComplete'|'error', data?} */
function parseServerMessage(json) {
  if (!json || typeof json !== 'object') return { type: 'ignore' };
  if (json.setupComplete) return { type: 'setup' };
  if (json.error) return { type: 'error', data: String(json.error.message || json.error.status || 'error').slice(0, 200) };
  const sc = json.serverContent;
  if (!sc) return { type: 'ignore' };
  if (sc.interrupted) return { type: 'interrupted' };
  const parts = sc.modelTurn?.parts || [];
  const audio = parts.filter((p) => p.inlineData?.data).map((p) => Buffer.from(p.inlineData.data, 'base64'));
  if (audio.length) return { type: 'audio', data: Buffer.concat(audio) };
  if (sc.turnComplete) return { type: 'turnComplete' };
  return { type: 'ignore' };
}
const greetingMessage = (greeting, assistantName) => ({ clientContent: { turns: [{ role: 'user', parts: [{ text: `Say this greeting out loud now, exactly and warmly, then wait for people to talk: "${String(greeting).slice(0, 300)}"` }] }], turnComplete: true } });
const audioInputMessage = (pcm16) => ({ realtimeInput: { audio: { data: pcm16.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } });

/* ---------- daily usage guard (in-memory; resets on restart, documented) ---------- */
const usage = new Map(); // guildId -> {day, minutes}
function dayKey(now = new Date()) { return now.toISOString().slice(0, 10); }
function usedToday(guildId, now) {
  const u = usage.get(guildId);
  return u && u.day === dayKey(now) ? u.minutes : 0;
}
function addUsage(guildId, minutes, now) {
  const day = dayKey(now);
  const u = usage.get(guildId);
  usage.set(guildId, { day, minutes: (u && u.day === day ? u.minutes : 0) + minutes });
  return usage.get(guildId).minutes;
}
function canStart(guildId, dailyMinutes, now) {
  if (!dailyMinutes || dailyMinutes <= 0) return true;
  return usedToday(guildId, now) < dailyMinutes;
}

/* ---------- live sessions ---------- */
const sessions = new Map(); // guildId -> session
const hasSession = (guildId) => sessions.has(guildId);

function stopSession(guildId, reason) {
  const s = sessions.get(guildId);
  if (!s) return false;
  sessions.delete(guildId);
  clearTimeout(s.timer); clearInterval(s.silenceTimer);
  addUsage(guildId, (Date.now() - s.startedAt) / 60000);
  try { s.ws?.close(); } catch {}
  try { s.player?.stop(true); } catch {}
  try { s.connection?.destroy(); } catch {}
  logger.info(`[voice-ai] session ended guild=${guildId} reason=${reason || 'manual'}`);
  return true;
}

async function startSession({ guild, channel, textChannel, cfg }) {
  const { joinVoiceChannel, createAudioPlayer, createAudioResource, StreamType, EndBehaviorType, VoiceConnectionStatus, entersState } = require('@discordjs/voice');
  const prism = require('prism-media');
  const WebSocket = require('ws');
  if (!gemini.hasKey()) { const e = new Error('GEMINI_API_KEY missing'); e.code = 'noKey'; throw e; }
  if (sessions.has(guild.id)) { const e = new Error('already'); e.code = 'already'; throw e; }
  if (!canStart(guild.id, cfg.dailyMinutes)) { const e = new Error('daily limit'); e.code = 'dailyLimit'; throw e; }

  const connection = joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: false });
  const player = createAudioPlayer();
  connection.subscribe(player);
  const session = { guildId: guild.id, channelId: channel.id, connection, player, startedAt: Date.now(), lastActivityAt: Date.now(), ws: null, out: null, timer: null, silenceTimer: null, speaking: new Set() };
  sessions.set(guild.id, session);

  const newOutStream = () => {
    session.out = new PassThrough();
    player.play(createAudioResource(session.out, { inputType: StreamType.Raw }));
  };
  newOutStream();
  player.on('error', (err) => logger.warn('[voice-ai] player error:', err.message));

  const sessionMs = Math.max(1, cfg.sessionMinutes || 10) * 60000;
  session.timer = setTimeout(() => {
    textChannel?.send('🎙️ انتهت جلسة الصوت المباشر (حد الجلسة). شغّلها تاني بـ `/voice-ai join`.').catch(() => {});
    stopSession(guild.id, 'session-limit');
  }, sessionMs);
  session.timer.unref?.();
  if (cfg.silenceMinutes > 0) {
    session.silenceTimer = setInterval(() => {
      if (Date.now() - session.lastActivityAt >= cfg.silenceMinutes * 60000) {
        textChannel?.send('🎙️ خرجت من الروم الصوتي عشان الصمت طوّل. شغّلني تاني بـ `/voice-ai join`.').catch(() => {});
        stopSession(guild.id, 'silence');
      }
    }, 30000);
    session.silenceTimer.unref?.();
  }

  connection.on(VoiceConnectionStatus.Disconnected, () => stopSession(guild.id, 'disconnected'));

  // Gemini Live socket with model fallback
  const models = MODELS();
  let modelIdx = 0;
  const connectWs = () => {
    const model = models[modelIdx];
    const ws = new WebSocket(`${WS_BASE}?key=${encodeURIComponent(gemini.apiKey())}`);
    session.ws = ws;
    let setupDone = false;
    ws.on('open', () => ws.send(JSON.stringify(buildSetup({ model, voice: cfg.voice, language: cfg.language, personality: cfg.personality, guildName: guild.name, speed: cfg.speed, tone: cfg.tone, assistantName: cfg.assistantName, knowledge: cfg.knowledge, style: cfg.style, autoLanguage: cfg.autoLanguage, vadSensitivity: cfg.vadSensitivity, allowInterruption: cfg.allowInterruption }))));
    ws.on('message', (raw) => {
      let json; try { json = JSON.parse(raw.toString()); } catch { return; }
      const msg = parseServerMessage(json);
      if (msg.type === 'setup') { setupDone = true; logger.info(`[voice-ai] live ready guild=${guild.id} model=${model}`); if (cfg.greeting) { try { ws.send(JSON.stringify(greetingMessage(cfg.greeting, cfg.assistantName))); } catch {} } }
      else if (msg.type === 'audio') { session.lastActivityAt = Date.now(); session.out?.write(upsample24MonoTo48Stereo(msg.data)); }
      else if (msg.type === 'interrupted') { if (cfg.allowInterruption !== false) { player.stop(true); newOutStream(); } } // barge-in flush (admin can disable)
      else if (msg.type === 'error') logger.warn('[voice-ai] gemini error:', msg.data);
    });
    ws.on('error', (err) => logger.warn('[voice-ai] ws error:', err.message));
    ws.on('close', (code) => {
      if (!sessions.has(guild.id)) return;
      if (!setupDone && modelIdx < models.length - 1) { modelIdx++; logger.warn(`[voice-ai] model ${model} closed (${code}) before setup, trying ${models[modelIdx]}`); connectWs(); return; }
      textChannel?.send('🎙️ انقطع اتصال الصوت المباشر مع Gemini، فخرجت من القناة. جرّب `/voice-ai join` تاني.').catch(() => {});
      stopSession(guild.id, 'ws-close-' + code);
    });
  };
  connectWs();

  // Listen to every non-bot member; Discord gives per-user Opus streams.
  connection.receiver.speaking.on('start', (userId) => {
    const member = guild.members.cache.get(userId);
    if (member?.user.bot || session.speaking.has(userId)) return;
    session.speaking.add(userId); session.lastActivityAt = Date.now();
    const opus = connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 300 } });
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    let pending = Buffer.alloc(0);
    decoder.on('data', (pcm48) => {
      pending = Buffer.concat([pending, pcm48]);
      const frame = 48000 * 4 / 10; // 100ms of 48k stereo s16
      while (pending.length >= frame) {
        const chunk = pending.subarray(0, frame); pending = pending.subarray(frame);
        if (session.ws?.readyState === 1) session.ws.send(JSON.stringify(audioInputMessage(downsample48StereoTo16Mono(chunk))));
      }
    });
    const done = () => session.speaking.delete(userId);
    opus.on('end', done); opus.on('error', done); decoder.on('error', done);
    opus.pipe(decoder);
  });

  try { await entersState(connection, VoiceConnectionStatus.Ready, 15_000); }
  catch (e) { stopSession(guild.id, 'join-timeout'); const err = new Error('join failed'); err.code = 'joinFailed'; throw err; }
  return session;
}

/** Leave automatically when the voice channel has no human members left. */
function onVoiceState(oldState, newState) {
  const guildId = newState.guild?.id || oldState.guild?.id;
  const s = sessions.get(guildId);
  if (!s) return;
  if (newState.id === newState.guild.members.me?.id && !newState.channelId) { stopSession(guildId, 'bot-left'); return; }
  const ch = newState.guild.channels.cache.get(s.channelId);
  if (!ch) { stopSession(guildId, 'channel-gone'); return; }
  const humans = ch.members.filter((m) => !m.user.bot).size;
  if (humans === 0) stopSession(guildId, 'empty');
}

function cfgFor(guildId) {
  const s = settings.get(guildId).voiceAi || {};
  return { enabled: s.enabled !== false, voice: VOICES.includes(s.voice) ? s.voice : 'Puck', language: s.language || 'ar', autoLanguage: !!s.autoLanguage,
    personality: s.personality || null, assistantName: s.assistantName || null, greeting: s.greeting || null, knowledge: s.knowledge || null,
    speed: SPEEDS.includes(s.speed) ? s.speed : 'normal', tone: TONES.includes(s.tone) ? s.tone : 'friendly',
    style: ['brief', 'detailed', 'funny', 'formal'].includes(s.style) ? s.style : 'brief',
    vadSensitivity: ['low', 'normal', 'high'].includes(s.vadSensitivity) ? s.vadSensitivity : 'normal',
    allowInterruption: s.allowInterruption !== false,
    allowedChannels: Array.isArray(s.allowedChannels) ? s.allowedChannels : [], allowedRoles: Array.isArray(s.allowedRoles) ? s.allowedRoles : [],
    silenceMinutes: s.silenceMinutes ?? 3, sessionMinutes: s.sessionMinutes ?? 10, dailyMinutes: s.dailyMinutes ?? 60 };
}

module.exports = { VOICES, MALE_VOICES, FEMALE_VOICES, SPEEDS, TONES, speedInstruction, toneInstruction, greetingMessage, downsample48StereoTo16Mono, upsample24MonoTo48Stereo, buildSetup, parseServerMessage, audioInputMessage, usedToday, addUsage, canStart, hasSession, startSession, stopSession, onVoiceState, cfgFor, _usage: usage, _sessions: sessions };
