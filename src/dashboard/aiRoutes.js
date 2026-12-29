'use strict';
/**
 * Dashboard API for the "AI Intelligence" page: /api/guilds/:guildId/ai/...
 * Mounted on the per-guild router, so every route already passed login + "Manage Server" + bot-in-guild checks, and CSRF (non-GET).
 * Settings are saved to the guild settings (fnai.*) → the bot picks them up live (PRAGMA data_version), no restart.
 * Never returns secrets: only whether each AI team provider key is set on the host.
 */
const repo = require('../db/repositories');
const settings = require('../db/repositories/settings');
const gemini = require('../systems/ai/gemini');
const tools = require('../systems/ai/tools');
const guard = require('../systems/ai/guard');
const providers = require('../systems/ai/providers');

const LEVELS = ['everyone', 'staff', 'off'];
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const botClient = () => { try { return require('../index').getClient?.() || null; } catch { return null; } };

/** Pure: validated fnai patch from the request body (unknown keys ignored). Throws Error(message) on invalid values. */
function sanitizeConfig(b, current) {
  const out = {};
  const bool = (k) => { if (b[k] !== undefined) out[k] = Boolean(b[k]); };
  bool('enabled'); bool('generalKnowledge'); bool('logConversations'); bool('feedbackButtons');
  if (b.channelId !== undefined) { if (b.channelId !== null && b.channelId !== '' && !/^\d{17,20}$/.test(String(b.channelId))) throw new Error('قناة غير صالحة'); out.channelId = b.channelId || null; }
  if (b.model !== undefined) { const m = b.model ? String(b.model).trim() : null; if (m && !/^[a-z0-9.\-]{3,60}$/i.test(m)) throw new Error('اسم نموذج غير صالح'); out.model = m; }
  if (b.temperature !== undefined) out.temperature = Math.round(clamp(b.temperature, 0, 1.5, 0.5) * 100) / 100;
  if (b.answerLength !== undefined) { if (!['short', 'normal', 'long'].includes(b.answerLength)) throw new Error('طول إجابة غير صالح'); out.answerLength = b.answerLength; }
  if (b.language !== undefined) { if (!['auto', 'ar', 'en', 'de'].includes(b.language)) throw new Error('لغة غير صالحة'); out.language = b.language; }
  if (b.cooldownSeconds !== undefined) out.cooldownSeconds = clamp(b.cooldownSeconds, 0, 600, 20);
  if (b.userDaily !== undefined) out.userDaily = clamp(b.userDaily, 1, 500, 15);
  if (b.guildDaily !== undefined) out.guildDaily = clamp(b.guildDaily, 1, 5000, 300);
  if (b.logRetentionDays !== undefined) out.logRetentionDays = clamp(b.logRetentionDays, 1, 90, 7);
  const sub = (key, spec) => {
    if (!b[key] || typeof b[key] !== 'object') return;
    const o = { ...current[key] };
    for (const [k, fn] of Object.entries(spec)) if (b[key][k] !== undefined) o[k] = fn(b[key][k]);
    out[key] = o;
  };
  sub('webSearch', { enabled: Boolean, perQuestion: (v) => clamp(v, 1, 5, 3), dailyCap: (v) => clamp(v, 0, 2000, 150), cacheMinutes: (v) => clamp(v, 5, 180, 45) });
  sub('rag', { enabled: Boolean, embeddings: Boolean, topK: (v) => clamp(v, 2, 12, 6) });
  sub('memory', { enabled: Boolean, exchanges: (v) => clamp(v, 1, 10, 6), ttlMinutes: (v) => clamp(v, 5, 240, 30), retentionDays: (v) => clamp(v, 1, 7, 7), perChannelThreads: Boolean });
  if (b.tools && typeof b.tools === 'object') {
    const t = {};
    for (const [k, v] of Object.entries(b.tools)) { if (!tools.DEFS[k]) continue; if (!LEVELS.includes(v)) throw new Error('صلاحية أداة غير صالحة'); if (v !== tools.DEFS[k].level) t[k] = v; }
    out.tools = t;
  }
  return out;
}

function mountAi(guild, { wrap, HttpError, requireAdmin = (req, res, next) => next() }) {
  const bad = (msg) => new HttpError(400, 'VALIDATION', msg);
  const ai = repo.ai;
  const usage = () => require('../systems/ai/usage');
  const rag = () => require('../systems/ai/rag');
  const kbm = () => require('../systems/ai/kb');
  const fnai = () => require('../systems/fnai');

  guild.get('/ai', wrap(async (req, res) => {
    const g = req.guildId; const cfg = settings.get(g).fnai;
    const ws = require('../systems/ai/websearch').status();
    res.json({
      config: cfg,
      providers: providers.status(settings.get(g), g),
      status: { keySet: gemini.hasKey(), defaultModel: fnai().DEFAULT_MODEL, chain: fnai().MODEL_CHAIN, envModel: (process.env.GEMINI_MODEL || '').trim() || null },
      tools: tools.NAMES.map((n) => ({ name: n, group: tools.DEFS[n].group, defaultLevel: tools.DEFS[n].level, level: tools.access(cfg, n), override: cfg.tools?.[n] || null })),
      usage: { today: ai.usage.get(g, usage().day()), days: ai.usage.range(g, usage().day(Date.now() - 13 * 86_400_000)) },
      index: { sources: ai.chunks.stats(g), kbEntries: ai.kb.count(g), live: rag().status(g) },
      memory: { rows: ai.memory.count(g) },
      feedback: { last30: ai.feedback.summary(g, Date.now() - 30 * 86_400_000), recent: ai.feedback.recent(g, 15) },
      gaps: ai.gaps.list(g, 'open', 30),
      errors: ai.errors.recent(g, 20),
      audit: { recent: ai.audit.recent(g, 30), tools7d: ai.audit.toolCounts(g, Date.now() - 7 * 86_400_000) },
      search: { ...ws, dbCache: ai.searchCache.count(), today: ai.usage.get(g, usage().day())?.searches || 0 },
      log: cfg.logConversations ? ai.log.recent(g, 30) : [],
    });
  }));

  guild.put('/ai/config', requireAdmin, wrap(async (req, res) => {
    const g = req.guildId; const cur = settings.get(g).fnai;
    let patch; let provPatch = null;
    try { patch = sanitizeConfig(req.body || {}, cur); if (req.body?.providers !== undefined) provPatch = sanitizeProviders(req.body.providers); }
    catch (e) { throw bad(e.message); }
    for (const [k, v] of Object.entries(patch)) settings.set(g, 'fnai.' + k, v);
    if (provPatch) for (const [k, v] of Object.entries(provPatch)) settings.set(g, 'aiProviders.' + k, v);
    req.audit('ai.config', [...Object.keys(patch), ...(provPatch ? ['providers:' + Object.keys(provPatch).join('+')] : [])].join(', '));
    res.json({ ok: true, config: settings.get(g).fnai, providers: providers.status(settings.get(g), g) });
  }));

  guild.get('/ai/models', wrap(async (req, res) => {
    if (!gemini.hasKey()) return res.json({ models: [], error: 'GEMINI_API_KEY غير مضبوط' });
    try { res.json({ models: await gemini.listModels() }); } catch (e) { res.json({ models: [], error: guard.redact(e.message) }); }
  }));

  guild.post('/ai/test', wrap(async (req, res) => {
    if (!gemini.hasKey()) return res.json({ ok: false, error: 'GEMINI_API_KEY غير مضبوط في الاستضافة' });
    const cfg = settings.get(req.guildId).fnai;
    const model = String(req.body?.model || cfg.model || fnai().DEFAULT_MODEL).slice(0, 60);
    const t0 = Date.now();
    try {
      const json = await gemini.request(encodeURIComponent(model) + ':generateContent', { timeout: 20_000, body: { contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: OK' }] }], generationConfig: { maxOutputTokens: 200 } } });
      const text = (json?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
      let embeddings = false; try { await gemini.embed(['test'], 'RETRIEVAL_QUERY', 8_000); embeddings = true; } catch { /* reported as false */ }
      res.json({ ok: true, model, ms: Date.now() - t0, reply: text.slice(0, 40), embeddings });
    } catch (e) { res.json({ ok: false, model, ms: Date.now() - t0, status: e.status, error: guard.redact(e.message) }); }
  }));

  // ---- knowledge base
  const kbBody = (b) => {
    const title = String(b?.title || '').trim(); const content = String(b?.content || '').trim(); const tags = b?.tags ? String(b.tags).trim().slice(0, 200) : null;
    if (title.length < 2 || title.length > 120) throw bad('العنوان مطلوب (2-120 حرف)');
    if (content.length < 2 || content.length > 20000) throw bad('المحتوى مطلوب (حتى 20000 حرف)');
    return { title, content, tags };
  };
  const reindexKb = async (g) => {
    try { return await rag().storeSource(g, 'kb', kbm().toChunks(kbm().kbDocs(g)), { embeddings: settings.get(g).fnai.rag?.embeddings !== false }); } catch (e) { return { error: e.message }; } finally { rag().loadFromDb(g); }
  };
  guild.get('/ai/kb', (req, res) => res.json({ entries: ai.kb.list(req.guildId) }));
  guild.post('/ai/kb', wrap(async (req, res) => {
    if (ai.kb.count(req.guildId) >= 500) throw bad('الحد الأقصى 500 مدخلة');
    const id = ai.kb.add(req.guildId, kbBody(req.body), req.session.user.id);
    req.audit('ai.kb.add', '#' + id + ' ' + String(req.body.title).slice(0, 60));
    res.json({ ok: true, id, index: await reindexKb(req.guildId) });
  }));
  guild.post('/ai/kb/upload', wrap(async (req, res) => {
    const raw = String(req.body?.name || '');
    if (!/\.(md|markdown|txt)$/i.test(raw)) throw bad('ارفع ملف .md أو .txt فقط');
    const name = raw.replace(/\.(md|markdown|txt)$/i, '').slice(0, 100);
    const text = String(req.body?.text || '');
    if (text.length < 2 || text.length > 150_000) throw bad('حجم الملف غير مناسب (حتى 150 ألف حرف)');
    const parts = text.split(/\n(?=#{1,2} )/).map((s) => s.trim()).filter(Boolean).slice(0, 40); // one entry per top-level heading
    const ids = [];
    for (const p of parts.length > 1 ? parts : [text]) {
      if (ai.kb.count(req.guildId) >= 500) break;
      const head = p.match(/^#{1,2} (.+)/); const title = (head ? head[1] : name).slice(0, 120);
      const body = (head ? p.slice(head[0].length) : p).trim().slice(0, 20000) || title;
      ids.push(ai.kb.add(req.guildId, { title, content: body, tags: 'file:' + name, source: 'upload' }, req.session.user.id));
    }
    req.audit('ai.kb.upload', name + ' → ' + ids.length + ' entries');
    res.json({ ok: true, ids, index: await reindexKb(req.guildId) });
  }));
  guild.put('/ai/kb/:id', wrap(async (req, res) => {
    const n = ai.kb.update(req.guildId, Number(req.params.id), kbBody(req.body));
    if (!n) throw new HttpError(404, 'NOT_FOUND', 'غير موجود.');
    req.audit('ai.kb.edit', '#' + req.params.id);
    res.json({ ok: true, index: await reindexKb(req.guildId) });
  }));
  guild.delete('/ai/kb/:id', wrap(async (req, res) => {
    const n = ai.kb.remove(req.guildId, Number(req.params.id));
    req.audit('ai.kb.delete', '#' + req.params.id);
    res.json({ ok: Boolean(n), index: await reindexKb(req.guildId) });
  }));
  guild.post('/ai/reindex', wrap(async (req, res) => {
    const g = req.guildId;
    settings.set(g, 'fnai.reindexAt', Date.now()); // the bot (any process) rebuilds on its next question
    const client = botClient(); const dg = client?.guilds?.cache?.get(g) || null;
    const results = await rag().indexGuild(g, { guild: dg, client: dg ? client : null }).catch((e) => [{ error: e.message }]);
    req.audit('ai.reindex', dg ? 'full' : 'kb+systems (bot rebuilds the rest)');
    res.json({ ok: true, full: Boolean(dg), results, sources: ai.chunks.stats(g) });
  }));
  guild.post('/ai/kb/search', wrap(async (req, res) => {
    const q = String(req.body?.q || '').slice(0, 300); if (!q) throw bad('اكتب سؤالاً');
    const hits = await rag().search(req.guildId, q, { k: 6 });
    res.json({ hits: hits.map((h) => ({ ...h, text: h.text.slice(0, 400) })) });
  }));

  // ---- memory
  guild.get('/ai/memory', (req, res) => res.json({ scopes: ai.memory.scopes(req.guildId, 100), rows: ai.memory.count(req.guildId) }));
  guild.delete('/ai/memory', requireAdmin, wrap(async (req, res) => {
    const g = req.guildId; const { scope, user, all } = req.query;
    let n = 0;
    if (all === '1') n = ai.memory.clearAll(g);
    else if (user && /^\d{17,20}$/.test(user)) n = ai.memory.clearUser(g, user);
    else if (scope) n = ai.memory.clearScope(g, String(scope).slice(0, 80));
    else throw bad('حدد ما تريد حذفه');
    req.audit('ai.memory.clear', all === '1' ? 'all' : user ? 'user ' + user : 'scope ' + scope);
    res.json({ ok: true, removed: n });
  }));
  guild.delete('/ai/log', requireAdmin, (req, res) => { const n = ai.log.clear(req.guildId); req.audit('ai.log.clear', String(n)); res.json({ ok: true, removed: n }); });

  // ---- knowledge gaps (AI drafts → staff edit + approve)
  guild.post('/ai/gaps/:id/suggest', wrap(async (req, res) => {
    const gap = ai.gaps.get(req.guildId, Number(req.params.id)); if (!gap) throw new HttpError(404, 'NOT_FOUND', 'غير موجود.');
    if (!gemini.hasKey()) throw bad('GEMINI_API_KEY غير مضبوط');
    const hits = await rag().search(req.guildId, gap.question, { k: 5 });
    const ctxText = rag().contextBlock(hits, 3000);
    const model = settings.get(req.guildId).fnai.model || fnai().DEFAULT_MODEL;
    try {
      const prompt = 'Members of a Discord server asked this question and the AI assistant could not answer it well:\n"' + gap.question + '"\n\nKnown server facts:\n' + (ctxText || '(none)') + '\n\nDraft a SHORT knowledge-base entry (title on the first line, then the answer) in the language of the question for staff to review. Use only the facts above; where a fact is missing write [STAFF: fill in ...] instead of inventing it.';
      const json = await gemini.request(encodeURIComponent(model) + ':generateContent', { timeout: 25_000, body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 800, temperature: 0.3 } } });
      const text = guard.redact((json?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim());
      ai.gaps.setSuggestion(req.guildId, gap.id, text);
      res.json({ ok: true, suggestion: text });
    } catch (e) { throw bad('تعذّر إنشاء اقتراح: ' + guard.redact(e.message)); }
  }));
  guild.post('/ai/gaps/:id/approve', wrap(async (req, res) => {
    const gap = ai.gaps.get(req.guildId, Number(req.params.id)); if (!gap) throw new HttpError(404, 'NOT_FOUND', 'غير موجود.');
    const id = ai.kb.add(req.guildId, { ...kbBody(req.body), source: 'gap' }, req.session.user.id);
    ai.gaps.setStatus(req.guildId, gap.id, 'done');
    req.audit('ai.gap.approve', 'gap #' + gap.id + ' → kb #' + id);
    res.json({ ok: true, id, index: await reindexKb(req.guildId) });
  }));
  guild.post('/ai/gaps/:id/dismiss', (req, res) => { ai.gaps.setStatus(req.guildId, Number(req.params.id), 'dismissed'); req.audit('ai.gap.dismiss', '#' + req.params.id); res.json({ ok: true }); });

  // ---- web search
  guild.post('/ai/search/test', wrap(async (req, res) => {
    const q = String(req.body?.q || '').slice(0, 200); if (!q) throw bad('اكتب نص البحث');
    const cfg = settings.get(req.guildId).fnai.webSearch || {};
    const r = await require('../systems/ai/websearch').search(q, { guildId: req.guildId, lang: require('../systems/ai/classify').language(q), cacheMinutes: cfg.cacheMinutes || 45, dailyCap: cfg.dailyCap || 150, countToday: usage().searchesToday(req.guildId) });
    res.json(r);
  }));
  guild.delete('/ai/search/cache', requireAdmin, (req, res) => { require('../systems/ai/websearch').clearCache(); req.audit('ai.search.cache.clear'); res.json({ ok: true }); });

  // ---- AI Settings page: moderation + media + persona (all live, no restart). Staff-only like every guild route.
  guild.get('/ai/mod', requireAdmin, wrap(async (req, res) => {
    const g = req.guildId; const s = settings.get(g);
    const aimod = require('../systems/aimod'); const media = require('../systems/aimedia');
    res.json({
      config: s.aimod, media: s.aimedia,
      assistant: { enabled: s.fnai.enabled, channelId: s.fnai.channelId, model: s.fnai.model, persona: s.fnai.persona, tone: s.fnai.tone, userDaily: s.fnai.userDaily, guildDaily: s.fnai.guildDaily },
      welcomeCard: s.welcome?.card !== false,
      rank: s.airank, rankStats: require('../systems/airank').stats(g), rankStaffFallback: s.aimod?.reportChannel || s.channels?.modLogs || s.channels?.logs || null, reportFallback: s.channels?.modLogs || s.channels?.logs || null, timeoutAfterWarns: s.automod?.timeoutAfterWarns, autoTimeoutMinutes: s.automod?.timeoutMinutes,
      fnstats: s.fnstats, fnstatsData: (() => { try { return require('../systems/fnstats').stats(g); } catch { return null; } })(),
      status: { keySet: gemini.hasKey(), modChain: require('../systems/ai/modclassify').CHAIN, media: media.publicStatus(g) },
      stats: aimod.stats(g),
      cases: repo.aimod.cases.recent(g, 40).map((c) => ({ ...c, content: c.content ? guard.redact(c.content).slice(0, 300) : c.content })),
      exceptions: repo.aimod.exceptions.list(g, 100),
    });
  }));
  guild.put('/ai/mod/config', requireAdmin, wrap(async (req, res) => {
    const g = req.guildId; const s = settings.get(g);
    let patch; try { patch = sanitizeModConfig(req.body || {}, s); } catch (e) { throw bad(e.message); }
    const keys = [];
    for (const [root, obj] of Object.entries(patch)) for (const [k, v] of Object.entries(obj)) { settings.set(g, root + '.' + k, v); keys.push(root + '.' + k); }
    req.audit('ai.settings', keys.join(', ').slice(0, 300));
    res.json({ ok: true, saved: keys.length });
  }));
  guild.delete('/ai/mod/exceptions/:id', (req, res) => { const n = repo.aimod.exceptions.remove(req.guildId, Number(req.params.id)); req.audit('ai.mod.exception.delete', '#' + req.params.id); res.json({ ok: true, removed: n }); });
  guild.post('/ai/mod/test', wrap(async (req, res) => {
    const text = String(req.body?.text || '').slice(0, 500); if (!text.trim()) throw bad('اكتب جملة للتجربة');
    const guildObj = botClient()?.guilds?.cache?.get(req.guildId) || { id: req.guildId, channels: { cache: new Map() } };
    res.json(await require('../systems/aimod').testText(guildObj, text, { useAi: Boolean(req.body?.ai) }));
  }));
  guild.post('/ai/fnstats/:id/remove', requireAdmin, wrap(async (req, res) => {
    const ok = require('../systems/fnstats').removeEntry(req.guildId, Number(req.params.id), req.session?.user?.id || null);
    req.audit('fnstats.remove', '#' + req.params.id);
    res.json({ ok, removed: ok });
  }));
  guild.post('/ai/media/check', wrap(async (req, res) => { req.audit('ai.media.check'); res.json({ draw: await require('../systems/aimedia').probeDraw() }); }));
}

const ID = /^\d{17,20}$/;
/** Pure: validated patch for the AI Settings page → { aimod: {...}, aimedia: {...}, fnai: {...}, welcome: {...} }. Throws Error(Arabic message). */
function sanitizeModConfig(b, s) {
  const out = { aimod: {}, aimedia: {}, fnai: {}, welcome: {} };
  const ids = (v, what) => { const a = Array.isArray(v) ? v : []; if (a.length > 200) throw new Error('قائمة ' + what + ' طويلة'); const r = [...new Set(a.map(String).filter(Boolean))]; if (r.some((x) => !ID.test(x))) throw new Error(what + ': معرّف غير صالح'); return r; };
  const id = (v, what) => { if (v === null || v === '' || v === undefined) return null; if (!ID.test(String(v))) throw new Error(what + ': معرّف غير صالح'); return String(v); };
  const model = (v) => { const m = v ? String(v).trim() : null; if (m && !/^[a-z0-9.\-]{3,60}$/i.test(m)) throw new Error('اسم نموذج غير صالح'); return m || null; };
  const words = (v) => { const a = Array.isArray(v) ? v : String(v || '').split(/\r?\n|,|،/); const r = [...new Set(a.map((x) => String(x).trim()).filter(Boolean))]; if (r.length > 300) throw new Error('الكلمات أكثر من 300'); if (r.some((x) => x.length > 60)) throw new Error('كلمة أطول من 60 حرف'); return r; };
  const bools = (src, dst, list) => { for (const k of list) if (src[k] !== undefined) dst[k] = Boolean(src[k]); };
  const nums = (src, dst, spec) => { for (const [k, [lo, hi]] of Object.entries(spec)) if (src[k] !== undefined) { const n = Number(src[k]); if (!Number.isFinite(n)) throw new Error('رقم غير صالح: ' + k); dst[k] = Math.round(Math.min(hi, Math.max(lo, n))); } };
  const m = b.moderation && typeof b.moderation === 'object' ? b.moderation : null;
  if (m) {
    const o = out.aimod;
    bools(m, o, ['enabled', 'monitorAll', 'skipStaff', 'autoAction', 'checkRules', 'prefilterAuto', 'groq', 'instantWarn', 'aiScanAll']);
    if (m.channels !== undefined) o.channels = ids(m.channels, 'القنوات');
    if (m.excludeChannels !== undefined) o.excludeChannels = ids(m.excludeChannels, 'القنوات المستثناة');
    if (m.exemptRoles !== undefined) o.exemptRoles = ids(m.exemptRoles, 'الرتب المستثناة');
    if (m.reportChannel !== undefined) o.reportChannel = id(m.reportChannel, 'قناة البلاغات');
    if (m.thresholds && typeof m.thresholds === 'object') {
      const cur = { log: 0.4, report: 0.6, auto: 0.9, ...(s.aimod?.thresholds || {}) };
      const th = {};
      for (const k of ['log', 'report', 'auto']) { const v = m.thresholds[k] !== undefined ? Number(m.thresholds[k]) : cur[k]; if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error('الحدود لازم تكون بين 0 و 1'); th[k] = Math.round(v * 100) / 100; }
      if (!(th.log <= th.report && th.report <= th.auto)) throw new Error('الترتيب لازم يكون: تسجيل ≤ بلاغ للإدارة ≤ تصرف تلقائي');
      if (th.auto < 0.7) throw new Error('حد التصرف التلقائي لازم يكون 0.70 أو أكثر (أمان)');
      o.thresholds = th;
    }
    if (m.autoMinSeverity !== undefined) { if (!['low', 'medium', 'high'].includes(m.autoMinSeverity)) throw new Error('شدة غير صالحة'); o.autoMinSeverity = m.autoMinSeverity; }
    if (m.actions && typeof m.actions === 'object') { o.actions = { ...(s.aimod?.actions || {}) }; bools(m.actions, o.actions, ['delete', 'warn', 'notify']); }
    if (m.escalation && typeof m.escalation === 'object') {
      const esc = { ...(s.aimod?.escalation || {}) };
      bools(m.escalation, esc, ['enabled', 'severeBan']);
      if (m.escalation.banMode !== undefined) { if (!['confirm', 'auto', 'off'].includes(m.escalation.banMode)) throw new Error('وضع باند غير صالح'); esc.banMode = m.escalation.banMode; }
      nums(m.escalation, esc, { banAfterWarns: [2, 50] });
      o.escalation = esc;
    }
    nums(m, o, { timeoutMinutes: [1, 10080], dailyBudget: [0, 5000], userPerHour: [1, 100], channelPerMinute: [1, 100], contextMessages: [0, 8] });
    if (m.warnMessage !== undefined) { const w = String(m.warnMessage || '').trim(); if (w.length < 10 || w.length > 1500) throw new Error('رسالة التحذير لازم تكون بين 10 و 1500 حرف'); o.warnMessage = w; }
    if (m.extraWords !== undefined) o.extraWords = words(m.extraWords);
    if (m.allowWords !== undefined) o.allowWords = words(m.allowWords);
    if (m.model !== undefined) o.model = model(m.model);
  }
  const md = b.media && typeof b.media === 'object' ? b.media : null;
  if (md) {
    bools(md, out.aimedia, ['vision', 'clips', 'draw', 'tournamentImages']);
    nums(md, out.aimedia, { visionDaily: [0, 200], clipDaily: [0, 50], clipMaxMB: [1, 14], clipCooldownMinutes: [0, 1440], drawDaily: [0, 50], guildDaily: [0, 2000] });
    if (md.visionModel !== undefined) out.aimedia.visionModel = model(md.visionModel);
    if (md.imageModel !== undefined) out.aimedia.imageModel = model(md.imageModel);
  }
  const a = b.assistant && typeof b.assistant === 'object' ? b.assistant : null;
  if (a) {
    const base = sanitizeConfig({ enabled: a.enabled, channelId: a.channelId, model: a.model, userDaily: a.userDaily, guildDaily: a.guildDaily }, s.fnai || {});
    Object.assign(out.fnai, base);
    if (a.persona !== undefined) { const p = a.persona ? String(a.persona).trim() : null; if (p && p.length > 6000) throw new Error('الشخصية أطول من 6000 حرف'); out.fnai.persona = p || null; }
    if (a.tone !== undefined) { if (!['friendly', 'formal', 'fun', 'short'].includes(a.tone)) throw new Error('نبرة غير صالحة'); out.fnai.tone = a.tone; }
  }
  if (b.welcomeCard !== undefined) out.welcome.card = Boolean(b.welcomeCard);
  const rk = b.rank && typeof b.rank === 'object' ? b.rank : null;
  if (rk) {
    out.airank = {};
    bools(rk, out.airank, ['enabled', 'proofPrecheck']);
    if (rk.staffChannel !== undefined) out.airank.staffChannel = id(rk.staffChannel, 'قناة طلبات الرانك');
    nums(rk, out.airank, { userDaily: [1, 50], cooldownSeconds: [0, 3600] });
  }
  const fs_ = b.fnstats && typeof b.fnstats === 'object' ? b.fnstats : null;
  if (fs_) {
    out.fnstats = {};
    bools(fs_, out.fnstats, ['enabled', 'inAiChannel', 'requireReview', 'checkEpicName', 'weekly']);
    if (fs_.channels !== undefined) out.fnstats.channels = ids(fs_.channels, 'قنوات الإحصائيات');
    for (const k of ['staffChannel', 'weeklyChannel', 'panelChannelId']) if (fs_[k] !== undefined) out.fnstats[k] = id(fs_[k], 'القناة');
    nums(fs_, out.fnstats, { minMatches: [0, 1000], userDaily: [1, 50] });
    if (fs_.keep !== undefined) { if (!['best', 'latest'].includes(fs_.keep)) throw new Error('خيار الحفظ غير صالح'); out.fnstats.keep = fs_.keep; }
  }
  for (const k of Object.keys(out)) if (!Object.keys(out[k]).length) delete out[k];
  return out;
}

/** Pure: validated aiProviders patch { <providerId>: {enabled, model, dailyCap}, fallbackOrder } for every AI team provider. Throws Error(Arabic message). Never accepts key values. */
function sanitizeProviders(b) {
  if (!b || typeof b !== 'object') throw new Error('إعدادات مزودي الذكاء غير صالحة');
  const out = {};
  for (const id of providers.IDS) {
    const src = b[id];
    if (src === undefined) continue;
    if (!src || typeof src !== 'object') throw new Error('إعدادات مزود غير صالحة: ' + id);
    const o = {};
    if (src.enabled !== undefined) o.enabled = Boolean(src.enabled);
    if (src.model !== undefined) {
      const m = src.model ? String(src.model).trim() : null;
      if (m && !/^[a-z0-9.\-\/_:]{3,100}$/i.test(m)) throw new Error('اسم نموذج غير صالح: ' + id);
      o.model = m || null;
    }
    if (src.dailyCap !== undefined) o.dailyCap = Math.round(clamp(src.dailyCap, 0, 100000, 0));
    out[id] = o;
  }
  if (b.fallbackOrder !== undefined) {
    if (!Array.isArray(b.fallbackOrder) || b.fallbackOrder.some((x) => !providers.IDS.includes(x))) throw new Error('ترتيب الاحتياطي غير صالح');
    out.fallbackOrder = providers.normalizeOrder(b.fallbackOrder);
  }
  return out;
}

module.exports = { mountAi, sanitizeConfig, sanitizeModConfig, sanitizeProviders };
