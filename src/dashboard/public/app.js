/* Gaming bot dashboard — vanilla JS SPA (no build step, CSP-safe: no inline handlers). */
'use strict';
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString(I18N.locale());
  const getPath = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString(I18N.locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const CH_KINDS = { text: [0, 5, 15], voice: [2, 13], category: [4] };

  const S = { me: null, meta: null, gid: null, page: null, dc: null, settings: null, eff: null, draft: {}, fields: {}, cache: {} };
  const root = $('#root');

  // ------------------------------------------------------------------ core: i18n, prefs, icons
  const t = (k, v) => I18N.t(k, v);
  const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
  const PAGE_IDS = ['overview', 'ai', 'aimod', 'aiadmin', 'voice', 'general', 'systems', 'channels', 'messages', 'welcome', 'gameroles', 'tempvoice', 'activities', 'moderation', 'tickets', 'logs', 'leveling', 'economy', 'vip', 'news', 'backups', 'security', 'staff', 'analytics', 'embeds'];
  const DEF_PREFS = { theme: 'dark', accent: '#8b5cf6', lang: 'ar', toasts: true, alerts: true, saveGuard: true, defaultPage: 'overview', rememberServer: true, compact: false, reduceMotion: false, hideIds: false, sync: true, sidebarCollapsed: false, navClosed: [], bio: '', updatedAt: 0 };
  const PREF_KEYS = Object.keys(DEF_PREFS);
  let prefs = { ...DEF_PREFS, ...readJSON('nx.prefs', {}) };
  const ACCENTS = ['#8b5cf6', '#6366f1', '#3b82f6', '#06b6d4', '#10b981', '#ec4899', '#f97316'];
  const hexRgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return '139, 92, 246'; const n = parseInt(m[1], 16); return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`; };
  const mqLight = window.matchMedia('(prefers-color-scheme: light)');
  const resolvedTheme = () => (prefs.theme === 'system' ? (mqLight.matches ? 'light' : 'dark') : prefs.theme === 'light' ? 'light' : 'dark');
  function applyPrefs() {
    const d = document.documentElement; const th = resolvedTheme();
    d.setAttribute('data-theme', th);
    d.style.setProperty('--a1', /^#[0-9a-f]{6}$/i.test(prefs.accent) ? prefs.accent : DEF_PREFS.accent);
    d.style.setProperty('--a1-rgb', hexRgb(prefs.accent));
    document.body.classList.toggle('compact', !!prefs.compact);
    document.body.classList.toggle('reduce-motion', !!prefs.reduceMotion);
    document.body.classList.toggle('side-collapsed', !!prefs.sidebarCollapsed);
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', th === 'light' ? '#f4f5fb' : '#05060d');
    if (I18N.lang !== prefs.lang) I18N.setLang(prefs.lang);
  }
  let pushTimer = null;
  function setPrefs(patch, { push = true } = {}) {
    prefs = { ...prefs, ...patch, updatedAt: Date.now() };
    writeJSON('nx.prefs', prefs); applyPrefs();
    if (push && prefs.sync && S.me?.authenticated) { clearTimeout(pushTimer); pushTimer = setTimeout(pushPrefs, 700); }
  }
  const exportPrefs = () => Object.fromEntries(PREF_KEYS.map((k) => [k, prefs[k]]));
  async function pushPrefs() {
    try { await api('/api/me/prefs', { method: 'PUT', body: { prefs: exportPrefs() } }); } catch { toast(t('st.syncFail'), 'bad'); }
  }
  async function pullPrefs() {
    try {
      const r = await api('/api/me/prefs');
      if (r.prefs && r.prefs.sync !== false && (r.prefs.updatedAt || 0) > (prefs.updatedAt || 0)) { prefs = { ...prefs, ...r.prefs }; writeJSON('nx.prefs', prefs); applyPrefs(); }
      else if (prefs.sync && (!r.prefs || (prefs.updatedAt || 0) > (r.prefs.updatedAt || 0)) && prefs.updatedAt) pushPrefs();
    } catch { /* offline or not signed in */ }
  }
  mqLight.addEventListener?.('change', () => { if (prefs.theme === 'system') applyPrefs(); });

  const { IC, MOD_ICON } = window.NX_ICONS;
  const modIcon = (m, cls='') => icon(MOD_ICON[m.id] || 'grid', cls);
  const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || IC.info}</svg>`;
  const logo = (cls = 'logo-mark') => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="#05000d" stroke="#a800ff" stroke-width="3"/><path d="M17 20 40 44h-6L25 33l3 13-8-7zM40 18l8 26h-7l-7-17z" fill="#fff"/></svg>`;
  const DISCORD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.6 1.25a18.27 18.27 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1 0-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.07 0a.07.07 0 0 1 .08 0l.37.3a.08.08 0 0 1 0 .13c-.6.35-1.22.64-1.87.88a.08.08 0 0 0-.04.11c.36.7.77 1.36 1.22 1.99a.08.08 0 0 0 .09.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03zM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42z"/></svg>';
  const mask = (id) => (prefs.hideIds && id ? `••••••••••${String(id).slice(-4)}` : id);

  // ------------------------------------------------------------------ API
  async function api(path, { method = 'GET', body, timeout = 20_000 } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && S.me?.csrf) headers['X-CSRF-Token'] = S.me.csrf;
    // Hard timeout: a stalled connection (mobile network switch, host restart)
    // must surface as a retryable error, never an endless splash screen.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin', signal: ctrl.signal });
    } catch (err) {
      const e = new Error(ctrl.signal.aborted ? t('e.timeout') : t('e.conn'));
      e.status = 0; e.code = ctrl.signal.aborted ? 'TIMEOUT' : 'NETWORK'; e.cause = err;
      throw e;
    } finally { clearTimeout(timer); }
    let data = null; try { data = await res.json(); } catch { /* not json */ }
    if (res.status === 401) { S.expired = Boolean(S.me?.authenticated); S.me = { ...(S.me || {}), authenticated: false, user: null, csrf: null }; renderWelcome({ expired: S.expired }); const e = new Error(I18N.tr(data?.message || 'سجّل الدخول')); e.status = 401; throw e; }
    if (!res.ok) { const e = new Error(I18N.tr(data?.message || `خطأ ${res.status}`)); e.data = data; e.status = res.status; throw e; }
    return data;
  }
  function toast(msg, kind = 'ok') {
    const text = I18N.tr(String(msg)).replace(/^[\u2705\u274C\u{1F5D1}\u21A9\uFE0F\s]+/u, '');
    logActivity(text, kind);
    if (prefs.toasts === false && kind !== 'bad') return;
    const el = document.createElement('div'); el.className = `toast ${kind}`; el.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
    const dur = kind === 'bad' ? 5200 : 3200;
    el.innerHTML = `<span class="ti">${icon(kind === 'bad' ? 'x' : kind === 'info' ? 'info' : 'check')}</span><span class="tm"></span><button class="tx" type="button" aria-label="×">${icon('x')}</button><i class="tp" style="animation-duration:${dur}ms"></i>`;
    $('.tm', el).textContent = text;
    const wrap = $('#toasts'); if ([...wrap.children].some((x) => x.querySelector('.tm')?.textContent === text)) return; wrap.appendChild(el); while (wrap.children.length > 4) wrap.firstChild.remove();
    const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    const tm = setTimeout(kill, dur); $('.tx', el).addEventListener('click', () => { clearTimeout(tm); kill(); });
  }
  const loader = () => skeleton();
  // Keep floating UI (settings gear, its panel, toasts) clear of the save bar:
  // body.has-savebar lifts them above it (see app.css), so they never overlap.
  function setSaveBar(show) {
    $('#saveBar')?.classList.toggle('show', Boolean(show));
    document.body.classList.toggle('has-savebar', Boolean(show));
  }

  // ------------------------------------------------------------------ helpers
  const guildIcon = (g, cls = 'gicon') => (g.icon ? `<img class="${cls}" src="https://cdn.discordapp.com/icons/${esc(g.id)}/${esc(g.icon)}.png?size=128" alt="">`
    : `<div class="${cls}">${esc((g.name || '?').trim().slice(0, 1))}</div>`);
  const userAvatar = (u) => (u?.avatar ? `<img class="avatar" src="${u.avatar.startsWith('http') ? esc(u.avatar) : `https://cdn.discordapp.com/avatars/${esc(u.id)}/${esc(u.avatar)}.png?size=64`}" alt="">`
    : `<span class="avatar">${esc((u?.name || u?.globalName || u?.username || '?').slice(0, 1))}</span>`);
  const who = (r) => `<span class="who">${userAvatar(r.user)}<span>${esc(r.user?.name || r.user_id || '—')}</span></span>`;
  const roleName = (id) => { const r = S.dc?.roles.find((x) => x.id === id); return r ? `@${r.name}` : (id ? `رتبة محذوفة (${id})` : '—'); };
  const roleColor = (id) => { const r = S.dc?.roles.find((x) => x.id === id); return r && r.color ? `#${r.color.toString(16).padStart(6, '0')}` : '#99aab5'; };
  const chName = (id) => { const c = S.dc?.channels.find((x) => x.id === id); return c ? `#${c.name}` : '—'; };

  function md(text, vars = {}) { // Discord-ish markdown preview
    let s = esc(String(text ?? '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m)));
    s = s.replace(/&lt;@!?(\d+)&gt;/g, (m, id) => `<span class="mention">@${esc(id === S.me?.user?.id ? (S.me.user.globalName || S.me.user.username) : 'عضو')}</span>`)
      .replace(/&lt;#(\d+)&gt;/g, (m, id) => `<span class="mention">${esc(chName(id))}</span>`)
      .replace(/&lt;@&amp;(\d+)&gt;/g, (m, id) => `<span class="mention">${esc(roleName(id))}</span>`)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/__(.+?)__/g, '<u>$1</u>').replace(/\*(.+?)\*/g, '<i>$1</i>')
      .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
    return s;
  }

  // ------------------------------------------------------------------ form fields
  const val = (p) => (p in S.draft ? S.draft[p] : getPath(S.settings, p));
  function setDraft(p, v) {
    if (same(v, getPath(S.settings, p))) delete S.draft[p]; else S.draft[p] = v;
    setSaveBar(Object.keys(S.draft).length > 0);
    if (S.fields[p]?.type && ['roles', 'channels', 'tags'].includes(S.fields[p].type)) rerender(p);
    if (S.onDraft) S.onDraft(p, v);
  }
  function channelOptions(kind, selected) {
    const list = S.dc.channels; const kinds = CH_KINDS[kind];
    const cats = list.filter((c) => c.type === 4);
    const opt = (c) => `<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${kind === 'category' ? '📁' : kind === 'voice' ? '🔊' : '#'} ${esc(c.name)}</option>`;
    if (kind === 'category') return cats.map(opt).join('');
    const loose = list.filter((c) => kinds.includes(c.type) && !c.parent_id).map(opt).join('');
    return loose + cats.map((cat) => { const inner = list.filter((c) => kinds.includes(c.type) && c.parent_id === cat.id).map(opt).join(''); return inner ? `<optgroup label="${esc(cat.name)}">${inner}</optgroup>` : ''; }).join('');
  }
  const roleOptions = (selected, exclude = []) => S.dc.roles.filter((r) => !exclude.includes(r.id)).map((r) => `<option value="${esc(r.id)}"${r.id === selected ? ' selected' : ''}>@${esc(r.name)}</option>`).join('');

  function fieldHtml(d) {
    const v = val(d.path);
    const head = `<div><div class="lbl">${esc(d.label)}</div>${d.help ? `<div class="help">${esc(d.help)}</div>` : ''}</div>`;
    const attrs = `data-path="${esc(d.path)}" data-type="${d.type}"`;
    let ctl = ''; let stack = false;
    switch (d.type) {
      case 'toggle': return `<div class="field inline-sw" data-field="${esc(d.path)}">${head}<label class="switch"><input type="checkbox" ${attrs}${v ? ' checked' : ''}><span></span></label></div>`;
      case 'channel': ctl = `<select ${attrs} data-kind="${d.kind || 'text'}"><option value="">— بدون —</option>${channelOptions(d.kind || 'text', v)}</select>`; break;
      case 'role': ctl = `<select ${attrs}><option value="">— بدون —</option>${roleOptions(v)}</select>`; break;
      case 'select': ctl = `<select ${attrs}>${d.options.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`; break;
      case 'num': ctl = `<input type="number" inputmode="numeric" ${attrs} value="${v ?? ''}" min="${d.min ?? ''}" max="${d.max ?? ''}" step="${d.step || 1}" placeholder="${esc(d.placeholder ?? '')}">`; break;
      case 'textarea': stack = true; ctl = `<textarea ${attrs} rows="${d.rows || 3}" maxlength="${d.max || 1000}" placeholder="${esc(d.placeholder || '')}" style="width:100%">${esc(v ?? '')}</textarea>`; break;
      case 'text': stack = true; ctl = `<input type="${d.url ? 'url' : 'text'}" ${attrs} value="${esc(v ?? '')}" maxlength="${d.max || 200}" placeholder="${esc(d.placeholder || '')}" dir="${d.url ? 'ltr' : 'auto'}">`; break;
      case 'roles': case 'channels': case 'tags': {
        stack = true;
        const arr = Array.isArray(v) ? v : [];
        const chips = arr.map((x) => `<span class="chip">${d.type === 'roles' ? `<i class="dot" style="background:${roleColor(x)}"></i>${esc(roleName(x))}` : d.type === 'channels' ? esc(chName(x)) : esc(x)}<button type="button" data-remove="${esc(x)}" data-for="${esc(d.path)}" aria-label="حذف">×</button></span>`).join('');
        const adder = d.type === 'tags'
          ? `<div class="tag-input"><input type="text" data-tag-for="${esc(d.path)}" placeholder="${esc(d.placeholder || 'اكتب ثم اضغط إضافة')}" maxlength="${d.max || 100}"><button type="button" class="btn btn-sm" data-tag-add="${esc(d.path)}">➕ إضافة</button></div>`
          : `<select data-add-to="${esc(d.path)}"><option value="">➕ إضافة…</option>${d.type === 'roles' ? roleOptions(null, arr) : channelOptions(d.kind || 'text', null)}</select>`;
        ctl = `<div class="chips">${chips || '<span class="dim small">لا شيء</span>'}</div>${adder}`;
        break;
      }
      default: ctl = '';
    }
    return `<div class="field${stack ? ' stack' : ''}" data-field="${esc(d.path)}">${head}<div class="ctl">${ctl}</div></div>`;
  }
  const F = (type, path, label, extra = {}) => { const d = { type, path, label, ...extra }; S.fields[path] = d; return fieldHtml(d); };
  function rerender(p) { const sel = `[data-field="${CSS.escape(p)}"]`; const el = $(sel); if (el) { el.outerHTML = fieldHtml(S.fields[p]); I18N.translateDom($(sel)); } }
  const card = (title, body, desc = '') => `<section class="card"><div class="card-title">${title}${desc ? `<span class="desc">— ${esc(desc)}</span>` : ''}</div>${body}</section>`;

  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.addTo) { const p = el.dataset.addTo; if (el.value) setDraft(p, [...(val(p) || []), el.value]); return; }
    const p = el.dataset.path; if (!p) return;
    const t = el.dataset.type;
    if (t === 'toggle') { setDraft(p, el.checked); const mc = el.closest('.mod-card'); if (mc) { mc.classList.toggle('off', !el.checked); const b = mc.querySelector('.badge'); if (b) { b.className = `badge ${el.checked ? 'ok' : 'off-b'}`; b.textContent = el.checked ? 'مفعّل' : 'معطّل'; } } }
    else if (t === 'num') setDraft(p, el.value === '' ? null : Number(el.value));
    else if (t === 'channel' || t === 'role') setDraft(p, el.value || null);
    else if (t === 'select') setDraft(p, el.value === '__default' ? null : S.fields[p]?.numeric ? Number(el.value) : el.value);
  });
  root.addEventListener('input', (e) => { const el = e.target; if (el.dataset.type === 'text' || el.dataset.type === 'textarea') setDraft(el.dataset.path, el.value.trim() === '' && S.fields[el.dataset.path]?.nullable !== false ? null : el.value); });
  root.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) { const p = rm.dataset.for; setDraft(p, (val(p) || []).filter((x) => x !== rm.dataset.remove)); return; }
    const add = e.target.closest('[data-tag-add]');
    if (add) addTag(add.dataset.tagAdd);
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.tagFor) { e.preventDefault(); addTag(e.target.dataset.tagFor); } });
  function addTag(p) {
    const input = $(`[data-tag-for="${CSS.escape(p)}"]`); const items = input.value.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean);
    if (items.length) setDraft(p, [...new Set([...(val(p) || []), ...items])]);
  }

  async function saveDraft() {
    const changes = { ...S.draft }; if (!Object.keys(changes).length) return;
    const btn = $('#saveBtn'); btn.disabled = true;
    try {
      const r = await api(`/api/guilds/${S.gid}/settings`, { method: 'PATCH', body: { changes } });
      S.settings = r.settings; S.draft = {}; setSaveBar(false);
      toast('✅ تم حفظ التغييرات — تُطبّق فوراً على البوت');
      S.cache = {}; renderPage();
    } catch (e) { toast(`❌ ${e.message}`, 'bad'); if (e.data?.path) { const el = $(`[data-field="${CSS.escape(e.data.path)}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } } finally { btn.disabled = false; }
  }
  $('#saveBtn').addEventListener('click', saveDraft);
  $('#discardBtn').addEventListener('click', async () => { const q = $('#sysSearch')?.value || $('#cmdSearch')?.value || ''; S.draft = {}; setSaveBar(false); await renderPage(true); const inp = $('#sysSearch') || $('#cmdSearch'); if (inp && q) { inp.value = q; inp.dispatchEvent(new Event('input', { bubbles: true })); } });
  window.addEventListener('beforeunload', (e) => { if (Object.keys(S.draft).length) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------------ pages
  // ------------------------------------------------------------------ overlays: toasts, dialogs, popovers
  const overlays = [];
  function lockScroll() { document.documentElement.classList.add('scroll-locked'); document.body.classList.add('scroll-locked'); }
  function unlockScroll() { if (!overlays.length && $('#gearPanel')?.classList.contains('hidden') !== false && !document.body.classList.contains('nav-open')) { document.documentElement.classList.remove('scroll-locked'); document.body.classList.remove('scroll-locked'); } }
  function pushOverlay(el, onClose) { const o = { el, onClose }; overlays.push(o); document.body.classList.add('overlay-open'); lockScroll(); return () => { const i = overlays.indexOf(o); if (i >= 0) overlays.splice(i, 1); el.remove(); if (!overlays.length) document.body.classList.remove('overlay-open'); unlockScroll(); }; }
  function closeTopOverlay() { const o = overlays[overlays.length - 1]; if (!o) return false; o.onClose ? o.onClose() : (overlays.pop(), o.el.remove()); return true; }
  function closeOverlays() { while (overlays.length) closeTopOverlay(); }
  function logActivity(msg, kind) { const a = readJSON('nx.activity', []); a.unshift({ m: String(msg).slice(0, 160), k: kind, at: Date.now() }); writeJSON('nx.activity', a.slice(0, 25)); }
  function confirmDlg(message, { title, ok, danger = true, raw = false } = {}) {
    const msg = raw ? message : I18N.tr(message);
    const okLabel = ok || (/^حذف/.test(message) ? t('c.delete') : /^استعادة/.test(message) ? t('c.restore') : t('c.confirm'));
    return new Promise((resolve) => {
      const bg = document.createElement('div'); bg.className = 'modal-bg';
      bg.innerHTML = `<div class="card dlg${danger ? ' danger' : ''}" role="alertdialog" aria-modal="true" aria-labelledby="dlgT"><div class="dlg-ico">${icon(danger ? 'alert' : 'info')}</div><h3 id="dlgT">${esc(title || t('c.dangerT'))}</h3><p>${esc(msg)}</p><div class="row"><button class="btn btn-ghost" data-r="0">${esc(t('c.cancel'))}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${esc(okLabel)}</button></div></div>`;
      let done = false; let close;
      const finish = (v) => { if (done) return; done = true; close(); resolve(v); };
      close = pushOverlay(bg, () => finish(false));
      bg.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) finish(b.dataset.r === '1'); else if (e.target === bg) finish(false); });
      document.body.appendChild(bg); $('[data-r="1"]', bg).focus();
    });
  }
  function popover(anchor, html, cls = '') {
    closeOverlays();
    const pop = document.createElement('div'); pop.className = `popover ${cls}`; pop.innerHTML = html; pop.setAttribute('role', 'menu');
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect(); const rtl = document.documentElement.dir === 'rtl';
    pop.style.top = `${Math.round(r.bottom + 8)}px`;
    if (window.innerWidth < 600) { pop.style.left = '12px'; pop.style.right = '12px'; } else if (rtl) pop.style.left = `${Math.max(12, Math.round(r.left))}px`; else pop.style.right = `${Math.max(12, Math.round(window.innerWidth - r.right))}px`;
    const close = pushOverlay(pop);
    setTimeout(() => {
      const off = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) { document.removeEventListener('pointerdown', off, true); close(); } };
      document.addEventListener('pointerdown', off, true);
    }, 0);
    I18N.translateDom(pop);
    return { pop, close };
  }

  // ------------------------------------------------------------------ navigation model (all original pages, regrouped)
  // ZMN-style module organisation (zmn.sa/dashboard), NEXORA identity:
  // overview = Server Statistics + Server health + Module Management,
  // then one page per module (Security, Moderation, Ticketing, Welcoming,
  // Logging, Leveling, Recruitment, Community & economy, Analytics).
  const NAV = [
    ['overview', [['overview', 'grid'], ['analytics', 'activity'], ['systems', 'power']]],
    ['server', [['security', 'shield'], ['moderation', 'shield'], ['tickets', 'ticket'], ['logs', 'scroll'], ['staff', 'users'], ['general', 'sliders'], ['channels', 'hash']]],
    ['community', [['welcome', 'userPlus'], ['leveling', 'star'], ['economy', 'coins'], ['activities', 'trophy'], ['gameroles', 'gamepad'], ['tempvoice', 'headphones'], ['messages', 'message'], ['vip', 'gem'], ['embeds', 'message']]],
    ['notifications', [['news', 'radio']]],
    ['ai', [['ai', 'sparkle'], ['aiadmin', 'activity'], ['aimod', 'shield'], ['voice', 'headphones']]],
    ['tools', [['backups', 'database']]],
  ];
  const PAGE_GROUP = {}; const PAGE_ICON = {};
  NAV.forEach(([g, items]) => items.forEach(([id, ic]) => { PAGE_GROUP[id] = g; PAGE_ICON[id] = ic; }));

  const P = {};
  P.overview = async () => {
    const [o, an, prof] = await Promise.all([
      api(`/api/guilds/${S.gid}/overview`),
      api(`/api/guilds/${S.gid}/analytics`).then((r) => r.analytics).catch(() => null),
      api('/api/me/profile').then((r) => r.profile).catch(() => null),
    ]);
    if (prof) S.profile = prof;
    const mine = prof?.guilds?.find((g) => g.guildId === S.gid);
    const stat = (ico, v, l) => `<div class="card stat"><span class="ico">${icon(ico)}</span><span class="l">${l}</span><span class="v">${v}</span></div>`;
    const on = o.modules.filter((m) => m.enabled).length;
    const health = Math.max(0, Math.min(100, an?.health?.score ?? an?.score ?? 0));
    const maxG = Math.max(1, ...o.topGames.map((g) => g.total));
    const alerts = [];
    if (o.counts.openReports) alerts.push(`<a class="alert-row bad" href="#/g/${S.gid}/moderation">🚨 ${num(o.counts.openReports)} بلاغ معلق</a>`);
    if (o.tickets.open) alerts.push(`<a class="alert-row warn" href="#/g/${S.gid}/tickets">🎫 ${num(o.tickets.open)} تذكرة مفتوحة</a>`);
    if (o.modules.length - on) alerts.push(`<a class="alert-row info" href="#/g/${S.gid}/systems">⏸️ ${num(o.modules.length - on)} نظام معطّل</a>`);
    const act = readJSON('nx.activity', []).slice(0, 3);
    return `<div class="zmn-hero"><span class="live-dot"></span><b>NEXORA Online</b><small>${esc(S.dc?.guild?.name || '')} · ${num(on)}/${num(o.modules.length)} ${esc(t('ov.enabled'))}</small></div>
    <h2 class="sec-h">Server Statistics</h2>
    <div class="grid g5">${stat('users', num(o.guild.members), 'الأعضاء')}${stat('eye', num(o.guild.online), 'متصل الآن')}${stat('message', num(o.activity.messages7d), 'رسالة (7 أيام)')}${stat('volume', num(o.activity.voiceMinutes7d), 'دقيقة صوتية (7 أيام)')}${stat('ticket', `${num(o.tickets.open || 0)} / ${num(o.tickets.total || 0)}`, 'تذاكر مفتوحة / الكل')}</div>
    <h2 class="sec-h">Your Stats</h2>
    <div class="grid g4">${stat('coins', num(mine?.coins), 'Points · نقاطك')}${stat('gem', mine?.vipTier ? esc(mine.vipTier) : '—', 'Premium')}${stat('trophy', mine ? '#' + num(mine.rankXp) : '—', 'Rank · ترتيب XP')}
      <div class="card stat health-card"><span class="ico">${icon('activity')}</span><span class="l">Server health</span><span class="v">${num(health)}<small>/100</small></span><div class="bar"><i style="width:${health}%"></i></div></div></div>
    ${localStorage.getItem('nx.premiumBanner') === 'off' ? '' : `<div class="premium-banner" id="premiumBanner"><span class="pb-ico">${icon('gem')}</span><div><b>NEXORA Premium</b><small>مزايا VIP والخلفيات والهدايا داخل سيرفرك</small></div><a class="btn btn-white btn-sm" href="#/profile/premium">اكتشف</a><button class="icon-btn pb-x" type="button" id="premiumBannerX" aria-label="×">${icon('x')}</button></div>`}
    <h2 class="sec-h">Module Management</h2>
    <div class="grid g3 mod-grid">${o.modules.map((m) => `<a class="card mod-tile${m.enabled ? '' : ' off'}" href="#/g/${S.gid}/systems"><span class="ico">${modIcon(m)}</span><b>${esc(m.name)}</b><span class="badge ${m.enabled ? 'ok' : 'off-b'}">${m.enabled ? 'مفعّل' : 'معطّل'}</span></a>`).join('')}</div>
    <div class="row" style="margin:12px 0 4px"><a class="btn btn-sm" href="#/g/${S.gid}/systems">${icon('power')}تعديل الأنظمة</a></div>
    <h2 class="sec-h">Server Analytics</h2>
    ${card('', `<div class="row an-tools"><label class="switch-row"><span>Compare periods</span><label class="switch"><input type="checkbox" id="anCompare"><span></span></label></label>
      <select id="anPeriod" aria-label="Period"><option value="7">آخر 7 أيام</option><option value="30">آخر 30 يوم</option></select>
      <a class="btn btn-sm" href="#/g/${S.gid}/analytics">التحليلات الكاملة ←</a></div>
      <div class="an-chart" id="anChart">${o.topGames.length ? o.topGames.map((g) => `<div class="an-row"><span>${esc(g.name)}</span><div class="bar"><i style="width:${Math.round((g.total / maxG) * 100)}%"></i></div><b>${num(g.total)}</b></div>`).join('') : '<div class="empty">لا توجد بيانات نشاط بعد</div>'}</div>
      <p class="muted small">نشاط 7 أيام: 💬 ${num(o.activity.messages7d)} رسالة • 🔊 ${num(o.activity.voiceMinutes7d)} دقيقة صوت • 👥 ${num(o.activity.activePlayers7d)} لاعب نشط • 🏆 ${num(o.counts.tournaments)} بطولة • 🚨 ${num(o.counts.openReports)} بلاغ معلق</p>`)}
    <div class="grid g2">
      ${card('🏅 لوحة الصدارة (XP)', o.leaderboard.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>العضو</th><th>المستوى</th><th>XP</th></tr></thead><tbody>${o.leaderboard.map((r, i) => `<tr><td><span class="rank-n rank-${i + 1}">${i + 1}</span></td><td>${who(r)}</td><td>${r.level}</td><td>${num(r.xp)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد نشاط بعد</div>')}
      <div>${card('🔥 الأكثر نشاطاً (7 أيام)', o.topActive.length ? o.topActive.map((r) => `<div class="row" style="justify-content:space-between;margin-bottom:8px">${who(r)}<span class="muted small">💬 ${num(r.msgs)} • 🔊 ${num(r.vm)}د</span></div>`).join('') : '<div class="empty">—</div>')}
      ${card('⌨️ أكثر الأوامر استخداماً', o.topCommands.length ? `<div class="chips">${o.topCommands.map((c) => `<span class="chip"><span class="ltr">/${esc(c.command)}</span> <b>${num(c.uses)}</b></span>`).join('')}</div>` : '<div class="empty">—</div>')}</div>
    </div>
    <div class="grid g2">${card('⚠️ ' + t('ov.alerts'), alerts.length ? alerts.join('') : `<div class="empty">✅ ${esc(t('ov.none'))}</div>`)}
      ${card('🕘 ' + t('ov.activity'), `<div class="row" style="justify-content:space-between"><b>${num(on)} / ${num(o.modules.length)}</b><span class="muted">${esc(t('ov.enabled'))}</span></div><div class="bar" style="margin:8px 0 12px"><i style="width:${o.modules.length ? Math.round(on / o.modules.length * 100) : 0}%"></i></div>` + (act.length ? act.map((a) => `<div class="row small" style="justify-content:space-between"><span>${esc(a.m)}</span><span class="dim">${esc(ago(a.at))}</span></div>`).join('') : '<div class="empty">—</div>'))}</div>`;
  };
  root.addEventListener('click', (e) => { if (e.target.closest('#premiumBannerX')) { localStorage.setItem('nx.premiumBanner', 'off'); $('#premiumBanner')?.remove(); } });

  P.general = () => {
    const def = S.meta.commands;
    const cmdRows = def.map((c) => {
      const disabled = (val('disabledCommands') || []).includes(c.name);
      const perm = val(`permissions.${c.name}`); const cd = val(`cooldowns.${c.name}`);
      const locked = ['config', 'setup'].includes(c.name);
      return `<tr><td><b class="ltr">/${esc(c.name)}</b><div class="dim small">${esc(c.description)}</div></td>
        <td>${locked ? '<span class="badge">دائماً</span>' : `<label class="switch"><input type="checkbox" data-cmd-toggle="${esc(c.name)}"${disabled ? '' : ' checked'}><span></span></label>`}</td>
        <td><select data-path="permissions.${esc(c.name)}" data-type="select"><option value="__default">افتراضي (${esc(LV[c.permission])})</option>${Object.entries(LV).map(([k, l]) => `<option value="${k}"${perm === k ? ' selected' : ''}>${l}</option>`).join('')}</select></td>
        <td><input class="num-sm" type="number" inputmode="numeric" min="0" max="3600" data-path="cooldowns.${esc(c.name)}" data-type="num" value="${cd ?? ''}" placeholder="${c.cooldown}"></td></tr>`;
    }).join('');
    return card('🌐 اللغة والمظهر', F('select', 'language', 'لغة البوت', { options: [['ar', 'العربية'], ['en', 'English']], help: 'لغة ردود البوت في هذا السيرفر' })
        + F('select', 'theme', 'ثيم الرسائل', { options: [['dark', '🌙 داكن'], ['light', '☀️ فاتح']], help: 'ألوان رسائل Embed' }))
      + card('👮 رتب الطاقم', F('roles', 'roles.admin', 'رتب الأدمن', { help: 'صلاحية إدارة البوت بالكامل' }) + F('roles', 'roles.mod', 'رتب المشرفين', { help: 'أوامر الرقابة' }))
      + card('⌨️ الأوامر: التفعيل والصلاحيات والكولداون', `<p class="muted small">اترك الحقل فارغاً للقيمة الافتراضية. الكولداون بالثواني (الأدمن مستثنى).</p><input class="search" type="text" id="cmdSearch" placeholder="🔎 ابحث عن أمر…"><div class="table-wrap"><table id="cmdTable"><thead><tr><th>الأمر</th><th>مفعّل</th><th>الصلاحية</th><th>كولداون</th></tr></thead><tbody>${cmdRows}</tbody></table></div>`);
  };
  const LV = { everyone: 'الجميع', mod: 'مشرف', admin: 'أدمن', owner: 'المالك' };
  root.addEventListener('change', (e) => {
    const n = e.target.dataset.cmdToggle; if (!n) return;
    const cur = new Set(val('disabledCommands') || []); if (e.target.checked) cur.delete(n); else cur.add(n);
    setDraft('disabledCommands', [...cur]);
  });
  root.addEventListener('input', (e) => { if (e.target.id === 'sysSearch') { const q = norm(e.target.value.trim()); $$('#sysGrid .mod-card').forEach((c) => { c.classList.toggle('hidden', Boolean(q) && !norm(c.textContent).includes(q)); }); } });
  root.addEventListener('change', async (e) => {
    const el = e.target; const cardEl = el.closest?.('.mod-card[data-sys]');
    if (!cardEl || el.dataset.type !== 'toggle' || el.checked) return;
    if (!['automod', 'aimod', 'raidGuard', 'verification', 'logging'].includes(cardEl.dataset.sys)) return;
    el.checked = true;
    if (await confirmDlg('تعطيل نظام حماية؟ السيرفر هيبقى بدون الحماية دي لحد ما تفعّلها تاني.')) { el.checked = false; setDraft(el.dataset.path, false); }
  }, true);
  root.addEventListener('input', (e) => { if (e.target.id === 'cmdSearch') { const q = e.target.value.trim().toLowerCase(); $$('#cmdTable tbody tr').forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; }); } });

  P.systems = () => `<div class="notice">فعّل أو عطّل أي نظام — التغيير يُطبّق على البوت مباشرة بعد الحفظ. الأوامر التابعة لنظام معطّل ترد برسالة توضيحية.</div>
    <input class="search" type="search" id="sysSearch" placeholder="🔎 ابحث عن نظام…" style="margin-bottom:14px"><div class="grid g2" id="sysGrid">${S.meta.modules.map((m) => { S.fields[m.path] = { type: 'toggle', path: m.path, label: m.name }; const on = val(m.path) !== false;
      return `<div class="card mod-card${on ? '' : ' off'}" data-field="${esc(m.path)}" data-sys="${esc(m.id)}"><div class="me">${modIcon(m)}</div><div class="mt"><b>${esc(m.name)} <span class="badge ${on ? 'ok' : 'off-b'}">${on ? 'مفعّل' : 'معطّل'}</span></b><span class="muted small">${esc(m.desc)}</span></div><label class="switch"><input type="checkbox" data-path="${esc(m.path)}" data-type="toggle"${on ? ' checked' : ''}><span></span></label></div>`; }).join('')}</div>`;

  // ------------------------------------------------------------------ AI admin assistant page («مساعد الإدارة»)
  // Every field below maps to an aiAdmin.* setting the bot actually enforces
  // (systems/aiadminServer.js, aiadmin.js, welcome.js, guildMemberAdd.js, ticketAssistant.js).
  // Saving aiAdmin.* is admin-only on the server (owner/Administrator).
  const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  P.aiadmin = () => {
    const days = val('aiAdmin.report.days') ?? [0, 1, 2, 3, 4, 5, 6];
    const goals = Array.isArray(val('aiAdmin.goals')) ? val('aiAdmin.goals') : [];
    const dayBoxes = `<div class="field stack"><div><div class="lbl">أيام التقرير</div><div class="help">الأيام اللي يوصلك فيها التقرير الصباحي (بدون أي يوم = ما يوصل أبدًا)</div></div>
      <div class="ctl"><div class="chips">${DAY_NAMES.map((n, i) => `<label class="chip"><input type="checkbox" data-report-day="${i}"${days.includes(i) ? ' checked' : ''}> ${n}</label>`).join('')}</div></div></div>`;
    const goalRows = goals.length ? goals.map((g, i) => {
      const pct = g.target ? Math.min(100, Math.round(((g.current || 0) / g.target) * 100)) : 0;
      return `<div class="field stack" data-goal-row="${i}"><div><div class="lbl">${i + 1}. ${esc(g.text || '')}</div><div class="help">${pct}% (${num(g.current || 0)} / ${num(g.target || 0)})</div></div>
        <div class="ctl"><div class="row" style="flex-wrap:wrap;gap:8px">
          <input type="text" data-goal-field="text" data-goal-i="${i}" value="${esc(g.text || '')}" maxlength="160" placeholder="نص الهدف" style="flex:2;min-width:160px">
          <input type="number" inputmode="numeric" data-goal-field="current" data-goal-i="${i}" value="${esc(g.current ?? 0)}" min="0" max="10000000" placeholder="الحالي" style="flex:1;min-width:90px">
          <input type="number" inputmode="numeric" data-goal-field="target" data-goal-i="${i}" value="${esc(g.target ?? '')}" min="1" max="10000000" placeholder="الهدف" style="flex:1;min-width:90px">
          <button type="button" class="btn btn-sm btn-danger" data-goal-remove="${i}">حذف</button>
        </div></div></div>`;
    }).join('') : '<div class="empty">لا توجد أهداف بعد — ضيف أول هدف، أو قل في قناة مساعد الإدارة: «ضيف هدف: نوصل 100 عضو»</div>';
    return `<div class="notice">🤖 إعدادات قناة «مساعد-الإدارة» وأدواتها — الحفظ هنا لمالك السيرفر أو Administrator فقط، ويُطبّق على البوت فورًا بعد الحفظ. مفاتيح الذكاء نفسها تبقى في الاستضافة ولا تظهر هنا أبدًا.</div>
    <div class="grid g2"><div>
      ${card('🤖 المساعد والقناة', F('toggle', 'aiAdmin.enabled', 'تفعيل مساعد الإدارة', { help: 'إيقافه يوقف الردود والتقارير والتنبيهات في قناة الإدارة' })
        + F('channel', 'aiAdmin.channelId', 'قناة مساعد الإدارة', { help: 'القناة الخاصة بالإدارة — تُنشأ تلقائيًا عند إضافة البوت أو /setup' })
        + F('toggle', 'aiAdmin.fullBot', '🧩 قدرات البوت الكاملة', { help: 'المساعد = البوت نفسه: اقتصاد ومتجر وVIP وسحوبات وفعاليات ومهام وكلانات وLFG وتذاكر وتحقق وردود تلقائية وقوالب وملخص وصوت مباشر وتنبيهات وكل أنظمة البوت بالكلام الطبيعي. إيقافه يوقف هذه القدرات فقط ويبقي الإشراف الأساسي' })
        + F('toggle', 'aiAdmin.smartWelcome', '🎮 الترحيب الذكي', { help: 'رسالة الترحيب توجّه العضو المعروفة لعبته لقناة لعبته ورتبتها' }))}
      ${card('🎫 مساعد الإدارة داخل التذاكر', F('toggle', 'aiAdmin.tickets.enabled', 'يرد داخل التذكرة أولًا', { help: 'يرحب بالعضو ويساعده أو يجمع المعلومات الناقصة، وينادي الإدارة بمنشن وملخص بس لو الموضوع كبير/حساس أو محتاج قرار إدارة. إيقافه يرجّع منشن الإدارة الفوري عند فتح كل تذكرة' })
        + F('num', 'aiAdmin.tickets.maxReplies', 'أقصى ردود للمساعد في التذكرة', { min: 1, max: 20, help: 'بعدها لو ما اتحلتش المشكلة يصعّد للإدارة بملخص' })
        + F('num', 'aiAdmin.tickets.cooldownSeconds', 'مهلة بين ردود المساعد (ثانية)', { min: 0, max: 300, help: 'تمنع الإزعاج والتكلفة مع الرسائل السريعة — التصعيد الحساس لا ينتظرها' }))}
      ${card('🧠 غرفة فريق الذكاء', F('toggle', 'aiAdmin.teamRoom.enabled', 'تفعيل غرفة الفريق', { help: 'قناة خاصة بالإدارة بس، كل ذكاء في الفريق يتكلم فيها باسمه ودوره وأيقونته: مين سأل مين، مين سلّم الشغل لزميله لما ما قدر أو الشغل مش شغله، والنتيجة. تُنشأ تلقائيًا في أي سيرفر' })
        + F('channel', 'aiAdmin.teamRoom.channelId', 'قناة غرفة الفريق', { help: 'فارغ = تُنشأ «غرفة-الفريق» تلقائيًا وتُتبنّى لو موجودة بالاسم، بدون تكرار' })
        + F('select', 'aiAdmin.teamRoom.verbosity', 'إيش يظهر في الغرفة', { options: [['handoffs', 'التسليمات بس: سؤال الزميل + النتيجة + الفشل (الافتراضي)'], ['all', 'كل شيء: + كل مهمة منجزة وملاحظات الفريق']] })
        + F('num', 'aiAdmin.teamRoom.maxPerHour', 'أقصى رسائل في الساعة', { min: 1, max: 120, help: 'الأحداث تتجمّع وتتكررش، والزيادة تتلخص في سطر — بدون إزعاج وبدون منشن' })
        + F('toggle', 'aiAdmin.teamRoom.staffCanChat', 'الإدارة تقدر تكتب في الغرفة', { help: 'مفعّل افتراضيًا: اكتبوا سؤالكم في الغرفة وكل ذكاء بيرد باسمه ودوره. إيقافه = الإدارة تشوف بس والذكاءات هي اللي تتكلم' }))}
      ${card('🌅 التقرير الصباحي', F('toggle', 'aiAdmin.report.enabled', 'تفعيل التقرير الصباحي')
        + F('num', 'aiAdmin.report.hour', 'الساعة', { min: 0, max: 23 })
        + F('num', 'aiAdmin.report.minute', 'الدقيقة', { min: 0, max: 59 })
        + dayBoxes
        + F('toggle', 'aiAdmin.report.showGoals', '🎯 إظهار الأهداف في التقرير'))}
      ${card('🚨 تنبيهات الخطر الفورية', F('toggle', 'aiAdmin.alerts.enabled', 'تفعيل كل التنبيهات')
        + F('toggle', 'aiAdmin.alerts.raid', '🛡️ تنبيهات الريد (دخول جماعي سريع)')
        + F('toggle', 'aiAdmin.alerts.spam', '📨 تنبيهات السبام')
        + F('toggle', 'aiAdmin.alerts.suspicious', '👀 عضو مشبوه (حساب جديد جدًا)')
        + F('toggle', 'aiAdmin.alerts.alt', '🎭 حساب بديل محتمل (نفس الصورة أو اسم قريب)'))}
    </div><div>
      ${card('🗣️ أدوات الكلام في قناة الإدارة', F('toggle', 'aiAdmin.tools.search.enabled', '🔍 البحث في رسائل القنوات')
        + F('num', 'aiAdmin.tools.search.messageLimit', 'حد رسائل البحث لكل قناة', { min: 5, max: 100 })
        + F('toggle', 'aiAdmin.tools.summarize.enabled', '📝 تلخيص القنوات')
        + F('num', 'aiAdmin.tools.summarize.messageLimit', 'حد رسائل التلخيص', { min: 5, max: 100 })
        + F('toggle', 'aiAdmin.tools.translate.enabled', '🌐 الترجمة')
        + F('toggle', 'aiAdmin.tools.tournaments', '🏆 إنشاء البطولات بالكلام')
        + F('toggle', 'aiAdmin.tools.announcements', '📣 صياغة ونشر الإعلانات بالكلام')
        + F('toggle', 'aiAdmin.tools.scheduling', '🗓️ الجدولة بالكلام', { help: 'تذكيرات الإدارة والمنشورات المجدولة وأحداث Discord — إيقافها يوقف إنشاءها ويرسل المجدول لاحقًا عند إعادة التفعيل' }))}
      ${card('💤 الخاملون والحسابات المشبوهة', F('toggle', 'aiAdmin.inactive.enabled', 'كشف الأعضاء الخاملين بالكلام')
        + F('num', 'inactive.days', 'عتبة الخمول (أيام)', { min: 1, max: 365, help: 'نفس عتبة صفحة القنوات والرتب — بعدها يُعتبر العضو خاملًا' })
        + F('toggle', 'aiAdmin.suspicion.enabled', 'كشف الحسابات المشبوهة/البديلة عند الدخول', { help: 'تنبيه للإدارة فقط — بدون أي عقوبة تلقائية' })
        + F('select', 'aiAdmin.suspicion.sensitivity', 'حساسية الكشف', { options: [['low', 'منخفضة — إشارتان مع تطابق صورة/اسم'], ['normal', 'عادية — إشارتان أو نفس الصورة'], ['high', 'عالية — أي إشارة واحدة (حساب أقل من 7 أيام يُحسب)']] }))}
      ${card('🩺 صحة السيرفر الأسبوعية', F('toggle', 'aiAdmin.health.enabled', 'تفعيل تقرير الصحة الأسبوعي')
        + F('select', 'aiAdmin.health.day', 'يوم التقرير', { numeric: true, options: DAY_NAMES.map((n, i) => [i, n]) })
        + F('num', 'aiAdmin.health.hour', 'الساعة', { min: 0, max: 23 })
        + F('num', 'aiAdmin.health.minute', 'الدقيقة', { min: 0, max: 59 }))}
    </div></div>
    ${card('🎯 أهداف السيرفر', `<p class="muted small">نفس لوحة الأهداف اللي يديرها المساعد بالكلام («ضيف هدف…»، «تقدم الهدف…»). عدّل النص والتقدم الحالي وقيمة الهدف ثم احفظ.</p>${goalRows}
      <div class="row" style="margin-top:10px"><button type="button" class="btn btn-sm btn-primary" id="goalAdd"${goals.length >= 20 ? ' disabled' : ''}>➕ إضافة هدف</button></div>`)}`;
  };
  root.addEventListener('change', (e) => {
    if (e.target.dataset.reportDay === undefined) return;
    const days = $$('[data-report-day]').filter((x) => x.checked).map((x) => Number(x.dataset.reportDay)).sort((a, b) => a - b);
    setDraft('aiAdmin.report.days', days);
  });
  root.addEventListener('input', (e) => {
    const f = e.target.dataset.goalField; if (!f) return;
    const goals = (val('aiAdmin.goals') || []).map((g) => ({ ...g }));
    const i = Number(e.target.dataset.goalI); if (!goals[i]) return;
    goals[i][f] = f === 'text' ? e.target.value : Number(e.target.value);
    setDraft('aiAdmin.goals', goals);
  });
  root.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-goal-remove]');
    if (rm) { setDraft('aiAdmin.goals', (val('aiAdmin.goals') || []).filter((_, i) => i !== Number(rm.dataset.goalRemove))); renderPage(true); return; }
    if (e.target.id === 'goalAdd') {
      const goals = [...(val('aiAdmin.goals') || [])];
      if (goals.length >= 20) return toast('الحد الأقصى 20 هدفًا', 'bad');
      goals.push({ text: 'هدف جديد', target: 100, current: 0 });
      setDraft('aiAdmin.goals', goals); renderPage(true);
    }
  });

  async function messagesList() { if (!S.cache.messages) S.cache.messages = (await api(`/api/guilds/${S.gid}/messages`)).messages; return S.cache.messages; }
  const msgVal = (m) => m.custom ?? m.default;
  function previewVars() { const u = S.me.user; return { user: `<@${u.id}>`, username: u.username, server: S.dc.guild.name, count: S.cache.memberCount || 128, id: u.id }; }

  P.welcome = async () => {
    const msgs = await messagesList();
    const get = (k) => msgs.find((m) => m.key === k);
    const editor = (k, label, rows = 3) => { const m = get(k); return `<div class="field stack"><div><div class="lbl">${label} ${m.custom != null ? '<span class="badge ok">مخصص</span>' : ''}</div><div class="help">المتغيرات: {user} {username} {server} {count} {id}</div></div><div class="ctl"><textarea rows="${rows}" data-msg="${esc(k)}">${esc(msgVal(m))}</textarea><div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" data-msg-save="${esc(k)}">💾 حفظ النص</button><button class="btn btn-sm btn-ghost" data-msg-reset="${esc(k)}">↩️ الافتراضي</button></div></div></div>`; };
    S.onDraft = () => updateWelcomePreview();
    setTimeout(updateWelcomePreview, 0);
    const designs = S.meta.welcomeDesigns || { templates: [], backgrounds: [] };
    const curTpl = val('welcome.template') || 'classic';
    const curBg = val('welcome.background') || 'starry-mountains';
    const bgThumb = (designs.backgrounds.find((b) => b.id === curBg) || {}).thumb;
    const tplGrid = `<div class="wdesign" id="wTplGrid">${designs.templates.map((tp) => `<button type="button" data-welcome-template="${esc(tp.id)}" class="${tp.id === curTpl ? 'sel' : ''}"><span class="tpl-mock" ${bgThumb ? `style="background-image:linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.35)),url('${esc(bgThumb)}')"` : ''}><i></i><b>أهلاً وسهلاً!</b><small>العضو رقم 14</small></span><span>${esc(tp.ar)}</span></button>`).join('')}</div>`;
    const bgGrid = `<div class="wdesign" id="wBgGrid">${designs.backgrounds.map((b) => `<button type="button" data-welcome-bg="${esc(b.id)}" class="${b.id === curBg ? 'sel' : ''}">${b.thumb ? `<img src="${esc(b.thumb)}" alt="" loading="lazy">` : `<span class="noimg">${b.id === 'custom' ? '🔗' : '🎨'}</span>`}<span>${esc(b.ar)}</span></button>`).join('')}</div>`;
    return `<div class="grid g2"><div>${card('⚙️ الإعدادات', F('toggle', 'welcome.enabled', 'تفعيل رسالة الترحيب') + F('channel', 'channels.welcome', 'قناة الترحيب') + F('toggle', 'welcome.dm', 'إرسال رسالة خاصة للعضو') + F('toggle', 'welcome.card', '🖼️ بطاقة ترحيب مصممة (صورة العضو، اسمه، رقمه واسم السيرفر)') + F('text', 'welcome.color', 'لون شريط البطاقة (HEX)', { max: 7, placeholder: '#8b5cf6', help: 'مثال: #8b5cf6 بنفسجي، #00e5ff سماوي، #ffd166 ذهبي' }) + F('text', 'welcome.image', 'صورة مخصصة (رابط https) — عند اختيار «صورة مخصصة»', { url: true, max: 500, placeholder: 'https://…/banner.png' }) + F('roles', 'roles.autoJoin', 'رتب تلقائية عند الدخول') + F('toggle', 'welcome.showInviter', '📨 إظهار من دعا العضو في الترحيب', { help: 'يكتب في الترحيب: دعاه عضو من داخل السيرفر، أو دخل من موقع خارجي زي DISBOARD — ولو المصدر مش معروف ما بيخمّنش' }) + F('toggle', 'leave.enabled', 'تفعيل رسالة المغادرة') + F('select', 'leave.destination', 'مكان رسالة المغادرة', { options: [['news', '📰 قناة الأخبار news (الافتراضي)'], ['leave', '👋 قناة المغادرة أولًا']], help: 'لو المكان المختار مش موجود البوت يجرّب الثاني تلقائيًا وما يسكت' }) + F('channel', 'channels.leave', 'قناة المغادرة') + F('channel', 'channels.news', 'قناة الأخبار (مكان الوداع الافتراضي)'))}
      ${card('🎛️ خيارات الترحيب', F('toggle', 'welcome.buttonsRules', 'زر «اقرأ القوانين»') + F('channel', 'welcome.rulesChannelId', 'قناة القوانين') + F('toggle', 'welcome.buttonsSayHi', 'زر «قل مرحبًا»') + F('channel', 'welcome.sayHiChannelId', 'قناة قول مرحبًا') + F('toggle', 'welcome.reactWave', 'تفاعل 👋 على رسالة الترحيب') + F('toggle', 'welcome.firstMessageReact', 'تفاعل 🎉 على أول رسالة للعضو') + F('toggle', 'welcome.returning', 'ترحيب خاص بالعائدين') + F('num', 'welcome.autoDeleteMinutes', 'حذف رسالة الترحيب تلقائيًا بعد (دقائق، 0 = أبدًا)', { min: 0, max: 10080 }))}</div>
      <div>${card('👁️ معاينة مباشرة', '<div id="wPreview"></div>')}</div></div>
      ${card('🖼️ قالب بطاقة الترحيب — اختر التصميم', tplGrid)}
      ${card('🌄 خلفية البطاقة — صور حقيقية', bgGrid)}
      ${card('✍️ نصوص الرسائل', editor('welcome.topText', 'النص فوق البطاقة', 2) + editor('welcome.cardLine1', 'سطر البطاقة الأول', 2) + editor('welcome.cardLine2', 'سطر البطاقة الثاني', 2) + editor('welcome.returningTop', 'نص العائدين فوق البطاقة', 2) + editor('welcome.returningLine1', 'سطر العائدين الأول', 2) + editor('welcome.returningLine2', 'سطر العائدين الثاني', 2) + editor('welcome.title', 'عنوان الترحيب', 2) + editor('welcome.message', 'نص الترحيب', 5) + editor('welcome.footer', 'التذييل', 2) + editor('welcome.dm', 'الرسالة الخاصة', 3) + editor('leave.message', 'رسالة المغادرة', 3))}`;
  };
  function updateWelcomePreview() {
    const el = $('#wPreview'); if (!el) return;
    const v = previewVars(); const txt = (k) => { const t = $(`[data-msg="${k}"]`); return t ? t.value : ''; };
    const bgSel = (S.meta.welcomeDesigns?.backgrounds || []).find((b) => b.id === (val('welcome.background') || 'starry-mountains'));
    const img = (val('welcome.background') === 'custom' ? val('welcome.image') : bgSel?.thumb) || val('welcome.image');
    el.innerHTML = `<div class="dc-preview"><div class="dc-msg"><span class="avatar">🤖</span><div style="flex:1;min-width:0"><span class="dc-name">البوت</span><span class="dc-bot">BOT</span>
      <div>${md(txt('welcome.topText') || '{user}', v)}</div><div class="dc-embed"><div class="thumb"></div><div class="t">${md(txt('welcome.title'), v)}</div><div class="d">${md(txt('welcome.message'), v)}</div>${img && /^https:\/\//.test(img) ? `<img class="big" src="${esc(img)}" alt="">` : ''}<div class="f">${md(txt('welcome.footer'), v)}</div></div></div></div>
      <div class="dim small" style="margin-top:12px">رسالة المغادرة:</div><div class="dc-embed" style="border-color:#f1c40f"><div class="d">${md(txt('leave.message'), v)}</div></div></div>`;
  }
  root.addEventListener('input', (e) => { if (e.target.dataset.msg) { updateWelcomePreview(); const p = e.target.closest('.msg-item')?.querySelector('.pv'); if (p) p.innerHTML = md(e.target.value, previewVars()); } });
  root.addEventListener('click', async (e) => {
    const wt = e.target.closest('[data-welcome-template]'); const wb = e.target.closest('[data-welcome-bg]');
    if (wt) { setDraft('welcome.template', wt.dataset.welcomeTemplate); document.querySelectorAll('[data-welcome-template]').forEach((b) => b.classList.toggle('sel', b === wt)); return; }
    if (wb) { setDraft('welcome.background', wb.dataset.welcomeBg); document.querySelectorAll('[data-welcome-bg]').forEach((b) => b.classList.toggle('sel', b === wb)); return; }
    const s = e.target.closest('[data-msg-save]'); const r = e.target.closest('[data-msg-reset]');
    if (!s && !r) return;
    const key = (s || r).dataset.msgSave || (s || r).dataset.msgReset;
    try {
      if (s) await api(`/api/guilds/${S.gid}/messages`, { method: 'PUT', body: { key, value: $(`[data-msg="${CSS.escape(key)}"]`).value } });
      else await api(`/api/guilds/${S.gid}/messages/${encodeURIComponent(key)}`, { method: 'DELETE' });
      toast(s ? '✅ تم حفظ النص' : '↩️ تمت الاستعادة للنص الافتراضي'); S.cache.messages = null; renderPage(true);
    } catch (err) { toast(`❌ ${err.message}`, 'bad'); }
  });

  P.channels = () => {
    const ch = [['logs', '📜 السجلات العامة'], ['modLogs', '🛡️ سجل الرقابة'], ['reports', '🚨 البلاغات'], ['transcripts', '🧾 نسخ التذاكر'], ['news', '📰 الأخبار'], ['updates', '🆕 التحديثات'], ['lfg', '🔎 البحث عن لاعبين'], ['tournaments', '🏆 البطولات'], ['events', '📅 الفعاليات'], ['levelUp', '⭐ إعلانات المستوى'], ['giveaways', '🎁 السحوبات'], ['challengesReview', '🎯 مراجعة التحديات'], ['streams', '🔴 تنبيهات البث']];
    const roles = [['muted', '🔇 رتبة الميوت'], ['vip', '💎 رتبة VIP'], ['potw', '👑 لاعب الأسبوع'], ['inactive', '💤 غير النشطين'], ['eventPing', '📣 تنبيه الفعاليات']];
    return `<div class="notice">💡 أسرع طريقة: اكتب <code>/setup quick</code> في السيرفر لإنشاء كل القنوات والرتب تلقائياً، ثم عدّلها هنا.</div>
      <div class="grid g2">${card('# القنوات', ch.map(([k, l]) => F('channel', `channels.${k}`, l)).join(''))}<div>${card('📁 التصنيفات', F('channel', 'categories.tickets', '🎫 تصنيف التذاكر', { kind: 'category' }) + F('channel', 'categories.clans', '🏰 تصنيف الكلانات', { kind: 'category' }) + F('channel', 'categories.tempVoice', '🔊 تصنيف الرومات المؤقتة', { kind: 'category' }))}
      ${card('🎭 الرتب', roles.map(([k, l]) => F('role', `roles.${k}`, l)).join('') + F('num', 'inactive.days', 'أيام عدم النشاط', { min: 1, max: 365, help: 'بعدها يُعتبر العضو غير نشط' }))}</div></div>`;
  };

  P.gameroles = () => `<div class="notice">اربط كل لعبة برتبة. بعد الحفظ أرسل لوحة الأزرار في السيرفر بـ <code>/setup gameroles</code> ليختار الأعضاء لعبتهم.</div>`
    + card('🎮 رتب الألعاب', S.meta.games.map((g) => F('role', `gameRoles.${g.id}`, `${g.emoji} ${g.name}`)).join(''));

  P.tempvoice = () => card('🔊 الرومات الصوتية المؤقتة', F('toggle', 'tempVoice.enabled', 'تفعيل النظام') + F('channel', 'tempVoice.hubChannel', 'روم الإنشاء (ادخله لإنشاء روم)', { kind: 'voice' }) + F('channel', 'categories.tempVoice', 'التصنيف', { kind: 'category' })
    + F('text', 'tempVoice.nameTemplate', 'قالب الاسم', { max: 100, nullable: false, help: '{user} = اسم صاحب الروم' }) + F('num', 'tempVoice.defaultLimit', 'الحد الافتراضي للأعضاء', { min: 0, max: 99, help: '0 = بدون حد' }));

  P.moderation = async () => {
    const m = await api(`/api/guilds/${S.gid}/moderation`);
    const warns = m.warns.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>العضو</th><th>السبب</th><th>التاريخ</th><th></th></tr></thead><tbody>${m.warns.map((w) => `<tr><td>${w.id}</td><td>${who(w)}</td><td>${esc(w.reason || '—')}</td><td class="small muted ltr">${fmtDate(w.created_at)}</td><td><button class="btn btn-sm btn-danger" data-del-warn="${w.id}">حذف</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد تحذيرات 🎉</div>';
    const cases = m.cases.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>الإجراء</th><th>العضو</th><th>السبب</th><th>التاريخ</th></tr></thead><tbody>${m.cases.map((c) => `<tr><td>${c.id}</td><td><span class="badge warn">${esc(c.action)}</span></td><td>${who(c)}</td><td>${esc(c.reason || '—')}</td><td class="small muted ltr">${fmtDate(c.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد إجراءات</div>';
    return `<div class="grid g2">${card('🛡️ الفلتر التلقائي', F('toggle', 'automod.enabled', 'تفعيل الفلتر') + F('toggle', 'automod.antiSpam', 'منع السبام') + F('num', 'automod.spamMessages', 'عدد الرسائل', { min: 2, max: 30 }) + F('num', 'automod.spamSeconds', 'خلال (ثوانٍ)', { min: 1, max: 60 }) + F('num', 'automod.repeatMessages', 'تكرار نفس الرسالة', { min: 2, max: 20 }) + F('num', 'automod.repeatSeconds', 'خلال (ثوانٍ)', { min: 5, max: 600 })
        + F('toggle', 'automod.antiLinks', 'منع الروابط') + F('toggle', 'automod.resolveLinks', 'فحص الروابط المختصرة', { help: 'يتتبّع الرابط لوجهته النهائية قبل الحكم عليه' }) + F('toggle', 'automod.antiInvites', 'منع دعوات ديسكورد') + F('num', 'automod.maxMentions', 'أقصى منشن في رسالة', { min: 1, max: 50 })
        + F('num', 'automod.timeoutAfterWarns', 'تايم أوت تلقائي بعد (تحذيرات)', { min: 0, max: 20, help: '0 = معطّل' }) + F('num', 'automod.timeoutMinutes', 'مدة التايم أوت (دقائق)', { min: 1, max: 40320 }))}
      <div>${card('🚫 الكلمات والروابط', F('tags', 'automod.bannedWords', 'الكلمات الممنوعة', { max: 50, help: 'يدعم تطبيع الحروف العربية (أ/ا/إ، ة/ه…)' }) + F('tags', 'automod.allowedDomains', 'النطاقات المسموحة', { placeholder: 'youtube.com' }) + F('roles', 'automod.bypassRoles', 'رتب مستثناة من الفلتر'))}
      ${card('📢 قنوات', F('channel', 'channels.modLogs', 'سجل الرقابة') + F('channel', 'channels.reports', 'قناة البلاغات'))}</div></div>
      ${card('🎨 أسئلة Anpassen التعريفية', F('toggle', 'onboarding.enabled', 'تفعيل النظام') + F('toggle', 'onboarding.autoSync', 'مزامنة تلقائية عند تشغيل البوت', { help: 'بس في السيرفرات اللي Anpassen مفعّل فيها أصلًا؛ التفعيل من الصفر بـ /setup anpassen' }) + F('toggle', 'onboarding.country', '🌍 سؤال البلد (كل الدول العربية + القارات)') + F('toggle', 'onboarding.gender', '⚧️ سؤال الجنس (ذكر/أنثى)') + F('toggle', 'onboarding.age', '🎂 سؤال العمر (18- / 18+ / 22+…)') + F('toggle', 'onboarding.language', '🗣️ سؤال اللغة (أشهر 20 لغة)') + F('toggle', 'onboarding.required', 'الأسئلة إجبارية على العضو الجديد'))}
      ${card('✅ تحقق الأعضاء الجدد', F('toggle', 'verification.enabled', 'تفعيل التحقق') + F('channel', 'verification.channelId', 'قناة لوحة التحقق') + F('role', 'verification.roleId', 'رتبة بعد التحقق') + F('toggle', 'verification.approval', 'موافقة الإدارة قبل منح الرتبة') + F('channel', 'verification.staffChannelId', 'قناة طلبات الموافقة') + F('text', 'verification.message', 'نص لوحة التحقق', { max: 1000 }))}
      ${card('💬 الردود التلقائية والإنجازات', F('toggle', 'autoresponders.enabled', 'الردود التلقائية', { help: 'القواعد تُدار بـ /autoresponder add' }) + F('toggle', 'achievements.enabled', 'الإنجازات') + F('channel', 'achievements.announceChannelId', 'قناة إعلان الإنجازات'))}
      ${card('📨 الدعوات والإحصائيات واللاصقة', F('toggle', 'inviteTracker.enabled', 'تتبع الدعوات') + F('channel', 'inviteTracker.announceChannelId', 'قناة إعلان الدعوات') + F('toggle', 'counters.enabled', 'قنوات الإحصائيات') + F('channel', 'counters.membersChannelId', 'قناة الأعضاء', { kind: 'voice' }) + F('channel', 'counters.botsChannelId', 'قناة البوتات', { kind: 'voice' }) + F('channel', 'counters.onlineChannelId', 'قناة الأونلاين', { kind: 'voice' }) + F('toggle', 'sticky.enabled', 'الرسالة اللاصقة') + F('channel', 'sticky.channelId', 'قناة الرسالة اللاصقة') + F('text', 'sticky.text', 'نص الرسالة اللاصقة', { max: 1900 }))}
      ${card('⭐ Starboard والتفاعلات', F('toggle', 'starboard.enabled', 'Starboard') + F('channel', 'starboard.channelId', 'قناة Starboard') + F('num', 'starboard.threshold', 'عدد النجوم المطلوب', { min: 1, max: 100 }) + F('text', 'starboard.emoji', 'إيموجي النجمة', { max: 16 }) + F('toggle', 'autoReactions.enabled', 'التفاعلات التلقائية', { help: 'القواعد تُدار بـ /autoreact add' }))}
      ${card('🧱 الحماية Anti-Nuke وحارس الدخول', F('toggle', 'security.enabled', 'Anti-Nuke') + F('num', 'security.windowSeconds', 'نافذة العد (ثوانٍ)', { min: 10, max: 600 }) + F('num', 'security.banThreshold', 'عتبة البان الجماعي', { min: 1, max: 50 }) + F('num', 'security.kickThreshold', 'عتبة الطرد الجماعي', { min: 1, max: 50 }) + F('num', 'security.channelDeleteThreshold', 'عتبة حذف القنوات', { min: 1, max: 50 }) + F('num', 'security.roleDeleteThreshold', 'عتبة حذف الرولات', { min: 1, max: 50 }) + F('select', 'security.punishment', 'العقوبة', { options: [['timeout', 'تايم أوت'], ['stripRoles', 'سحب الرولات الخطيرة'], ['ban', 'بان']] }) + F('num', 'security.timeoutMinutes', 'مدة التايم أوت (دقائق)', { min: 1, max: 40320 }) + F('channel', 'security.alertChannelId', 'قناة التنبيهات') + F('roles', 'security.trustedRoles', 'رولات موثوقة (مستثناة)') + F('toggle', 'security.protectBotAdd', 'حماية إضافة بوتات') + F('toggle', 'security.protectAdminGrant', 'حماية منح Administrator') + F('toggle', 'security.protectVanity', 'حماية تغيير Vanity') + F('toggle', 'joinGuard.enabled', 'حارس الدخول') + F('num', 'joinGuard.minAccountDays', 'أقل عمر حساب (أيام)', { min: 0, max: 365 }) + F('toggle', 'joinGuard.requireAvatar', 'اشتراط صورة شخصية') + F('role', 'joinGuard.quarantineRoleId', 'رول الحجر') + F('select', 'joinGuard.action', 'إجراء حارس الدخول', { options: [['quarantine', 'حجر'], ['kick', 'طرد'], ['alert', 'تنبيه فقط']] }) + F('channel', 'joinGuard.alertChannelId', 'قناة تنبيهات الدخول'))}
      ${card('🧑‍💼 الطاقم والتقديم والحضور', F('toggle', 'staff.enabled', 'إدارة الطاقم') + F('channel', 'staff.logChannelId', 'قناة سجل الطاقم') + F('roles', 'staff.managerRoles', 'رولات المديرين') + F('toggle', 'applications.enabled', 'نماذج التقديم') + F('channel', 'applications.reviewChannelId', 'قناة مراجعة التقديمات') + F('role', 'applications.acceptRoleId', 'رول القبول') + F('num', 'applications.minScore', 'أقل درجة قبول', { min: 0, max: 100 }) + F('toggle', 'attendance.enabled', 'حضور الطاقم') + F('channel', 'attendance.logChannelId', 'قناة سجل الحضور') + F('roles', 'attendance.staffRoles', 'رولات الطاقم'))}
      ${card('📿 الأذكار وموقع السيرفر واستعادة الرولات', F('toggle', 'adhkar.enabled', 'الأذكار اليومية') + F('channel', 'adhkar.channelId', 'قناة الأذكار') + F('num', 'adhkar.hour', 'ساعة النشر', { min: 0, max: 23 }) + F('text', 'adhkar.timezone', 'المنطقة الزمنية', { max: 50 }) + F('toggle', 'guildSite.enabled', 'موقع السيرفر العام') + F('text', 'guildSite.slug', 'رابط الموقع /g/…', { max: 40 }) + F('text', 'guildSite.description', 'وصف الموقع', { max: 500 }) + F('toggle', 'roleRestore.enabled', 'استعادة الرولات عند العودة') + F('num', 'roleRestore.days', 'خلال (أيام)', { min: 1, max: 365 }) + F('toggle', 'reactionRoles.enabled', 'رولات بالتفاعل') + F('toggle', 'analytics.enabled', 'تحليلات السيرفر') + F('toggle', 'serverTemplates.enabled', 'قوالب السيرفر') + F('toggle', 'embedBuilder.enabled', 'باني الإمبد'))}
      ${card('🎙️ Voice AI', `<p class="muted">إعدادات الصوت المباشر انتقلت لصفحة مستقلة في قسم الذكاء الاصطناعي.</p><a class="btn btn-primary btn-sm" href="#/g/${S.gid}/voice">فتح Voice AI ←</a>`)}
      ${card('⚠️ آخر التحذيرات', warns)}
      <div class="grid g2">${card('📈 الأكثر تحذيراً', m.topWarned.length ? m.topWarned.map((r) => `<div class="row" style="justify-content:space-between;margin-bottom:6px">${who(r)}<span class="badge bad">${r.c}</span></div>`).join('') : '<div class="empty">—</div>')}
      ${card('🚨 بلاغات معلقة', m.reports.length ? m.reports.map((r) => `<div style="margin-bottom:8px">${who(r)}<div class="muted small">${esc(r.reason || '')} • ${fmtDate(r.created_at)}</div></div>`).join('') : '<div class="empty">لا توجد بلاغات</div>')}</div>
      ${card('📋 آخر إجراءات الرقابة', cases)}`;
  };
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del-warn]'); if (!b) return;
    if (!await confirmDlg('حذف هذا التحذير؟')) return;
    try { await api(`/api/guilds/${S.gid}/warns/${b.dataset.delWarn}`, { method: 'DELETE' }); toast('🗑️ تم حذف التحذير'); renderPage(true); } catch (err) { toast(`❌ ${err.message}`, 'bad'); }
  });

  // ---- ZMN-style module pages (Security / Recruitment / Analytics / Embeds)
  P.security = () => card('🧱 Anti-Nuke', F('toggle', 'security.enabled', 'تفعيل الحماية') + F('num', 'security.windowSeconds', 'نافذة العد (ثوانٍ)', { min: 10, max: 600 }) + F('num', 'security.banThreshold', 'عتبة البان الجماعي', { min: 1, max: 50 }) + F('num', 'security.kickThreshold', 'عتبة الطرد الجماعي', { min: 1, max: 50 }) + F('num', 'security.channelDeleteThreshold', 'عتبة حذف القنوات', { min: 1, max: 50 }) + F('num', 'security.roleDeleteThreshold', 'عتبة حذف الرولات', { min: 1, max: 50 }) + F('select', 'security.punishment', 'العقوبة', { options: [['timeout', 'تايم أوت'], ['stripRoles', 'سحب الرولات الخطيرة'], ['ban', 'بان']] }) + F('num', 'security.timeoutMinutes', 'مدة التايم أوت (دقائق)', { min: 1, max: 40320 }) + F('channel', 'security.alertChannelId', 'قناة التنبيهات') + F('roles', 'security.trustedRoles', 'رولات موثوقة (مستثناة)') + F('toggle', 'security.protectBotAdd', 'حماية إضافة بوتات خارجية') + F('toggle', 'security.protectAdminGrant', 'حماية منح Administrator') + F('toggle', 'security.protectVanity', 'حماية تغيير Vanity'))
    + card('🚪 حارس الدخول Join Guard', F('toggle', 'joinGuard.enabled', 'تفعيل حارس الدخول') + F('num', 'joinGuard.minAccountDays', 'أقل عمر حساب (أيام)', { min: 0, max: 365 }) + F('toggle', 'joinGuard.requireAvatar', 'اشتراط صورة شخصية') + F('role', 'joinGuard.quarantineRoleId', 'رول الحجر Quarantine') + F('select', 'joinGuard.action', 'الإجراء', { options: [['quarantine', 'حجر'], ['kick', 'طرد'], ['alert', 'تنبيه فقط']] }) + F('channel', 'joinGuard.alertChannelId', 'قناة التنبيهات'))
    + card('👁️ قائمة المراقبة Watchlist', '<p class="muted">تُدار بالأمر <code>/security watchlist add/remove/list</code> — أي دخول أو مغادرة لعضو مراقب يوصل تنبيه لقناة السجلات.</p>');
  P.staff = async () => {
    const d = await api(`/api/guilds/${S.gid}/staff`).catch(() => ({ attendance: [], applications: [] }));
    const apps = await api(`/api/guilds/${S.gid}/applications`).catch(() => ({ applications: [] }));
    const appRows = (apps.applications || []).length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>العضو</th><th>الحالة</th><th>الدرجة</th></tr></thead><tbody>${apps.applications.map((a) => `<tr><td>${a.id}</td><td>${who(a)}</td><td><span class="badge">${esc(a.status)}</span></td><td>${num(a.score || 0)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد تقديمات بعد — الأعضاء يقدموا بـ /apply</div>';
    return card('🧑‍💼 إدارة الطاقم Recruitment', F('toggle', 'staff.enabled', 'تفعيل إدارة الطاقم') + F('channel', 'staff.logChannelId', 'قناة سجل الطاقم') + F('roles', 'staff.managerRoles', 'رولات المديرين') + '<p class="muted small">التعيين والترقية والتحذير والإنهاء بالأمر <code>/staff</code> وكل خطوة تتسجل.</p>')
      + card('📝 نماذج التقديم Applications', F('toggle', 'applications.enabled', 'تفعيل التقديم') + F('channel', 'applications.reviewChannelId', 'قناة المراجعة') + F('role', 'applications.acceptRoleId', 'رول القبول') + F('num', 'applications.minScore', 'أقل درجة قبول', { min: 0, max: 100 }) + appRows)
      + card('🕘 حضور الطاقم Attendance', F('toggle', 'attendance.enabled', 'تفعيل الحضور') + F('channel', 'attendance.logChannelId', 'قناة سجل الحضور') + F('roles', 'attendance.staffRoles', 'رولات الطاقم') + '<p class="muted small">تسجيل الدخول والخروج بـ <code>/attendance in|out|report</code>.</p>');
  };
  P.analytics = async () => {
    const an = await api(`/api/guilds/${S.gid}/analytics`).then((r) => r.analytics).catch(() => null);
    if (!an) return card('📊 تحليلات السيرفر', '<div class="empty">لا توجد بيانات بعد</div>');
    const score = an.health?.score ?? an.score ?? 0;
    const parts = an.health?.parts || an.breakdown || {};
    return card('💜 صحة السيرفر — Server health', `<div class="row" style="justify-content:space-between"><b style="font-size:34px">${num(score)}/100</b></div><div class="bar" style="margin:10px 0"><i style="width:${Math.max(0, Math.min(100, score))}%"></i></div>` + Object.entries(parts).map(([k, v]) => `<div class="row" style="justify-content:space-between;margin-bottom:6px"><span>${esc(k)}</span><b>${num(typeof v === 'object' ? (v.score ?? v.value ?? 0) : v)}</b></div>`).join(''))
      + card('📈 نشاط آخر 7 أيام', `<div class="grid g4"><div class="card stat"><span class="v">${num(an.messages7d || 0)}</span><span class="l">رسالة</span></div><div class="card stat"><span class="v">${num(an.voiceMinutes7d || 0)}</span><span class="l">دقيقة صوت</span></div><div class="card stat"><span class="v">${num(an.active7d || 0)}</span><span class="l">عضو نشط</span></div><div class="card stat"><span class="v">${num(an.members || 0)}</span><span class="l">عضو</span></div></div>`)
      + card('⚙️ إعدادات', F('toggle', 'analytics.enabled', 'تفعيل التحليلات') + F('toggle', 'adhkar.enabled', 'الأذكار اليومية') + F('channel', 'adhkar.channelId', 'قناة الأذكار') + F('num', 'adhkar.hour', 'ساعة نشر الأذكار', { min: 0, max: 23 }) + F('text', 'adhkar.timezone', 'المنطقة الزمنية', { max: 50 }) + F('toggle', 'guildSite.enabled', 'موقع السيرفر العام') + F('text', 'guildSite.slug', 'رابط الموقع /g/…', { max: 40 }) + F('text', 'guildSite.description', 'وصف الموقع', { max: 500 }) + F('toggle', 'roleRestore.enabled', 'استعادة الرولات عند العودة') + F('num', 'roleRestore.days', 'خلال (أيام)', { min: 1, max: 365 }));
  };
  P.embeds = async () => {
    const d = await api(`/api/guilds/${S.gid}/embeds`).catch(() => ({ embeds: [] }));
    const rows = (d.embeds || []).length ? d.embeds.map((e) => `<div class="row" style="justify-content:space-between;margin-bottom:8px"><b>${esc(e.name)}</b><span class="muted small">${esc(e.data?.title || '')}</span></div>`).join('') : '<div class="empty">لا توجد إمبدات محفوظة — أنشئ واحد بـ /embed create</div>';
    return card('🎨 باني الإمبد Embed Builder', F('toggle', 'embedBuilder.enabled', 'تفعيل باني الإمبد') + rows + '<p class="muted small">الإنشاء والنشر بالأمر <code>/embed create|list</code>، والمحفوظة هنا تقدر تعيد استخدامها.</p>');
  };
  P.voice = () => `<div class="notice">🎙️ صوت مباشر بالعربية وكل اللهجات — الأمر <code>/voice-ai join</code> للإدارة، ونداء أعضاء الفريق بأسمائهم العربية من غرفة-الفريق. مفاتيح API لا تظهر هنا أبدًا.</div>` + card('🎙️ الصوت المباشر (Voice AI)', F('toggle', 'voiceAi.enabled', 'تفعيل الصوت المباشر', { help: 'الأمر /voice-ai join للإدارة فقط — البوت يدخل الروم ويتكلم عربي' }) + F('select', 'voiceAi.voice', 'الصوت (رجل / امرأة)', { help: 'أصوات Gemini مصنفة: 👨 رجل و👩 امرأة', options: [["Puck", "👨 رجل — Puck (مرح)"], ["Charon", "👨 رجل — Charon (واضح)"], ["Fenrir", "👨 رجل — Fenrir (حماسي)"], ["Orus", "👨 رجل — Orus (حازم)"], ["Enceladus", "👨 رجل — Enceladus (هادئ النفس)"], ["Iapetus", "👨 رجل — Iapetus (صافي)"], ["Umbriel", "👨 رجل — Umbriel (مسترخي)"], ["Algieba", "👨 رجل — Algieba (ناعم)"], ["Algenib", "👨 رجل — Algenib (أجش)"], ["Rasalgethi", "👨 رجل — Rasalgethi (معلوماتي)"], ["Alnilam", "👨 رجل — Alnilam (قوي)"], ["Schedar", "👨 رجل — Schedar (متزن)"], ["Achird", "👨 رجل — Achird (ودود)"], ["Zubenelgenubi", "👨 رجل — Zubenelgenubi (عفوي)"], ["Sadachbia", "👨 رجل — Sadachbia (حيوي)"], ["Sadaltager", "👨 رجل — Sadaltager (عالم)"], ["Kore", "👩 امرأة — Kore (حازمة)"], ["Aoede", "👩 امرأة — Aoede (خفيفة)"], ["Leda", "👩 امرأة — Leda (شابة)"], ["Zephyr", "👩 امرأة — Zephyr (مشرقة)"], ["Callirrhoe", "👩 امرأة — Callirrhoe (سهلة)"], ["Autonoe", "👩 امرأة — Autonoe (مشرقة)"], ["Despina", "👩 امرأة — Despina (ناعمة)"], ["Erinome", "👩 امرأة — Erinome (صافية)"], ["Laomedeia", "👩 امرأة — Laomedeia (مرحة)"], ["Achernar", "👩 امرأة — Achernar (رقيقة)"], ["Gacrux", "👩 امرأة — Gacrux (ناضجة)"], ["Pulcherrima", "👩 امرأة — Pulcherrima (واثقة)"], ["Vindemiatrix", "👩 امرأة — Vindemiatrix (لطيفة)"], ["Sulafat", "👩 امرأة — Sulafat (دافئة)"]] }) + F('select', 'voiceAi.speed', 'سرعة الكلام', { options: [['slow', '🐢 بطيئة وواضحة'], ['normal', '🚶 طبيعية'], ['fast', '⚡ سريعة وحماسية']] }) + F('select', 'voiceAi.tone', 'النبرة', { options: [['friendly', '😊 ودودة'], ['calm', '😌 هادئة'], ['energetic', '🔥 حماسية'], ['serious', '🎩 جادة'], ['funny', '😂 مرحة']] }) + F('select', 'voiceAi.language', 'لغة الكلام', { options: [['ar', 'العربية'], ['en', 'English'], ['de', 'Deutsch']] }) + F('num', 'voiceAi.sessionMinutes', 'حد الجلسة (دقائق)', { min: 1, max: 120 }) + F('num', 'voiceAi.dailyMinutes', 'الحد اليومي (دقائق، 0 = بلا حد)', { min: 0, max: 1440 }) + F('text', 'voiceAi.personality', 'الشخصية الإضافية (اختياري — برمت مصطفى مفعّل افتراضيًا)', { max: 6000 })
        + F('text', 'voiceAi.assistantName', 'اسم المساعد الصوتي', { max: 40, placeholder: 'NEXORA' })
        + F('text', 'voiceAi.greeting', 'رسالة الترحيب الصوتية عند الدخول', { max: 300, placeholder: 'أهلًا بيكم! أنا معاكم، اتكلموا عادي' })
        + F('toggle', 'voiceAi.autoLanguage', 'لغة الرد التلقائية (يرد بلغة المتكلم)')
        + F('select', 'voiceAi.style', 'أسلوب الرد', { options: [['brief', '✂️ مختصر'], ['detailed', '📖 مفصل'], ['funny', '😂 مرح'], ['formal', '🎩 رسمي']] })
        + F('select', 'voiceAi.vadSensitivity', 'حساسية سماع الكلام (VAD)', { help: 'عالية = يلتقط الكلام بسرعة، منخفضة = يتجاهل الضوضاء أكثر', options: [['low', 'منخفضة'], ['normal', 'طبيعية'], ['high', 'عالية']] })
        + F('toggle', 'voiceAi.allowInterruption', 'السماح بالمقاطعة أثناء كلامه') + F('toggle', 'voiceAi.smartInterruption', '🧠 مقاطعة ذكية (الضوضاء ما تسكّته)', { help: 'مفعّل: الكحة وأصوات الخلفية ما توقف الرد، بس الكلام الواضح المستمر يقاطع. مقفول: أي صوت يقاطع فورًا' }) + F('toggle', 'voiceAi.adminCommands', '🎙️ تنفيذ أوامر الإدارة بالصوت', { help: 'الإدارة تأمر بالكلام في الروم (تايم آوت/حظر/رتب/نقاط/قنوات…) مع تأكيد صوتي قبل الخطر. مقفول: الصوت يرد على الأسئلة بس وما ينفذ أوامر' })
        + F('toggle', 'voiceAi.teamSummon', '🎙️ نداء أعضاء الفريق للروم الصوتي', { help: 'الإدارة تنادي أي عضو باسمه العربي في غرفة-الفريق (يا برق تعال الروم عايزك في موضوع…) فييجي على طول بصوته وشخصيته: نُور، حازم، برق، سهم، بصير، بيان، ترجمان، حزّورة. أو /voice-ai summon' }) + F('channels', 'voiceAi.allowedChannels', 'الرومات الصوتية المسموحة', { kind: 'voice', help: 'فارغ = كل الرومات' })
        + F('roles', 'voiceAi.allowedRoles', 'رتب مسموحة بجانب الإدارة', { help: 'أصحاب الرتب دي يقدروا يستخدموا /voice-ai' })
        + F('num', 'voiceAi.silenceMinutes', 'إيقاف تلقائي عند الصمت (دقائق، 0 = إيقاف)', { min: 0, max: 60 })
        + F('textarea', 'voiceAi.knowledge', 'معرفة خاصة بالسيرفر', { max: 4000, rows: 4, placeholder: 'معلومات عن سيرفرك يرد بيها المساعد الصوتي…' }));

  P.tickets = async () => {
    const t = await api(`/api/guilds/${S.gid}/tickets`);
    return `<div class="grid g3"><div class="card stat"><span class="ico">🎫</span><span class="v">${num(t.stats.total)}</span><span class="l">كل التذاكر</span></div><div class="card stat"><span class="ico">🟢</span><span class="v">${num(t.stats.open)}</span><span class="l">مفتوحة</span></div><div class="card stat"><span class="ico">✅</span><span class="v">${num((t.stats.total || 0) - (t.stats.open || 0))}</span><span class="l">مغلقة</span></div></div>
      <div class="notice" style="margin-top:16px">لإرسال لوحة فتح التذاكر في قناة: <code>/setup tickets</code> — وردّ مساعد الإدارة داخل التذاكر والتصعيد يُضبط من صفحة «مساعد الإدارة» (للمالك/Administrator فقط).</div>
      ${card('⚙️ إعدادات التذاكر', F('toggle', 'tickets.enabled', 'تفعيل التذاكر') + F('channel', 'categories.tickets', 'تصنيف التذاكر', { kind: 'category' }) + F('channel', 'channels.transcripts', 'قناة نسخ المحادثات') + F('roles', 'tickets.supportRoles', 'رتب الدعم') + F('tags', 'tickets.categories', 'أقسام التذاكر', { max: 32 }) + F('num', 'tickets.maxOpen', 'أقصى تذاكر مفتوحة لكل عضو', { min: 1, max: 10 }) + F('toggle', 'tickets.notifyStaff', '🔔 إشعار الإدارة عند فتح تذكرة', { help: 'إشعار فيه نوع التذكرة والعضو والموضوع ورابطها. مع مساعد التذاكر شغال الإشعار بدون منشن، والمنشن ييجي بس عند التصعيد' }) + F('channel', 'tickets.staffChannelId', 'قناة إشعارات التذاكر للإدارة', { help: 'فارغ = قناة مساعد-الإدارة، ثم mod-logs/logs، ثم staff-chat' }))}`;
  };

  P.logs = async () => {
    const l = await api(`/api/guilds/${S.gid}/logs`);
    const ev = [['messages', '💬 الرسائل'], ['members', '👥 الأعضاء'], ['moderation', '🛡️ الرقابة'], ['voice', '🔊 الصوت'], ['roles', '🎭 الرتب'], ['channels', '# القنوات'], ['server', '🏠 السيرفر']];
    return `<div class="grid g2">${card('📜 إعدادات السجلات', F('toggle', 'logging.enabled', 'تفعيل السجلات') + F('channel', 'channels.logs', 'قناة السجلات') + F('channel', 'channels.modLogs', 'قناة سجل الرقابة'))}
      ${card('🎛️ ما الذي يُسجّل؟', ev.map(([k, n]) => F('toggle', `logging.events.${k}`, n)).join(''))}
      ${card('🛡️ قنوات إجراءات الإشراف', F('channel', 'logging.actionChannels.kick', 'قناة Kick', { help: 'فارغ = قناة اسمها kick لو موجودة، وإلا قناة سجل الرقابة' }) + F('channel', 'logging.actionChannels.ban', 'قناة Ban', { help: 'فارغ = قناة اسمها ban لو موجودة' }) + F('channel', 'logging.actionChannels.warn', 'قناة Warn', { help: 'فارغ = قناة اسمها warn لو موجودة' }) + F('channel', 'logging.actionChannels.timeout', 'قناة Time-out', { help: 'فارغ = قناة اسمها time-out لو موجودة' }))}</div>
      ${card('🕘 سجل تغييرات لوحة التحكم', l.audit.length ? `<div class="table-wrap"><table><thead><tr><th>المستخدم</th><th>الإجراء</th><th>التفاصيل</th><th>الوقت</th></tr></thead><tbody>${l.audit.map((a) => `<tr><td>${esc(a.user_name)}</td><td><span class="badge">${esc(a.action)}</span></td><td class="small muted" dir="ltr" style="text-align:right">${esc(a.detail || '')}</td><td class="small muted ltr">${fmtDate(a.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد تغييرات بعد</div>')}
      ${card('🛡️ آخر إجراءات الرقابة', l.cases.length ? `<div class="table-wrap"><table><tbody>${l.cases.map((c) => `<tr><td>#${c.id}</td><td><span class="badge warn">${esc(c.action)}</span></td><td>${who(c)}</td><td>${esc(c.reason || '—')}</td><td class="small muted ltr">${fmtDate(c.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">—</div>')}`;
  };

  P.backups = async () => {
    const b = await api(`/api/guilds/${S.gid}/backups`);
    return `<div class="notice warn">⚠️ الاستعادة تستبدل بيانات هذا السيرفر بالكامل (أو الإعدادات فقط إن اخترت ذلك). أنشئ نسخة قبلها.</div>
      ${card('💾 النسخ الاحتياطية', `<div class="row" style="margin-bottom:14px"><button class="btn btn-primary" id="bkCreate">➕ إنشاء نسخة الآن</button>
        <label class="row small"><input type="checkbox" id="bkSettingsOnly"> الإعدادات والرسائل فقط</label></div>
        ${b.backups.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>الملف</th><th>التاريخ</th><th></th></tr></thead><tbody>${b.backups.map((x) => `<tr><td>${x.id}</td><td class="small" dir="ltr">${esc(x.file)}</td><td class="small muted ltr">${fmtDate(x.created_at)}</td><td class="row"><a class="btn btn-sm" href="/api/guilds/${S.gid}/backups/${x.id}/download">⬇️ تحميل</a><button class="btn btn-sm btn-danger" data-restore="${x.id}">♻️ استعادة</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد نسخ بعد</div>'}`)}
      ${card('📤 استعادة من ملف', '<p class="muted small">ارفع ملف JSON تم تحميله سابقاً من هذه اللوحة أو من أمر /backup.</p><input type="file" id="bkFile" accept="application/json,.json"><div style="margin-top:10px"><button class="btn btn-danger" id="bkUpload">♻️ استعادة من الملف</button></div>')}`;
  };
  root.addEventListener('click', async (e) => {
    const t = e.target;
    const settingsOnly = $('#bkSettingsOnly')?.checked || false;
    try {
      if (t.id === 'bkCreate') { t.disabled = true; await api(`/api/guilds/${S.gid}/backups`, { method: 'POST', body: {}, timeout: 120_000 }); toast('✅ تم إنشاء النسخة'); renderPage(true); }
      const r = t.closest('[data-restore]');
      if (r && await confirmDlg(`استعادة النسخة #${r.dataset.restore}${settingsOnly ? ' (الإعدادات فقط)' : ''}؟ سيتم استبدال البيانات الحالية.`)) {
        const res = await api(`/api/guilds/${S.gid}/backups/restore`, { method: 'POST', body: { backupId: Number(r.dataset.restore), settingsOnly }, timeout: 120_000 });
        toast(`✅ تمت الاستعادة (${res.tables} جدول)`); await loadGuild(S.gid); renderPage(true);
      }
      if (t.id === 'bkUpload') {
        const f = $('#bkFile').files[0]; if (!f) return toast('اختر ملفاً أولاً', 'bad');
        if (f.size > 8e6) return toast('الملف كبير جداً', 'bad');
        const data = JSON.parse(await f.text());
        if (!await confirmDlg('استعادة البيانات من هذا الملف؟ سيتم استبدال البيانات الحالية.')) return;
        const res = await api(`/api/guilds/${S.gid}/backups/restore`, { method: 'POST', body: { data, settingsOnly }, timeout: 120_000 });
        toast(`✅ تمت الاستعادة (${res.tables} جدول)`); await loadGuild(S.gid); renderPage(true);
      }
    } catch (err) { toast(`❌ ${err.message}`, 'bad'); if (t.id === 'bkCreate') t.disabled = false; }
  });

  // ------------------------------------------------------------------ AI Intelligence page
  const L = (ar, en, de) => (I18N.lang === 'en' ? en : I18N.lang === 'de' ? (de || en) : ar);
  const aiHelp = (h) => (h ? `<div class="help">${esc(h)}</div>` : '');
  const aiSw = (path, on, label, help = '') => `<div class="field inline-sw"><div><div class="lbl">${esc(label)}</div>${aiHelp(help)}</div><label class="switch"><input type="checkbox" data-ai="${path}"${on ? ' checked' : ''}><span></span></label></div>`;
  const aiRow = (label, ctl, help = '') => `<div class="field"><div><div class="lbl">${esc(label)}</div>${aiHelp(help)}</div><div class="ctl">${ctl}</div></div>`;
  const aiNum = (path, v, min, max, step = 1) => `<input type="number" inputmode="decimal" data-ai="${path}" data-num="1" value="${esc(v ?? '')}" min="${min}" max="${max}" step="${step}">`;
  const aiSel = (path, v, opts, id = '') => `<select data-ai="${path}"${id ? ` id="${id}"` : ''}>${opts.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const AI_TOOL = {
    search_knowledge: ['البحث في معرفة السيرفر والبوت', 'Search server & bot knowledge', 'Server- & Bot-Wissen durchsuchen'],
    server_info: ['نظرة عامة على السيرفر', 'Server overview', 'Serverübersicht'], find_channel: ['البحث عن قناة', 'Find channel', 'Kanal finden'],
    role_info: ['معلومات رتبة', 'Role info', 'Rolleninfo'], find_command: ['البحث عن أمر', 'Find command', 'Befehl finden'], read_rules: ['قراءة القوانين', 'Read rules', 'Regeln lesen'],
    member_info: ['معلومات عضو (عامة فقط)', 'Member info (public only)', 'Mitgliederinfo (nur öffentlich)'], ticket_status: ['حالة التذاكر (العضو: تذاكره فقط)', 'Ticket status (members: own only)', 'Ticketstatus (Mitglieder: nur eigene)'],
    shop_info: ['متجر السيرفر والرصيد', 'Server shop & balance', 'Server-Shop & Guthaben'], server_stats: ['إحصائيات مسموحة', 'Allowed stats', 'Erlaubte Statistiken'],
    mod_logs: ['سجل الإشراف (للطاقم)', 'Moderation log (staff)', 'Moderationslog (Team)'], web_search: ['بحث الويب المباشر', 'Live web search', 'Live-Websuche'], fetch_url: ['قراءة صفحة ويب', 'Read a web page', 'Webseite lesen'],
    search_cosmetic: ['سكنات فورتنايت وسجل المتجر', 'Fortnite cosmetics & shop history', 'Fortnite-Cosmetics & Shop-Historie'], current_shop: ['متجر فورتنايت اليوم', "Today's Fortnite shop", 'Heutiger Fortnite-Shop'], player_stats: ['إحصائيات لاعب', 'Player stats', 'Spielerstatistiken'],
  };
  const AI_SRC = { kb: ['قاعدة المعرفة', 'Knowledge base', 'Wissensbasis'], commands: ['أوامر البوت', 'Bot commands', 'Bot-Befehle'], systems: ['أنظمة البوت', 'Bot systems', 'Bot-Systeme'], server: ['معلومات السيرفر', 'Server info', 'Serverinfo'] };
  const AI_KIND = { server: ['السيرفر', 'Server', 'Server'], bot: ['البوت', 'Bot', 'Bot'], general: ['عام', 'General', 'Allgemein'], current: ['معلومات حالية', 'Current info', 'Aktuell'], mixed: ['مختلط', 'Mixed', 'Gemischt'] };
  const Ln = (arr) => L(arr[0], arr[1], arr[2]);
  const aiWhen = (ms) => (ms ? fmtDate(ms) : '—');

  P.ai = async () => {
    const [d, kbl] = await Promise.all([api(`/api/guilds/${S.gid}/ai`), api(`/api/guilds/${S.gid}/ai/kb`)]);
    S.ai = d; const c = d.config; const u = d.usage.today || {}; const fb = d.feedback.last30 || {}; const ws = d.search || {};
    const stat = (ico, v, l) => `<div class="card stat"><span class="ico">${ico}</span><span class="v">${v}</span><span class="l">${esc(l)}</span></div>`;
    const keyBadge = d.status.keySet ? `<span class="badge ok">${esc(L('المفتاح مضبوط', 'API key set', 'API-Schlüssel gesetzt'))}</span>` : `<span class="badge bad">${esc(L('GEMINI_API_KEY غير مضبوط في الاستضافة', 'GEMINI_API_KEY missing on the host', 'GEMINI_API_KEY fehlt beim Hoster'))}</span>`;
    const textChannels = channelOptions('text', c.channelId);
    const defModel = d.status.envModel || d.status.defaultModel;
    const modelOpts = [['', L('تلقائي', 'Automatic', 'Automatisch') + ' (' + defModel + ' + ' + L('بدائل', 'fallbacks', 'Fallbacks') + ')'], ...[...new Set([c.model, ...d.status.chain].filter(Boolean))].map((m) => [m, m])];

    const head = `<div class="grid g4">
      ${stat('🤖', c.enabled && d.status.keySet ? L('يعمل', 'On', 'An') : (d.status.keySet ? L('متوقف', 'Off', 'Aus') : L('بدون مفتاح', 'No key', 'Kein Schlüssel')), L('حالة المساعد', 'Assistant status', 'Assistent-Status'))}
      ${stat(icon('message'), num(u.requests || 0), L('أسئلة اليوم', 'Questions today', 'Fragen heute'))}
      ${stat('🔎', num(ws.today || 0) + ' / ' + num(c.webSearch?.dailyCap || 0), L('عمليات بحث اليوم', 'Web searches today', 'Websuchen heute'))}
      ${stat('🧮', num((u.tokens_in || 0) + (u.tokens_out || 0)), L('توكنز اليوم', 'Tokens today', 'Tokens heute'))}</div>
      <div class="grid g4" style="margin-top:16px">
      ${stat('👍', num(fb.up || 0), L('تقييم إيجابي (30 يوم)', 'Thumbs up (30 days)', 'Daumen hoch (30 Tage)'))}
      ${stat('👎', num(fb.down || 0), L('تقييم سلبي (30 يوم)', 'Thumbs down (30 days)', 'Daumen runter (30 Tage)'))}
      ${stat('🚩', num(fb.reports || 0), L('بلاغات إجابة خاطئة', 'Wrong-answer reports', 'Meldungen falscher Antworten'))}
      ${stat('📚', num(d.index.kbEntries), L('مدخلات قاعدة المعرفة', 'Knowledge entries', 'Wissenseinträge'))}</div>`;

    // ---- AI providers control panel: Gemini (main) / Gemini 2 (admin) / Groq (insults)
    const provInfo = {
      gemini: { icon: '🧠', name: 'Gemini', task: L('المساعد الرئيسي: الردود والمعرفة والوسائط', 'Main assistant: answers, knowledge, media', 'Hauptassistent: Antworten, Wissen, Medien'), models: d.status.chain || [] },
      gemini2: { icon: '🤖', name: L('Gemini الثاني', 'Gemini 2', 'Gemini 2'), task: L('مساعد الإدارة + تأكيد حالات الرقابة الحدّية', 'Admin assistant + borderline moderation confirmation', 'Admin-Assistent + Grenzfall-Bestätigung'), models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.6-flash'] },
      groq: { icon: '⚡', name: 'Groq', task: L('مراقبة الشتائم بكل اللغات: تصنيف سريع وتحذير فوري', 'Insult moderation in every language: fast classification + instant warning', 'Beleidigungs-Moderation in allen Sprachen'), models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'] },
      ovhcloud: { icon: '🚀', name: 'OVHcloud', task: L('الملخّص الخاطف: تلخيص القنوات فورًا + تصنيف احتياطي', 'Lightning summarizer: instant channel summaries + backup classification', 'Blitz-Zusammenfasser + Backup-Klassifizierung'), models: ['Olala-v1.0-summarise', 'gpt-oss-20b', 'Qwen3.5-9B', 'DeepSeek-V4.1-Flash-1017'] },
      sambanova: { icon: '🐆', name: 'SambaNova', task: L('المحلّل: تحليل السيرفر والتقارير والاقتراحات', 'Analyst: server analysis, reports, suggestions', 'Analyst: Serveranalyse, Berichte, Vorschläge'), models: ['gpt-oss-120b', 'gemma-4-31B-it'] },
      openrouter: { icon: '🧭', name: 'OpenRouter', task: L('كاتب الإعلانات والمعرفة العامة بنماذج مجانية', 'Announcements writer + general knowledge, free models', 'Ankündigungen + Allgemeinwissen, Free Models'), models: ['z-ai/glm-5.3:free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-lightning:free', 'recursive/flint-v1.1:free', 'openrouter/free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'liquid/lfm-3-1.7b:free'] },
      mistral: { icon: '🌬️', name: 'Mistral', task: L('المترجم الأساسي بلغات كثيرة', 'Primary translator, many languages', 'Hauptübersetzer, viele Sprachen'), models: ['Mistral-Small-3.2-24B-Instruct-2506', 'Meta-Llama-3_3-70B-Instruct', 'gemma-4-26b-a4b', 'Qwen3.6-27B'] },
      kilo: { icon: '🤗', name: 'Kilo', task: L('صانع أسئلة المسابقات والمعرفة العامة بنماذج مجانية بدون مفتاح', 'Quiz maker + general knowledge, free models, no key', 'Quiz-Macher + Allgemeinwissen, Free Models, kein Schlüssel'), models: ['upstage/solar-mini-4-5-free', 'kilo-auto/free', 'nvidia/nemotron-3.5-super-vl:free', 'recursive/flint-v1.1:free', 'liquid/lfm-3-1.7b:free', 'reflection/beam-contributor'] },
    };
    const provData = (d.providers && d.providers.providers) || [];
    const provOrder = (d.providers && d.providers.fallbackOrder) || ['groq', 'gemini2', 'gemini'];
    const provCard = (x) => {
      const info = provInfo[x.id] || { icon: '🤖', name: x.id, task: '', models: [] };
      const state = !x.keySet ? '<span class="badge bad">' + esc(L('المفتاح غير مضبوط في الاستضافة', 'Key missing on the host', 'Schlüssel fehlt beim Hoster')) + '</span>'
        : x.blocked === 'disabled' ? '<span class="badge warn">' + esc(L('موقوف من اللوحة', 'Disabled in dashboard', 'Im Dashboard deaktiviert')) + '</span>'
        : x.blocked === 'cap' ? '<span class="badge warn">' + esc(L('وصل حده اليومي', 'Daily cap reached', 'Tageslimit erreicht')) + '</span>'
        : '<span class="badge ok">' + esc(L('مفعّل', 'Active', 'Aktiv')) + '</span>';
      const modelOpts = [['', L('تلقائي (سلسلة النماذج)', 'Automatic (model chain)', 'Automatisch (Modellkette)')], ...[...new Set([x.model, ...info.models].filter(Boolean))].map((m) => [m, m])];
      return card(info.icon + ' ' + info.name, `
        <div class="row" style="margin-bottom:8px">${state} <span class="badge" dir="ltr">${esc(x.keyEnv)}</span> <span class="small muted">${esc(L('استخدام اليوم', 'Used today', 'Heute genutzt'))}: <b>${num(x.usedToday || 0)}</b>${x.dailyCap ? ' / ' + num(x.dailyCap) : ''}</span></div>
        <p class="small muted" style="margin:0 0 8px">${esc(info.task)}</p>
        <div class="small" style="margin:0 0 8px">🛠️ ${esc(L('شغله اليوم', 'Work today', 'Arbeit heute'))}: <b>${num(x.work?.total || 0)}</b> ${esc(L('مهمة', 'tasks', 'Aufgaben'))} · ✅ ${num(x.work?.ok || 0)} · ❌ ${num(x.work?.fail || 0)} · 🔁 ${num(x.work?.handoffs || 0)} ${esc(L('استلمها من زميل', 'took over from a teammate', 'von Teammitglied übernommen'))}${x.work?.byTask && Object.keys(x.work.byTask).length ? '<br><span class="muted">' + esc(Object.entries(x.work.byTask).map(([k, v]) => k + ' ×' + v).join(' · ')) + '</span>' : ''}</div>
        ${aiSw('providers.' + x.id + '.enabled', x.enabled, L('تشغيل هذا المزود', 'Enable this provider', 'Diesen Anbieter aktivieren'))}
        ${aiRow(L('النموذج', 'Model', 'Modell'), aiSel('providers.' + x.id + '.model', x.model || '', modelOpts))}
        ${aiRow(L('الحد اليومي المحلي (0 = بدون حد)', 'Local daily cap (0 = none)', 'Lokales Tageslimit (0 = keins)'), aiNum('providers.' + x.id + '.dailyCap', x.dailyCap, 0, 100000), L('عند بلوغه ينتقل البوت للمزود التالي في ترتيب الاحتياطي', 'When reached, the bot moves to the next provider in the fallback order', 'Bei Erreichen wechselt der Bot zum nächsten Anbieter'))}`);
    };
    const orderOpts = provData.map((x) => [x.id, (provInfo[x.id]?.icon || '🤖') + ' ' + (provInfo[x.id]?.name || x.id)]);
    const providersCard = card('🎛️ ' + L('التحكم بأنواع الذكاء الاصطناعي', 'AI providers control', 'KI-Anbieter steuern'), `
      <p class="small muted" style="margin:0 0 10px">${esc(L('فريق ذكاء اصطناعي واحد: كل مزود بمفتاح منفصل في الاستضافة (لا تظهر قيم المفاتيح هنا أبداً)، ويعرفوا وظائف بعض ويسلّموا المهمة لبعض عند الفشل أو حد الحصة. المزود الإضافي يشتغل فقط عند وجود مفتاحه. أوقف أي مزود أو غيّر نموذجه أو حده اليومي، ورتّب من يُجرَّب أولاً.', 'One AI team: separate host keys per provider (values are never shown here); they know each other\'s jobs and hand tasks over on failure or quota. Extra providers run only when their key is set. Disable any provider, change its model or daily cap, and order who is tried first.', 'Ein KI-Team: getrennte Schlüssel (Werte nie gezeigt); sie kennen ihre Aufgaben und übergeben bei Fehler/Limit. Extra-Anbieter nur mit Schlüssel.'))}</p>
      <div class="grid g3" style="align-items:start">${provData.map(provCard).join('')}</div>
      <h4 style="margin:14px 0 8px">${esc(L('ترتيب الاحتياطي عند حد الحصة', 'Fallback order on quota limit', 'Fallback-Reihenfolge bei Limit'))}</h4>
      ${provOrder.map((id, i) => aiRow(L('الترتيب', 'Position', 'Position') + ' ' + (i + 1), aiSel('providers.fallbackOrder.' + i, id, orderOpts))).join('')}`);

    const general = card('🧠 ' + L('Gemini والإعدادات العامة', 'Gemini & general settings', 'Gemini & allgemeine Einstellungen'), `
      <div class="row" style="margin-bottom:10px">${keyBadge} <button class="btn btn-sm" type="button" id="aiTest">🔌 ${esc(L('اختبار الاتصال', 'Test connection', 'Verbindung testen'))}</button> <span id="aiTestOut" class="small muted"></span></div>
      ${aiSw('enabled', c.enabled, L('تفعيل المساعد الذكي', 'Enable the AI assistant', 'KI-Assistent aktivieren'))}
      ${aiRow(L('قناة المساعد', 'Assistant channel', 'Assistent-Kanal'), `<select data-ai="channelId"><option value="">— ${esc(L('بدون', 'none', 'keiner'))} —</option>${textChannels}</select>`, L('يرد على كل رسالة في هذي القناة بدون منشن', 'Answers every message in this channel, no mention needed', 'Antwortet auf jede Nachricht in diesem Kanal'))}
      ${aiSw('generalKnowledge', c.generalKnowledge !== false, L('أسئلة المعرفة العامة', 'General-knowledge questions', 'Allgemeinwissen-Fragen'), L('علوم، تاريخ، برمجة، كورة، أنمي، ترجمة... وليس فقط السيرفر', 'Science, history, coding, football, anime, translation… not only the server', 'Wissenschaft, Geschichte, Coding, Fußball, Anime, Übersetzung …'))}
      ${aiRow(L('النموذج', 'Model', 'Modell'), aiSel('model', c.model || '', modelOpts, 'aiModel'), L('عند الضغط على الحد أو التعطل ينتقل تلقائياً للنموذج التالي', 'On quota/overload it falls back to the next model automatically', 'Bei Limit/Überlast automatisch zum nächsten Modell'))}
      ${aiRow(L('لغة الرد', 'Answer language', 'Antwortsprache'), aiSel('language', c.language, [['auto', L('تلقائي (لغة العضو)', 'Automatic (member language)', 'Automatisch (Sprache des Mitglieds)')], ['ar', 'العربية'], ['en', 'English'], ['de', 'Deutsch']]))}
      ${aiRow(L('طول الإجابة', 'Answer length', 'Antwortlänge'), aiSel('answerLength', c.answerLength, [['short', L('قصيرة', 'Short', 'Kurz')], ['normal', L('متوسطة', 'Normal', 'Normal')], ['long', L('مفصّلة', 'Detailed', 'Ausführlich')]]))}
      ${aiRow(L('الإبداع (Temperature)', 'Creativity (temperature)', 'Kreativität (Temperatur)'), aiNum('temperature', c.temperature, 0, 1.5, 0.1), L('0 = دقيق وثابت، 1 = أكثر إبداعاً', '0 = precise, 1 = more creative', '0 = präzise, 1 = kreativer'))}
      ${aiRow(L('مهلة بين الأسئلة (ثانية)', 'Cooldown between questions (s)', 'Abklingzeit (s)'), aiNum('cooldownSeconds', c.cooldownSeconds, 0, 600))}
      ${aiRow(L('حد العضو اليومي', 'Daily limit per member', 'Tageslimit pro Mitglied'), aiNum('userDaily', c.userDaily, 1, 500))}
      ${aiRow(L('حد السيرفر اليومي', 'Daily limit per server', 'Tageslimit pro Server'), aiNum('guildDaily', c.guildDaily, 1, 5000))}
      ${aiSw('feedbackButtons', c.feedbackButtons !== false, L('أزرار التقييم 👍 👎 🚩 تحت الإجابات', 'Feedback buttons 👍 👎 🚩 under answers', 'Feedback-Buttons 👍 👎 🚩'))}`);

    const prov = Object.entries(ws.providers || {});
    const search = card('🌐 ' + L('بحث الويب المباشر', 'Live web search', 'Live-Websuche'), `
      ${aiSw('webSearch.enabled', c.webSearch?.enabled !== false, L('تفعيل بحث الويب', 'Enable web search', 'Websuche aktivieren'), L('للأخبار والإصدارات الجديدة والأسعار والنتائج، مع روابط المصادر', 'For news, new releases, prices and scores, with source links', 'Für News, Neuerscheinungen, Preise, Ergebnisse – mit Quellen'))}
      ${aiRow(L('أقصى عمليات بحث لكل سؤال', 'Max searches per question', 'Max. Suchen pro Frage'), aiNum('webSearch.perQuestion', c.webSearch?.perQuestion, 1, 5))}
      ${aiRow(L('الحد اليومي للسيرفر', 'Daily server cap', 'Tageslimit des Servers'), aiNum('webSearch.dailyCap', c.webSearch?.dailyCap, 0, 2000))}
      ${aiRow(L('مدة الكاش (دقيقة)', 'Cache (minutes)', 'Cache (Minuten)'), aiNum('webSearch.cacheMinutes', c.webSearch?.cacheMinutes, 5, 180))}
      <div class="small muted" style="margin:10px 0">${esc(L('آخر مزوّد نجح', 'Last provider that worked', 'Zuletzt erfolgreicher Anbieter'))}: <b dir="ltr">${esc(ws.lastProvider || '—')}</b> · Google grounding: ${ws.groundingAvailable ? '<span class="badge ok">OK</span>' : `<span class="badge warn">${esc(L('موقوف مؤقتاً (حد الخطة المجانية)', 'paused (free-tier quota)', 'pausiert (Free-Tier-Limit)'))}</span>`} · ${esc(L('عناصر الكاش', 'Cache entries', 'Cache-Einträge'))}: ${num(ws.dbCache || 0)}</div>
      ${prov.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(L('المزوّد', 'Provider', 'Anbieter'))}</th><th>✅</th><th>❌</th><th>${esc(L('آخر خطأ', 'Last error', 'Letzter Fehler'))}</th></tr></thead><tbody>${prov.map(([n, s]) => `<tr><td dir="ltr">${esc(n)}</td><td>${s.ok}</td><td>${s.fail}</td><td class="small muted" dir="ltr">${esc(s.lastError || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="row" style="margin-top:12px"><input type="text" id="aiSearchQ" maxlength="200" placeholder="${esc(L('جرّب بحثاً، مثال: آخر أخبار فورتنايت', 'Try a search, e.g. latest Fortnite news', 'Teste eine Suche, z. B. Fortnite News'))}" style="flex:1;min-width:200px"><button class="btn btn-sm" type="button" id="aiSearchTest">🔎 ${esc(L('بحث', 'Search', 'Suchen'))}</button><button class="btn btn-sm btn-ghost" type="button" id="aiSearchClear">🧹 ${esc(L('مسح الكاش', 'Clear cache', 'Cache leeren'))}</button></div>
      <div id="aiSearchOut" class="small" style="margin-top:10px"></div>`);

    const srcRows = (d.index.sources || []).map((s) => `<tr><td>${esc(Ln(AI_SRC[s.source] || [s.source, s.source]))}</td><td>${num(s.n)}</td><td>${num(s.embedded || 0)}</td><td class="small muted">${aiWhen(s.updated_at)}</td></tr>`).join('');
    const kbRows = kbl.entries.map((e) => `<tr><td><b>${esc(e.title)}</b><div class="small muted">${esc(e.content.slice(0, 120))}${e.content.length > 120 ? '…' : ''}</div></td><td class="small">${esc(e.source)}${e.tags ? ` · ${esc(e.tags)}` : ''}</td><td class="small muted">${aiWhen(e.updated_at)}</td><td class="row"><button class="btn btn-sm" type="button" data-kb-edit="${e.id}">✏️</button><button class="btn btn-sm btn-danger" type="button" data-kb-del="${e.id}">🗑️</button></td></tr>`).join('');
    const kb = card('📚 ' + L('قاعدة المعرفة (RAG)', 'Knowledge base (RAG)', 'Wissensbasis (RAG)'), `
      <p class="small muted">${esc(L('المساعد يبحث هنا قبل ما يجاوب: وثائق أوامر البوت (من الكود)، إعدادات الأنظمة، معلومات السيرفر، وأي مدخلات تضيفها أنت (أسئلة شائعة، شروحات، قوانين).', 'The assistant searches here before answering: bot command docs (from the code), systems config, server info and your own entries (FAQ, guides, rules).', 'Der Assistent sucht hier vor jeder Antwort: Befehlsdoku (aus dem Code), Systemkonfiguration, Serverinfos und eigene Einträge.'))}</p>
      ${aiSw('rag.enabled', c.rag?.enabled !== false, L('تفعيل الاسترجاع من قاعدة المعرفة', 'Enable knowledge retrieval', 'Wissensabruf aktivieren'))}
      ${aiSw('rag.embeddings', c.rag?.embeddings !== false, L('بحث دلالي (Gemini embeddings)', 'Semantic search (Gemini embeddings)', 'Semantische Suche (Gemini Embeddings)'), L('بدونه يستخدم البحث بالكلمات فقط', 'Without it, keyword search only', 'Ohne: nur Stichwortsuche'))}
      ${aiRow(L('عدد المقاطع المسترجعة', 'Retrieved chunks', 'Abgerufene Abschnitte'), aiNum('rag.topK', c.rag?.topK, 2, 12))}
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>${esc(L('المصدر', 'Source', 'Quelle'))}</th><th>${esc(L('مقاطع', 'Chunks', 'Abschnitte'))}</th><th>Embeddings</th><th>${esc(L('آخر تحديث', 'Updated', 'Aktualisiert'))}</th></tr></thead><tbody>${srcRows || `<tr><td colspan="4" class="muted">${esc(L('لم تتم الفهرسة بعد', 'Not indexed yet', 'Noch nicht indexiert'))}</td></tr>`}</tbody></table></div>
      <div class="row" style="margin:12px 0"><button class="btn btn-sm" type="button" id="aiReindex">♻️ ${esc(L('إعادة الفهرسة الآن', 'Re-index now', 'Jetzt neu indexieren'))}</button><input type="text" id="aiRagQ" maxlength="300" placeholder="${esc(L('اختبر الاسترجاع: اكتب سؤالاً', 'Test retrieval: type a question', 'Abruf testen: Frage eingeben'))}" style="flex:1;min-width:200px"><button class="btn btn-sm" type="button" id="aiRagTest">🧪 ${esc(L('اختبار', 'Test', 'Testen'))}</button></div>
      <div id="aiRagOut" class="small"></div>
      <h4 style="margin:16px 0 8px">${esc(L('مدخلاتك', 'Your entries', 'Deine Einträge'))} (${kbl.entries.length})</h4>
      <div class="field stack"><div class="ctl"><input type="hidden" id="aiKbId"><input type="text" id="aiKbTitle" maxlength="120" placeholder="${esc(L('العنوان، مثال: كيف أحصل على رتبة VIP؟', 'Title, e.g. How do I get the VIP role?', 'Titel, z. B. Wie bekomme ich VIP?'))}"><input type="text" id="aiKbTags" maxlength="200" placeholder="${esc(L('وسوم (اختياري)', 'Tags (optional)', 'Tags (optional)'))}" style="margin-top:8px"><textarea id="aiKbContent" rows="5" maxlength="20000" placeholder="${esc(L('المحتوى / الإجابة الصحيحة', 'Content / the correct answer', 'Inhalt / richtige Antwort'))}" style="margin-top:8px;width:100%"></textarea>
      <div class="row" style="margin-top:8px"><button class="btn btn-primary btn-sm" type="button" id="aiKbSave">💾 ${esc(L('حفظ المدخلة', 'Save entry', 'Eintrag speichern'))}</button><button class="btn btn-sm btn-ghost" type="button" id="aiKbCancel">${esc(L('إلغاء', 'Cancel', 'Abbrechen'))}</button><label class="btn btn-sm">📤 ${esc(L('رفع ملف .md / .txt', 'Upload .md / .txt', '.md / .txt hochladen'))}<input type="file" id="aiKbFile" accept=".md,.markdown,.txt,text/plain,text/markdown" hidden></label></div></div></div>
      ${kbRows ? `<div class="table-wrap"><table><thead><tr><th>${esc(L('المدخلة', 'Entry', 'Eintrag'))}</th><th>${esc(L('المصدر', 'Source', 'Quelle'))}</th><th>${esc(L('التاريخ', 'Date', 'Datum'))}</th><th></th></tr></thead><tbody>${kbRows}</tbody></table></div>` : `<div class="empty">${esc(L('لا توجد مدخلات بعد', 'No entries yet', 'Noch keine Einträge'))}</div>`}`);

    const toolRows = d.tools.map((x) => `<tr><td><b>${esc(Ln(AI_TOOL[x.name] || [x.name, x.name]))}</b><div class="small muted" dir="ltr">${esc(x.name)}</div></td><td>${aiSel('tools.' + x.name, x.level, [['everyone', L('الكل', 'Everyone', 'Alle')], ['staff', L('الطاقم فقط', 'Staff only', 'Nur Team')], ['off', L('مغلقة', 'Off', 'Aus')]])}</td></tr>`).join('');
    const toolsCard = card('🛠️ ' + L('صلاحيات أدوات المساعد', 'Assistant tool permissions', 'Werkzeug-Berechtigungen'), `<p class="small muted">${esc(L('كل الأدوات للقراءة فقط. المساعد لا يقدر يبند أو يطرد أو يحذف أو يعدّل أي شي؛ يشرح للطاقم الأمر المطلوب فقط. الصلاحية تُفحص لكل عضو في كل استدعاء وتُسجَّل.', 'All tools are read-only. The assistant cannot ban, kick, delete or change anything; it only tells staff which command to run. Access is checked per member on every call and audited.', 'Alle Werkzeuge sind schreibgeschützt. Der Assistent kann nichts bannen, kicken, löschen oder ändern. Zugriff wird pro Mitglied geprüft und protokolliert.'))}</p><div class="table-wrap"><table><tbody>${toolRows}</tbody></table></div>`);

    const scopes = await api(`/api/guilds/${S.gid}/ai/memory`).catch(() => ({ scopes: [], rows: 0 }));
    const memRows = scopes.scopes.slice(0, 20).map((s) => `<tr><td dir="ltr" class="small">${esc(mask(s.user_id))}${s.scope.startsWith('th:') ? ' 🧵' : ''}</td><td>${num(s.n)}</td><td class="small muted">${aiWhen(s.last_at)}</td><td><button class="btn btn-sm btn-danger" type="button" data-mem-scope="${esc(s.scope)}">🗑️</button></td></tr>`).join('');
    const logRows = (d.log || []).map((l) => `<tr><td class="small">${esc(l.question)}</td><td class="small muted">${esc((l.answer || '').slice(0, 160))}</td><td class="small">${esc(Ln(AI_KIND[l.kind] || [l.kind || '', l.kind || '']))}</td><td class="small muted">${aiWhen(l.at)}</td></tr>`).join('');
    const memory = card('🧩 ' + L('الذاكرة والخصوصية', 'Memory & privacy', 'Gedächtnis & Datenschutz'), `
      ${aiSw('memory.enabled', c.memory?.enabled !== false, L('ذاكرة المحادثة', 'Conversation memory', 'Gesprächsgedächtnis'), L('يتذكر آخر الأسئلة لكل عضو لمتابعة الأسئلة', 'Remembers recent exchanges per member for follow-ups', 'Merkt sich letzte Fragen pro Mitglied'))}
      ${aiRow(L('عدد التبادلات المحفوظة', 'Exchanges kept', 'Gespeicherte Wechsel'), aiNum('memory.exchanges', c.memory?.exchanges, 1, 10))}
      ${aiRow(L('مدة السياق (دقيقة)', 'Context window (minutes)', 'Kontextfenster (Minuten)'), aiNum('memory.ttlMinutes', c.memory?.ttlMinutes, 5, 240))}
      ${aiRow(L('مدة الاحتفاظ (يوم، حد أقصى 7)', 'Retention (days, max 7)', 'Aufbewahrung (Tage, max. 7)'), aiNum('memory.retentionDays', c.memory?.retentionDays, 1, 7))}
      ${aiSw('memory.perChannelThreads', c.memory?.perChannelThreads !== false, L('ذاكرة منفصلة لكل ثريد', 'Separate memory per thread', 'Eigenes Gedächtnis pro Thread'))}
      <div class="small muted" style="margin:8px 0">${esc(L('سجلات الذاكرة', 'Memory rows', 'Gedächtniszeilen'))}: <b>${num(scopes.rows)}</b></div>
      ${memRows ? `<div class="table-wrap"><table><thead><tr><th>${esc(L('العضو', 'Member', 'Mitglied'))}</th><th>#</th><th>${esc(L('آخر نشاط', 'Last activity', 'Zuletzt'))}</th><th></th></tr></thead><tbody>${memRows}</tbody></table></div>` : ''}
      <div class="row" style="margin:10px 0"><input type="text" id="aiMemUser" maxlength="20" inputmode="numeric" placeholder="${esc(L('ID العضو لحذف ذاكرته', 'Member ID to clear', 'Mitglieds-ID zum Löschen'))}" dir="ltr"><button class="btn btn-sm" type="button" id="aiMemClearUser">🧹 ${esc(L('حذف ذاكرة العضو', 'Clear member memory', 'Gedächtnis löschen'))}</button><button class="btn btn-sm btn-danger" type="button" id="aiMemClearAll">🗑️ ${esc(L('حذف كل الذاكرة', 'Clear all memory', 'Alles löschen'))}</button></div>
      ${aiSw('logConversations', Boolean(c.logConversations), L('سجل المحادثات (اختياري)', 'Conversation log (opt-in)', 'Gesprächsprotokoll (opt-in)'), L('معطّل افتراضياً لحماية خصوصية الأعضاء', 'Off by default to protect member privacy', 'Standardmäßig aus (Datenschutz)'))}
      ${aiRow(L('مدة حفظ السجل (يوم)', 'Log retention (days)', 'Protokoll-Aufbewahrung (Tage)'), aiNum('logRetentionDays', c.logRetentionDays, 1, 90))}
      ${c.logConversations ? (logRows ? `<div class="table-wrap"><table><thead><tr><th>${esc(L('السؤال', 'Question', 'Frage'))}</th><th>${esc(L('الإجابة', 'Answer', 'Antwort'))}</th><th>${esc(L('النوع', 'Type', 'Typ'))}</th><th></th></tr></thead><tbody>${logRows}</tbody></table></div>` : '') + `<button class="btn btn-sm btn-danger" type="button" id="aiLogClear" style="margin-top:8px">🗑️ ${esc(L('مسح السجل', 'Clear log', 'Protokoll leeren'))}</button>` : ''}`);

    const gapRows = d.gaps.map((g) => `<div class="card" style="padding:12px;margin-top:10px" data-gap="${g.id}"><div class="row" style="justify-content:space-between"><b>${esc(g.question)}</b><span class="badge">×${g.hits} · ${esc(Ln(AI_KIND[g.kind] || [g.kind || '', g.kind || '']))}</span></div>
      <input type="text" class="gap-title" maxlength="120" placeholder="${esc(L('عنوان المدخلة', 'Entry title', 'Titel'))}" value="${esc(g.question.slice(0, 120))}" style="margin-top:8px;width:100%"><textarea class="gap-content" rows="3" placeholder="${esc(L('الإجابة الصحيحة (اكتبها أو اطلب اقتراحاً)', 'Correct answer (write it or ask for a draft)', 'Richtige Antwort'))}" style="margin-top:6px;width:100%">${esc(g.suggestion || '')}</textarea>
      <div class="row" style="margin-top:6px"><button class="btn btn-sm" type="button" data-gap-suggest="${g.id}">✨ ${esc(L('اقتراح بالذكاء', 'AI draft', 'KI-Entwurf'))}</button><button class="btn btn-sm btn-primary" type="button" data-gap-approve="${g.id}">✅ ${esc(L('اعتماد كمدخلة', 'Approve as entry', 'Als Eintrag übernehmen'))}</button><button class="btn btn-sm btn-ghost" type="button" data-gap-dismiss="${g.id}">${esc(L('تجاهل', 'Dismiss', 'Verwerfen'))}</button></div></div>`).join('');
    const fbRows = d.feedback.recent.map((f) => `<tr><td>${f.rating > 0 ? '👍' : f.note ? '🚩' : '👎'}</td><td class="small">${esc((f.question || '—').slice(0, 120))}</td><td class="small muted">${esc(f.note || '')}</td><td class="small muted">${aiWhen(f.at)}</td></tr>`).join('');
    const gaps = card('🕳️ ' + L('فجوات المعرفة والتقييمات', 'Knowledge gaps & feedback', 'Wissenslücken & Feedback'), `<p class="small muted">${esc(L('أسئلة ما قدر المساعد يجاوبها أو قيّمها الأعضاء سلباً. اعتمد إجابة صحيحة لتنضاف لقاعدة المعرفة (بموافقتك فقط).', 'Questions the assistant could not answer or members rated down. Approve a correct answer to add it to the knowledge base (only with your approval).', 'Unbeantwortete oder negativ bewertete Fragen. Bestätige eine Antwort, um sie zur Wissensbasis hinzuzufügen.'))}</p>
      ${gapRows || `<div class="empty">${esc(L('لا توجد فجوات مفتوحة 🎉', 'No open gaps 🎉', 'Keine offenen Lücken 🎉'))}</div>`}
      ${fbRows ? `<h4 style="margin:16px 0 8px">${esc(L('آخر التقييمات', 'Recent feedback', 'Letztes Feedback'))}</h4><div class="table-wrap"><table><tbody>${fbRows}</tbody></table></div>` : ''}`);

    const days = d.usage.days || []; const maxR = Math.max(1, ...days.map((x) => x.requests));
    const kinds = {}; const provs = {}; days.forEach((x) => { Object.entries(x.kinds || {}).forEach(([k, v]) => { kinds[k] = (kinds[k] || 0) + v; }); Object.entries(x.providers || {}).forEach(([k, v]) => { provs[k] = (provs[k] || 0) + v; }); });
    const usage = card('📈 ' + L('الاستخدام (14 يوم)', 'Usage (14 days)', 'Nutzung (14 Tage)'), `
      ${days.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(L('اليوم', 'Day', 'Tag'))}</th><th>${esc(L('أسئلة', 'Questions', 'Fragen'))}</th><th></th><th>${esc(L('أخطاء', 'Errors', 'Fehler'))}</th><th>${esc(L('بحث', 'Searches', 'Suchen'))}</th><th>${esc(L('توكنز (دخل/خرج)', 'Tokens (in/out)', 'Tokens (ein/aus)'))}</th></tr></thead><tbody>${days.slice().reverse().map((x) => `<tr><td class="small" dir="ltr">${esc(x.day)}</td><td>${num(x.requests)}</td><td style="min-width:90px"><div style="height:8px;border-radius:6px;background:var(--a1);opacity:.8;width:${Math.round((x.requests / maxR) * 100)}%"></div></td><td>${num(x.errors)}</td><td>${num(x.searches)}</td><td class="small" dir="ltr">${num(x.tokens_in)} / ${num(x.tokens_out)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${esc(L('لا يوجد استخدام بعد', 'No usage yet', 'Noch keine Nutzung'))}</div>`}
      <div class="small muted" style="margin-top:10px">${esc(L('أنواع الأسئلة', 'Question types', 'Fragetypen'))}: ${Object.entries(kinds).map(([k, v]) => esc(Ln(AI_KIND[k] || [k, k])) + ' ' + num(v)).join(' · ') || '—'}<br>${esc(L('مزوّدو البحث', 'Search providers', 'Suchanbieter'))}: <span dir="ltr">${Object.entries(provs).map(([k, v]) => esc(k) + ' ' + num(v)).join(' · ') || '—'}</span></div>`);

    const errRows = d.errors.map((e) => `<tr><td class="small" dir="ltr">${esc(e.source)}</td><td class="small muted" dir="ltr">${esc(e.message)}</td><td class="small muted">${aiWhen(e.at)}</td></tr>`).join('');
    const audRows = d.audit.recent.map((a) => `<tr><td class="small" dir="ltr">${esc(a.tool)}</td><td>${a.allowed ? '<span class="badge ok">OK</span>' : '<span class="badge bad">✕</span>'}</td><td class="small" dir="ltr">${esc(mask(a.user_id || ''))}</td><td class="small muted">${esc(a.note || '')}</td><td class="small muted">${aiWhen(a.at)}</td></tr>`).join('');
    const monitor = card('🩺 ' + L('الأخطاء وسجل الأدوات', 'Errors & tool audit log', 'Fehler & Werkzeug-Audit'), `
      <h4 style="margin:0 0 8px">${esc(L('آخر الأخطاء', 'Recent errors', 'Letzte Fehler'))}</h4>${errRows ? `<div class="table-wrap"><table><tbody>${errRows}</tbody></table></div>` : `<div class="empty">${esc(L('لا توجد أخطاء 🎉', 'No errors 🎉', 'Keine Fehler 🎉'))}</div>`}
      <h4 style="margin:16px 0 8px">${esc(L('استدعاءات الأدوات', 'Tool calls', 'Werkzeugaufrufe'))}</h4>${audRows ? `<div class="table-wrap"><table><tbody>${audRows}</tbody></table></div>` : `<div class="empty">—</div>`}`);

    const save = `<div class="row" style="position:sticky;bottom:12px;z-index:5;justify-content:flex-end;margin-top:18px"><button class="btn btn-primary" type="button" id="aiSave">💾 ${esc(L('حفظ إعدادات المساعد', 'Save assistant settings', 'Einstellungen speichern'))}</button></div>`;
    return `<div data-no-tr>${head}<div style="margin-top:18px">${providersCard}</div><div class="grid g2" style="margin-top:18px;align-items:start"><div>${general}${search}${toolsCard}</div><div>${kb}${memory}</div></div>${gaps}<div class="grid g2" style="margin-top:18px;align-items:start"><div>${usage}</div><div>${monitor}</div></div>${save}</div>`;
  };

  async function aiAfter() { // fill the model list (models available to the key)
    const sel = $('#aiModel'); if (!sel || !S.ai?.status?.keySet) return;
    try {
      const r = await api(`/api/guilds/${S.gid}/ai/models`);
      const have = new Set([...sel.options].map((o) => o.value));
      (r.models || []).filter((m) => !have.has(m)).forEach((m) => { const o = document.createElement('option'); o.value = m; o.textContent = m; sel.appendChild(o); });
    } catch { /* keep the built-in list */ }
  }
  function aiCollect() {
    const out = {};
    $$('[data-ai]').forEach((el) => {
      const v = el.type === 'checkbox' ? el.checked : el.dataset.num ? Number(el.value) : el.value;
      const keys = el.dataset.ai.split('.'); let o = out;
      keys.slice(0, -1).forEach((k) => { o[k] = o[k] || {}; o = o[k]; });
      o[keys.at(-1)] = v;
    });
    if (out.model === '') out.model = null; if (out.channelId === '') out.channelId = null;
    if (out.providers) {
      for (const id of Object.keys(out.providers)) if (id !== 'fallbackOrder' && out.providers[id] && out.providers[id].model === '') out.providers[id].model = null;
      const fo = out.providers.fallbackOrder || {};
      out.providers.fallbackOrder = Object.keys(fo).sort((a, b) => Number(a) - Number(b)).map((k) => fo[k]).filter(Boolean);
    }
    return out;
  }
  const aiHits = (hits) => (hits.length ? hits.map((h) => `<div class="card" style="padding:10px;margin-top:6px"><span class="badge">${esc(h.source)}</span> <b>${esc(h.title || h.ref)}</b> <span class="muted small" dir="ltr">score ${h.score}${h.cos != null ? ' · cos ' + h.cos : ''}</span><div class="small muted" style="white-space:pre-wrap;margin-top:4px">${esc(h.text)}</div></div>`).join('') : `<div class="muted">${esc(L('لا نتائج', 'No results', 'Keine Treffer'))}</div>`);
  root.addEventListener('click', async (e) => {
    if (S.page !== 'ai' || S.view !== 'guild') return;
    const tg = e.target.closest('button'); if (!tg) return;
    const base = `/api/guilds/${S.gid}/ai`;
    const busy = async (fn) => { tg.disabled = true; try { await fn(); } catch (err) { toast(`❌ ${err.message}`, 'bad'); } finally { tg.disabled = false; } };
    if (tg.id === 'aiSave') return busy(async () => { await api(base + '/config', { method: 'PUT', body: aiCollect() }); toast('✅ ' + L('تم الحفظ — يطبّق فوراً بدون إعادة تشغيل', 'Saved — applies instantly, no restart', 'Gespeichert – sofort aktiv')); renderPage(true); });
    if (tg.id === 'aiTest') return busy(async () => { const out = $('#aiTestOut'); out.textContent = '…'; const r = await api(base + '/test', { method: 'POST', body: { model: $('#aiModel')?.value || '' }, timeout: 120_000 }); out.innerHTML = r.ok ? `<span class="badge ok">✅ ${esc(r.model)} · ${r.ms} ms</span> <span class="badge ${r.embeddings ? 'ok' : 'warn'}">embeddings ${r.embeddings ? 'OK' : '✕'}</span>` : `<span class="badge bad">✕ ${esc(r.model || '')} ${esc(r.error || '')}</span>`; });
    if (tg.id === 'aiReindex') return busy(async () => { const r = await api(base + '/reindex', { method: 'POST', body: {}, timeout: 120_000 }); toast('✅ ' + L('تمت الفهرسة', 'Indexed', 'Indexiert') + (r.full ? '' : ' (' + L('البوت يكمل الباقي مع أول سؤال', 'the bot completes the rest on the next question', 'Bot ergänzt den Rest') + ')')); renderPage(true); });
    if (tg.id === 'aiRagTest') return busy(async () => { const q = $('#aiRagQ').value.trim(); if (!q) return; const r = await api(base + '/kb/search', { method: 'POST', body: { q } }); $('#aiRagOut').innerHTML = aiHits(r.hits); });
    if (tg.id === 'aiSearchTest') return busy(async () => { const q = $('#aiSearchQ').value.trim(); if (!q) return; const out = $('#aiSearchOut'); out.textContent = '…'; const r = await api(base + '/search/test', { method: 'POST', body: { q } }); out.innerHTML = r.ok ? `<div class="muted">${esc(L('المزوّد', 'Provider', 'Anbieter'))}: <b dir="ltr">${esc(r.provider)}</b>${r.cached ? ' (cache)' : ''}</div>${r.answer ? `<div style="white-space:pre-wrap;margin:6px 0">${esc(r.answer)}</div>` : ''}<ol>${r.results.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a> <span class="muted">${esc(x.snippet || '')}</span></li>`).join('')}</ol>` : `<span class="badge bad">${esc(r.error || 'error')}</span>`; });
    if (tg.id === 'aiSearchClear') return busy(async () => { await api(base + '/search/cache', { method: 'DELETE' }); toast('✅ ' + L('تم مسح الكاش', 'Cache cleared', 'Cache geleert')); renderPage(true); });
    if (tg.id === 'aiKbCancel') { ['#aiKbId', '#aiKbTitle', '#aiKbTags', '#aiKbContent'].forEach((s) => { $(s).value = ''; }); return; }
    if (tg.id === 'aiKbSave') return busy(async () => { const id = $('#aiKbId').value; const body = { title: $('#aiKbTitle').value, tags: $('#aiKbTags').value, content: $('#aiKbContent').value }; await api(id ? base + '/kb/' + id : base + '/kb', { method: id ? 'PUT' : 'POST', body }); toast('✅ ' + L('تم حفظ المدخلة وفهرستها', 'Entry saved and indexed', 'Eintrag gespeichert & indexiert')); renderPage(true); });
    if (tg.dataset.kbEdit) { const r = await api(base + '/kb'); const x = r.entries.find((k) => String(k.id) === tg.dataset.kbEdit); if (x) { $('#aiKbId').value = x.id; $('#aiKbTitle').value = x.title; $('#aiKbTags').value = x.tags || ''; $('#aiKbContent').value = x.content; $('#aiKbTitle').scrollIntoView({ behavior: 'smooth', block: 'center' }); } return; }
    if (tg.dataset.kbDel) { if (!await confirmDlg(L('حذف هذه المدخلة؟', 'Delete this entry?', 'Diesen Eintrag löschen?'))) return; return busy(async () => { await api(base + '/kb/' + tg.dataset.kbDel, { method: 'DELETE' }); toast('🗑️ ' + L('تم الحذف', 'Deleted', 'Gelöscht')); renderPage(true); }); }
    if (tg.dataset.memScope) return busy(async () => { await api(base + '/memory?scope=' + encodeURIComponent(tg.dataset.memScope), { method: 'DELETE' }); renderPage(true); });
    if (tg.id === 'aiMemClearUser') { const u = $('#aiMemUser').value.trim(); if (!/^\d{17,20}$/.test(u)) return toast(L('اكتب ID صحيح', 'Enter a valid ID', 'Gültige ID eingeben'), 'bad'); return busy(async () => { const r = await api(base + '/memory?user=' + u, { method: 'DELETE' }); toast('✅ ' + r.removed); renderPage(true); }); }
    if (tg.id === 'aiMemClearAll') { if (!await confirmDlg(L('حذف ذاكرة كل الأعضاء؟', 'Clear the memory of all members?', 'Gedächtnis aller Mitglieder löschen?'))) return; return busy(async () => { const r = await api(base + '/memory?all=1', { method: 'DELETE' }); toast('✅ ' + r.removed); renderPage(true); }); }
    if (tg.id === 'aiLogClear') { if (!await confirmDlg(L('مسح سجل المحادثات؟', 'Clear the conversation log?', 'Protokoll leeren?'))) return; return busy(async () => { await api(base + '/log', { method: 'DELETE' }); renderPage(true); }); }
    const gapBox = tg.closest('[data-gap]');
    if (tg.dataset.gapSuggest) return busy(async () => { const r = await api(base + '/gaps/' + tg.dataset.gapSuggest + '/suggest', { method: 'POST', body: {} }); const lines = String(r.suggestion || '').split('\n'); $('.gap-title', gapBox).value = lines[0].replace(/^[#*\s]+|[*\s]+$/g, '').slice(0, 120); $('.gap-content', gapBox).value = lines.slice(1).join('\n').trim(); });
    if (tg.dataset.gapApprove) return busy(async () => { await api(base + '/gaps/' + tg.dataset.gapApprove + '/approve', { method: 'POST', body: { title: $('.gap-title', gapBox).value, content: $('.gap-content', gapBox).value } }); toast('✅ ' + L('أضيفت لقاعدة المعرفة', 'Added to the knowledge base', 'Zur Wissensbasis hinzugefügt')); renderPage(true); });
    if (tg.dataset.gapDismiss) return busy(async () => { await api(base + '/gaps/' + tg.dataset.gapDismiss + '/dismiss', { method: 'POST', body: {} }); renderPage(true); });
  });
  root.addEventListener('change', async (e) => {
    if (S.page !== 'ai' || e.target.id !== 'aiKbFile') return;
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 150_000) return toast(L('الملف كبير جداً (حد 150KB)', 'File too large (150 KB max)', 'Datei zu groß (max. 150 KB)'), 'bad');
    try { const r = await api(`/api/guilds/${S.gid}/ai/kb/upload`, { method: 'POST', body: { name: f.name, text: await f.text() }, timeout: 120_000 }); toast('✅ ' + r.ids.length + ' ' + L('مدخلات أضيفت', 'entries added', 'Einträge hinzugefügt')); renderPage(true); } catch (err) { toast(`❌ ${err.message}`, 'bad'); }
  });


  // ------------------------------------------------------------------ AI Settings page (moderation, media, persona) — /api/guilds/:id/ai/mod
  const amSw = (path, on, label, help = '') => '<div class="field inline-sw"><div><div class="lbl">' + esc(label) + '</div>' + aiHelp(help) + '</div><label class="switch"><input type="checkbox" data-am="' + path + '"' + (on ? ' checked' : '') + '><span></span></label></div>';
  const amNum = (path, v, min, max, step = 1) => '<input type="number" inputmode="decimal" data-am="' + path + '" data-num="1" value="' + esc(v ?? '') + '" min="' + min + '" max="' + max + '" step="' + step + '">';
  const amSel = (path, v, opts) => '<select data-am="' + path + '">' + opts.map(([k, l]) => '<option value="' + esc(k) + '"' + (String(k) === String(v ?? '') ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>';
  const amText = (path, v, rows = 3, ph = '', list = false) => '<textarea data-am="' + path + '"' + (list ? ' data-list="1"' : '') + ' rows="' + rows + '" placeholder="' + esc(ph) + '" style="width:100%">' + esc(v ?? '') + '</textarea>';
  const amMulti = (path, items, sel) => { const set = new Set(sel || []); return '<select multiple data-am="' + path + '" data-multi="1" size="5" style="min-width:220px">' + items.map((x) => '<option value="' + esc(x.id) + '"' + (set.has(x.id) ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('') + '</select>'; };
  const amChannels = () => S.dc.channels.filter((c) => CH_KINDS.text.includes(c.type)).map((c) => ({ id: c.id, label: '# ' + c.name }));
  const amRoles = () => S.dc.roles.filter((r) => r.name !== '@everyone').map((r) => ({ id: r.id, label: '@' + r.name }));
  const AM_ACTION = { none: ['لا شيء', 'Nothing', 'Nichts'], log: ['تسجيل فقط', 'Logged', 'Protokolliert'], report: ['بلاغ للإدارة', 'Staff report', 'Team-Meldung'], auto: ['تصرف تلقائي', 'Auto action', 'Automatisch'] };
  const AM_STATUS = { open: ['بانتظار قرار', 'Awaiting staff', 'Wartet'], logged: ['مسجّل', 'Logged', 'Protokolliert'], auto: ['نُفّذ تلقائيًا', 'Auto-actioned', 'Automatisch'], confirmed: ['تأكيد + تحذير', 'Confirmed + warned', 'Bestätigt + verwarnt'], timeout: ['تايم آوت', 'Timed out', 'Timeout'], deleted: ['حُذفت', 'Deleted', 'Gelöscht'], false_alarm: ['إنذار خاطئ', 'False alarm', 'Fehlalarm'], undone: ['تم التراجع', 'Undone', 'Rückgängig'] };
  const AM_CAT = { insult: ['سب/إهانة', 'Insult', 'Beleidigung'], hate: ['كراهية', 'Hate', 'Hass'], harassment: ['تنمر', 'Harassment', 'Belästigung'], sexual: ['جنسي', 'Sexual', 'Sexuell'], threat: ['تهديد', 'Threat', 'Drohung'], spam: ['سبام/احتيال', 'Spam/scam', 'Spam/Betrug'], other: ['مخالفة', 'Other rule', 'Andere Regel'], none: ['—', '—', '—'] };
  const amCount = (arr, key, val) => ((arr || []).find((x) => x[key] === val) || {}).n || 0;

  P.aimod = async () => {
    const d = await api('/api/guilds/' + S.gid + '/ai/mod');
    S.am = d; const m = d.config || {}; const md = d.media || {}; const as = d.assistant || {}; const st = d.stats || {}; const wk = st.week || {}; const th = m.thresholds || {};
    const stat = (ico, v, l) => '<div class="card stat"><span class="ico">' + ico + '</span><span class="v">' + v + '</span><span class="l">' + esc(l) + '</span></div>';
    const keyBadge = d.status.keySet ? '<span class="badge ok">' + esc(L('مفتاح Gemini مضبوط', 'Gemini key set', 'Gemini-Schlüssel gesetzt')) + '</span>' : '<span class="badge bad">' + esc(L('GEMINI_API_KEY غير مضبوط — الرقابة تعمل بالفلتر المحلي فقط', 'GEMINI_API_KEY missing — moderation runs on the local filter only', 'GEMINI_API_KEY fehlt — nur lokaler Filter')) + '</span>';
    const draw = d.status.media.draw || {};
    const drawBadge = draw.available === true ? '<span class="badge ok">✅ ' + esc(L('الرسم متاح', 'Drawing available', 'Zeichnen verfügbar')) + ' <span dir="ltr">' + esc(draw.model || '') + '</span></span>'
      : draw.available === false ? '<span class="badge bad">✕ ' + esc(L('الرسم غير متاح على هذا المفتاح (يحتاج مفتاح مدفوع أو حصة صور)', 'Drawing unavailable on this key (needs a paid key / image quota)', 'Zeichnen auf diesem Schlüssel nicht verfügbar')) + '</span>'
      : '<span class="badge warn">' + esc(L('حالة الرسم غير مفحوصة بعد', 'Drawing not checked yet', 'Zeichnen noch nicht geprüft')) + '</span>';
    const mediaToday = (d.status.media.today || []).reduce((n, x) => n + (x.ok || 0), 0);
    const head = '<div class="grid g4">'
      + stat('🛡️', m.enabled !== false ? L('تعمل', 'On', 'An') : L('متوقفة', 'Off', 'Aus'), L('الرقابة الذكية', 'AI moderation', 'KI-Moderation'))
      + stat('🧠', num(st.budget?.used || 0) + ' / ' + num(st.budget?.limit || 0), L('فحوصات Gemini اليوم', 'Gemini checks today', 'Gemini-Prüfungen heute'))
      + stat(icon('alert'), num(amCount(wk.byAction, 'action', 'report')), L('بلاغات للإدارة (7 أيام)', 'Staff reports (7 days)', 'Team-Meldungen (7 Tage)'))
      + stat('🤖', num(amCount(wk.byAction, 'action', 'auto')), L('تصرفات تلقائية (7 أيام)', 'Auto actions (7 days)', 'Auto-Aktionen (7 Tage)')) + '</div>'
      + '<div class="grid g4" style="margin-top:16px">'
      + stat('❌', num(amCount(wk.byStatus, 'status', 'false_alarm') + amCount(wk.byStatus, 'status', 'undone')), L('إنذارات خاطئة (7 أيام)', 'False alarms (7 days)', 'Fehlalarme (7 Tage)'))
      + stat('✅', num(amCount(wk.byStatus, 'status', 'confirmed') + amCount(wk.byStatus, 'status', 'timeout') + amCount(wk.byStatus, 'status', 'deleted')), L('بلاغات أكدتها الإدارة', 'Reports confirmed by staff', 'Vom Team bestätigt'))
      + stat('🔎', num(amCount(wk.bySource, 'source', 'prefilter')), L('قرارات بالفلتر المحلي فقط', 'Local-filter-only decisions', 'Nur lokaler Filter'))
      + stat('🎨', num(mediaToday), L('استخدام الصور/الكليبات اليوم', 'Media uses today', 'Medien heute')) + '</div>';

    const power = card('🔌 ' + L('التشغيل', 'On / off', 'Ein / Aus'), '<div class="row" style="margin-bottom:10px">' + keyBadge + '</div>'
      + amSw('assistant.enabled', as.enabled !== false, L('المساعد الذكي (قناة الذكاء)', 'AI assistant (AI channel)', 'KI-Assistent (KI-Kanal)'))
      + amSw('moderation.enabled', m.enabled !== false, L('الرقابة الذكية في كل القنوات', 'AI moderation in all channels', 'KI-Moderation in allen Kanälen'), L('يراقب السب ومخالفة القوانين في كل القنوات ويعاقب بتدرج: حذف، تحذير، تايم آوت متصاعد، وباند للشديد/المتكرر (بتأكيدك افتراضيًا).', 'Watches insults and rule breaks in all channels with a punishment ladder: delete, warn, escalating timeout, ban for severe/repeat (your confirmation by default).', 'Überwacht alle Kanäle mit Strafleiter: Löschen, Verwarnung, Timeout, Bann bei Schwerem/Wiederholung.'))
      + amSw('media.vision', md.vision !== false, L('تحليل الصور في قناة الذكاء', 'Image analysis in the AI channel', 'Bildanalyse im KI-Kanal'))
      + amSw('media.clips', md.clips !== false, L('تحليل كليبات اللعب', 'Gameplay clip analysis', 'Gameplay-Clip-Analyse'))
      + amSw('media.draw', md.draw !== false, L('الرسم بالذكاء (/draw)', 'AI drawing (/draw)', 'KI-Zeichnen (/draw)'))
      + amSw('media.tournamentImages', md.tournamentImages !== false, L('صور البطولات وبطاقة البطل', 'Tournament posters & champion card', 'Turnierposter & Siegerkarte'), L('رسم محلي — ما يستهلك حصة الذكاء', 'Rendered locally — no AI quota', 'Lokal gerendert — kein KI-Kontingent'))
      + amSw('welcomeCard', d.welcomeCard, L('صورة ترحيب لكل عضو جديد', 'Welcome image for each new member', 'Willkommensbild für neue Mitglieder'), L('صورته واسمه ورقمه في السيرفر — رسم محلي', 'Avatar, name, member number — rendered locally', 'Avatar, Name, Mitgliedsnummer — lokal')));

    const chans = '<option value="">— ' + esc(L('بدون', 'none', 'keiner')) + ' —</option>' + channelOptions('text', as.channelId);
    const modelOpts = (cur, chain) => [['', L('تلقائي', 'Automatic', 'Automatisch') + ' (' + chain[0] + ' + ' + L('بدائل', 'fallbacks', 'Fallbacks') + ')'], ...[...new Set([cur, ...chain].filter(Boolean))].map((x) => [x, x])];
    const assistant = card('💬 ' + L('المساعد والشخصية', 'Assistant & persona', 'Assistent & Persona'),
      aiRow(L('قناة الذكاء', 'AI channel', 'KI-Kanal'), '<select data-am="assistant.channelId">' + chans + '</select>', L('يرد على كل رسالة هنا، وفيها تنحلل الصور والكليبات', 'Answers every message here; images and clips are analysed here', 'Antwortet hier auf jede Nachricht'))
      + aiRow(L('النموذج', 'Model', 'Modell'), amSel('assistant.model', as.model || '', modelOpts(as.model, ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'])))
      + aiRow(L('النبرة', 'Tone', 'Ton'), amSel('assistant.tone', as.tone || 'friendly', [['friendly', L('ودود', 'Friendly', 'Freundlich')], ['formal', L('رسمي', 'Formal', 'Förmlich')], ['fun', L('مرح', 'Fun', 'Locker')], ['short', L('مختصر جدًا', 'Very short', 'Sehr kurz')]]))
      + '<div class="field"><div><div class="lbl">' + esc(L('الشخصية (اختياري)', 'Persona (optional)', 'Persona (optional)')) + '</div>' + aiHelp(L('مثال: اسمك صقر، تحب فورتنايت وتمدح الفريق. قوانين الأمان تبقى فوق دائمًا.', 'E.g. your name is Falcon, you love Fortnite. Safety rules always stay on top.', 'z. B. Dein Name ist Falke. Sicherheitsregeln gelten immer.')) + amText('assistant.persona', as.persona || '', 3, '', false) + '</div></div>'
      + aiRow(L('أسئلة العضو باليوم', 'Questions per member / day', 'Fragen pro Mitglied / Tag'), amNum('assistant.userDaily', as.userDaily, 1, 500))
      + aiRow(L('أسئلة السيرفر باليوم', 'Server questions / day', 'Server-Fragen / Tag'), amNum('assistant.guildDaily', as.guildDaily, 1, 5000)));

    const repOpts = '<option value="">' + esc(L('الافتراضي: قناة سجل الإدارة', 'Default: mod-log channel', 'Standard: Mod-Log-Kanal')) + '</option>' + channelOptions('text', m.reportChannel);
    const moderation = card('🛡️ ' + L('الرقابة الذكية', 'AI moderation', 'KI-Moderation'),
      '<p class="small muted">' + esc(L('كل رسالة تمر أولًا على فلتر محلي مجاني (عربي بكل اللهجات، عربيزي، إنجليزي، ألماني). المشبوه فقط يروح لـ Gemini مع آخر الرسائل وقوانين السيرفر. الثقة من 0 إلى 1.', 'Every message first goes through a free local filter (Arabic dialects, Arabizi, English, German). Only suspicious ones go to Gemini with recent messages and the server rules. Confidence 0–1.', 'Jede Nachricht geht zuerst durch einen kostenlosen lokalen Filter. Nur verdächtige gehen an Gemini. Konfidenz 0–1.')) + '</p>'
      + aiRow(L('حد التسجيل فقط', 'Log-only threshold', 'Nur-Protokoll-Schwelle'), amNum('moderation.thresholds.log', th.log ?? 0.4, 0, 1, 0.05))
      + aiRow(L('حد البلاغ للإدارة (مع أزرار)', 'Staff-report threshold (with buttons)', 'Team-Meldung-Schwelle'), amNum('moderation.thresholds.report', th.report ?? 0.6, 0, 1, 0.05))
      + aiRow(L('حد التصرف التلقائي (متأكد)', 'Auto-action threshold (sure)', 'Auto-Aktion-Schwelle'), amNum('moderation.thresholds.auto', th.auto ?? 0.9, 0.7, 1, 0.01))
      + amSw('moderation.autoAction', m.autoAction !== false, L('يتصرف لحاله لما يكون متأكد', 'Act alone when sure', 'Bei Sicherheit selbst handeln'), L('حذف + تحذير رسمي + تايم آوت حسب الشدة والتكرار + رسالة للعضو + بلاغ للإدارة مع زر تراجع.', 'Delete + official warning + timeout by severity/repeat + DM + staff report with Undo.', 'Löschen + Verwarnung + Timeout + DM + Meldung mit Rückgängig.'))
      + aiRow(L('أقل شدة للتصرف التلقائي', 'Minimum severity for auto action', 'Mindestschwere für Auto-Aktion'), amSel('moderation.autoMinSeverity', m.autoMinSeverity || 'medium', [['low', L('خفيفة', 'Low', 'Niedrig')], ['medium', L('متوسطة', 'Medium', 'Mittel')], ['high', L('عالية فقط', 'High only', 'Nur hoch')]]))
      + amSw('moderation.actions.delete', m.actions?.delete !== false, L('التلقائي: حذف الرسالة', 'Auto: delete the message', 'Auto: Nachricht löschen'))
      + amSw('moderation.actions.warn', m.actions?.warn !== false, L('التلقائي: تحذير رسمي', 'Auto: official warning', 'Auto: offizielle Verwarnung'), L('نفس نظام /warn: بعد ' + (d.timeoutAfterWarns || 3) + ' تحذيرات تايم آوت ' + (d.autoTimeoutMinutes || 10) + ' دقيقة', 'Same as /warn: timeout after ' + (d.timeoutAfterWarns || 3) + ' warnings', 'Wie /warn'))
      + amSw('moderation.actions.notify', m.actions?.notify !== false, L('التلقائي: رسالة تنبيه للعضو', 'Auto: notify the member', 'Auto: Mitglied benachrichtigen'))
      + '<div class="field"><div><div class="lbl">' + esc(L('نص التنبيه', 'Warning text', 'Warntext')) + '</div>' + aiHelp('{user} {server} {channel} {rule} {reason} {warns}') + amText('moderation.warnMessage', m.warnMessage || '', 4) + '</div></div>'
      + aiRow(L('مدة زر التايم آوت (دقيقة)', 'Timeout button duration (minutes)', 'Timeout-Dauer (Minuten)'), amNum('moderation.timeoutMinutes', m.timeoutMinutes ?? 10, 1, 10080))
      + amSw('moderation.escalation.enabled', m.escalation?.enabled !== false, L('تدرّج العقوبات (تايم آوت متصاعد + باند)', 'Punishment ladder (escalating timeout + ban)', 'Strafleiter (Timeout + Bann)'), L('متوسطة = تايم آوت، شديدة/تكرار = أطول ويتضاعف، تهديد/عنصرية أو تحذيرات كثيرة = مرشح باند', 'Medium = timeout, severe/repeat = longer and doubling, threat/hate or many warns = ban candidate', 'Mittel = Timeout, schwer/Wiederholung = länger, Drohung/Hass = Bann-Kandidat'))
      + aiRow(L('الباند', 'Ban', 'Bann'), amSel('moderation.escalation.banMode', m.escalation?.banMode || 'confirm', [['confirm', L('بتأكيد الإدارة (زر في البلاغ) — الآمن', 'Staff confirms (button in report) — safe', 'Team bestätigt (sicher)')], ['auto', L('تلقائي من البوت (ثقة 95%+)', 'Automatic by the bot (95%+ confidence)', 'Automatisch (95%+)')], ['off', L('بدون باند أبدًا', 'Never ban', 'Nie bannen')]]))
      + aiRow(L('باند بعد كم تحذير', 'Ban after how many warnings', 'Bann nach Verwarnungen'), amNum('moderation.escalation.banAfterWarns', m.escalation?.banAfterWarns ?? 5, 2, 50))
      + amSw('moderation.escalation.severeBan', m.escalation?.severeBan !== false, L('تهديد/عنصرية شديدة = مرشح باند فورًا', 'Severe threat/hate = instant ban candidate', 'Schwere Drohung/Hass = sofort Bann-Kandidat'))
      + aiRow(L('قناة البلاغات', 'Report channel', 'Meldekanal'), '<select data-am="moderation.reportChannel">' + repOpts + '</select>', d.reportFallback ? '' : L('⚠️ ما في قناة سجل إدارة محددة — حدد قناة هنا', '⚠️ No mod-log channel set — pick one here', '⚠️ Kein Mod-Log-Kanal'))
      + amSw('moderation.monitorAll', m.monitorAll !== false, L('مراقبة كل القنوات', 'Monitor all channels', 'Alle Kanäle überwachen'), L('لو مقفل: القنوات المختارة تحت فقط', 'If off: only the channels selected below', 'Wenn aus: nur unten gewählte'))
      + aiRow(L('القنوات المراقبة (لو المراقبة مو للكل)', 'Monitored channels (if not all)', 'Überwachte Kanäle'), amMulti('moderation.channels', amChannels(), m.channels))
      + aiRow(L('قنوات مستثناة', 'Excluded channels', 'Ausgeschlossene Kanäle'), amMulti('moderation.excludeChannels', amChannels(), m.excludeChannels))
      + aiRow(L('رتب مستثناة', 'Exempt roles', 'Ausgenommene Rollen'), amMulti('moderation.exemptRoles', amRoles(), m.exemptRoles))
      + amSw('moderation.skipStaff', m.skipStaff !== false, L('استثناء الإدارة', 'Skip staff', 'Team ausnehmen'))
      + amSw('moderation.checkRules', m.checkRules !== false, L('يقارن بقوانين السيرفر', 'Check against the server rules', 'Mit Serverregeln abgleichen'))
      + '<div class="field"><div><div class="lbl">' + esc(L('كلمات إضافية ممنوعة', 'Extra blocked words', 'Zusätzliche Wörter')) + '</div>' + aiHelp(L('كلمة بكل سطر', 'One per line', 'Eine pro Zeile')) + amText('moderation.extraWords', (m.extraWords || []).join('\n'), 3, '', true) + '</div></div>'
      + '<div class="field"><div><div class="lbl">' + esc(L('كلمات مسموحة (ما تنحسب)', 'Allowed words (never counted)', 'Erlaubte Wörter')) + '</div>' + amText('moderation.allowWords', (m.allowWords || []).join('\n'), 2, '', true) + '</div></div>'
      + amSw('moderation.aiScanAll', m.aiScanAll !== false, L('الذكاء الاصطناعي يفحص كل رسائل الأعضاء بنفسه', 'AI checks every member message itself', 'KI prüft jede Mitgliedernachricht selbst'), L('مفعّل افتراضيًا — الذكاء يعرف الشتائم بكل اللهجات، وقائمة الكلمات المحلية مساعد سريع فقط. اقفله لو الكوتا المجانية بتخلص بسرعة', 'On by default — the AI knows insults in every dialect; the local wordlist is only a fast helper. Turn off if free quota runs out', 'Standard an — Wortliste ist nur Helfer'))
      + amSw('moderation.prefilterAuto', m.prefilterAuto !== false, L('بدون Gemini: تصرف تلقائي على الشتائم الواضحة جدًا', 'Without Gemini: auto-act on unambiguous strong insults', 'Ohne Gemini: Auto bei eindeutigen Beleidigungen'), L('مفعّل افتراضيًا — حذف وتحذير وتايم آوت مع بلاغ للإدارة', 'On by default — delete, warn, timeout, staff report', 'Standard an'))
      + aiRow(L('نموذج الرقابة', 'Moderation model', 'Moderationsmodell'), amSel('moderation.model', m.model || '', modelOpts(m.model, d.status.modChain)))
      + aiRow(L('حد فحوصات Gemini باليوم', 'Gemini checks per day', 'Gemini-Prüfungen / Tag'), amNum('moderation.dailyBudget', m.dailyBudget ?? 200, 0, 5000))
      + aiRow(L('فحوصات لكل عضو بالساعة', 'Checks per member / hour', 'Prüfungen pro Mitglied / Std'), amNum('moderation.userPerHour', m.userPerHour ?? 8, 1, 100))
      + aiRow(L('فحوصات لكل قناة بالدقيقة', 'Checks per channel / minute', 'Prüfungen pro Kanal / Min'), amNum('moderation.channelPerMinute', m.channelPerMinute ?? 8, 1, 100))
      + aiRow(L('رسائل السياق', 'Context messages', 'Kontextnachrichten'), amNum('moderation.contextMessages', m.contextMessages ?? 4, 0, 8)));

    const mediaCard = card('🎨 ' + L('الصور والكليبات والرسم', 'Images, clips & drawing', 'Bilder, Clips & Zeichnen'),
      '<div class="row" style="margin-bottom:10px">' + drawBadge + ' <button class="btn btn-sm" type="button" id="amDrawCheck">🔌 ' + esc(L('افحص الرسم', 'Check drawing', 'Zeichnen prüfen')) + '</button></div>'
      + (draw.error ? '<div class="small muted" dir="ltr" style="margin-bottom:8px">' + esc(draw.error) + '</div>' : '')
      + aiRow(L('صور لكل عضو باليوم', 'Images per member / day', 'Bilder pro Mitglied / Tag'), amNum('media.visionDaily', md.visionDaily ?? 10, 0, 200))
      + aiRow(L('كليبات لكل عضو باليوم', 'Clips per member / day', 'Clips pro Mitglied / Tag'), amNum('media.clipDaily', md.clipDaily ?? 3, 0, 50))
      + aiRow(L('أكبر حجم كليب (ميغا)', 'Max clip size (MB)', 'Max. Clipgröße (MB)'), amNum('media.clipMaxMB', md.clipMaxMB ?? 10, 1, 14))
      + aiRow(L('انتظار بين كليبين (دقيقة)', 'Wait between clips (minutes)', 'Wartezeit zwischen Clips'), amNum('media.clipCooldownMinutes', md.clipCooldownMinutes ?? 10, 0, 1440))
      + aiRow(L('رسومات لكل عضو باليوم', 'Drawings per member / day', 'Zeichnungen pro Mitglied / Tag'), amNum('media.drawDaily', md.drawDaily ?? 3, 0, 50))
      + aiRow(L('كل ميزات الصور للسيرفر باليوم', 'All media uses per server / day', 'Alle Medien pro Server / Tag'), amNum('media.guildDaily', md.guildDaily ?? 80, 0, 2000))
      + aiRow(L('نموذج الصور والكليبات', 'Vision / clip model', 'Bild-/Clip-Modell'), amSel('media.visionModel', md.visionModel || '', modelOpts(md.visionModel, d.status.media.chains.vision)))
      + aiRow(L('نموذج الرسم', 'Drawing model', 'Zeichenmodell'), amSel('media.imageModel', md.imageModel || '', modelOpts(md.imageModel, d.status.media.chains.image))));

    const tester = card('🧪 ' + L('جرّب جملة (ما ينرسل شي للسيرفر)', 'Test a sentence (nothing is posted)', 'Satz testen (nichts wird gepostet)'),
      '<div class="row"><input type="text" id="amTestText" maxlength="500" placeholder="' + esc(L('اكتب رسالة للتجربة…', 'Type a message to test…', 'Nachricht zum Testen…')) + '" style="flex:1;min-width:200px"><label class="small"><input type="checkbox" id="amTestAi"> Gemini</label><button class="btn btn-sm btn-primary" type="button" id="amTest">▶️ ' + esc(L('جرّب', 'Test', 'Testen')) + '</button></div><div id="amTestOut" class="small" style="margin-top:10px"></div>');

    const rows = (d.cases || []).map((c) => '<tr><td class="small muted">' + aiWhen(c.created_at) + '</td><td class="small" dir="ltr">' + esc(mask(c.user_id || '')) + '</td><td><span class="badge ' + (c.action === 'auto' ? 'bad' : c.action === 'report' ? 'warn' : '') + '">' + esc(Ln(AM_ACTION[c.action] || [c.action, c.action])) + '</span></td><td class="small">' + esc(Ln(AM_STATUS[c.status] || [c.status, c.status])) + '</td><td class="small">' + esc(Ln(AM_CAT[c.category] || [c.category || '—', c.category || '—'])) + (c.confidence != null ? ' · ' + Math.round(c.confidence * 100) + '%' : '') + (c.source && c.source.startsWith('prefilter') ? ' 🔎' : '') + '</td><td class="small muted">' + esc((c.reason || '').slice(0, 120)) + '</td></tr>').join('');
    const cases = card('📊 ' + L('آخر قرارات الرقابة', 'Recent moderation decisions', 'Letzte Moderationsentscheidungen'), rows ? '<div class="table-wrap"><table><thead><tr><th>' + esc(L('الوقت', 'Time', 'Zeit')) + '</th><th>' + esc(L('العضو', 'Member', 'Mitglied')) + '</th><th>' + esc(L('القرار', 'Decision', 'Entscheidung')) + '</th><th>' + esc(L('الحالة', 'Status', 'Status')) + '</th><th>' + esc(L('النوع', 'Type', 'Typ')) + '</th><th>' + esc(L('السبب', 'Reason', 'Grund')) + '</th></tr></thead><tbody>' + rows + '</tbody></table></div><div class="small muted" style="margin-top:8px">🔎 = ' + esc(L('فلتر محلي فقط (بدون Gemini)', 'local filter only (no Gemini)', 'nur lokaler Filter')) + '</div>' : '<div class="empty">' + esc(L('ما في قرارات بعد 🎉', 'No decisions yet 🎉', 'Noch keine Entscheidungen 🎉')) + '</div>');
    const exRows = (d.exceptions || []).map((x) => '<tr><td class="small">' + (x.kind === 'term' ? '🔤 ' + esc(L('كلمة', 'Word', 'Wort')) : '💬 ' + esc(L('رسالة', 'Message', 'Nachricht'))) + '</td><td class="small">' + esc(x.kind === 'term' ? x.value : (x.sample || x.value)) + '</td><td>' + num(x.hits) + '</td><td><button class="btn btn-sm btn-danger" type="button" data-am-ex="' + x.id + '">🗑️</button></td></tr>').join('');
    const exc = card('🧷 ' + L('الاستثناءات (من زر "إنذار خاطئ")', 'Exceptions (from "False alarm")', 'Ausnahmen (aus "Fehlalarm")'), '<p class="small muted">' + esc(L('الرسالة اللي انضغط عليها "إنذار خاطئ" ما تنحسب مرة ثانية، والكلمة الخفيفة اللي تتكرر غلطها 3 مرات يقل وزنها.', 'A message marked "False alarm" is never flagged again; a mild word wrongly flagged 3 times loses weight.', 'Als Fehlalarm markierte Nachrichten werden nie wieder gemeldet.')) + '</p>' + (exRows ? '<div class="table-wrap"><table><tbody>' + exRows + '</tbody></table></div>' : '<div class="empty">—</div>'));

    const rk = d.rank || {}; const rw = (d.rankStats && d.rankStats.week) || {};
    const rkOpts = '<option value="">' + esc(L('الافتراضي: قناة سجل الإشراف', 'Default: mod-log channel', 'Standard: Mod-Log-Kanal')) + '</option>' + channelOptions('text', rk.staffChannel);
    const rankCard = card('🏅 ' + L('طلبات الرانك عبر الذكاء', 'Rank requests via AI', 'Rang-Anfragen über KI'),
      '<p class="small muted">' + esc(L('العضو يكتب للذكاء في قناة الذكاء إنه يبي يحدد رانكه في لعبة (بدل الأوامر). الذكاء يفهم اللعبة والرانك ويسأل لو شي ناقص، ويرسل الطلب لقناة الإدارة بأزرار ✅ موافقة / ❌ رفض / ✏️ تعديل الرانك. الذكاء نفسه ما يعطي أي رتبة — الإدارة بس.', 'A member tells the AI in the AI channel that they want to set their rank in a game (instead of commands). The AI extracts game and rank, asks if something is missing, posts the request to the staff channel with ✅ Approve / ❌ Reject / ✏️ Edit rank. The AI never assigns a rank — only staff.', 'Ein Mitglied schreibt der KI im KI-Kanal, dass es seinen Rang setzen möchte. Die KI erkennt Spiel und Rang und sendet die Anfrage mit ✅ / ❌ / ✏️ an das Team. Die KI vergibt nie selbst Ränge.')) + '</p>'
      + amSw('rank.enabled', rk.enabled !== false, L('تفعيل طلبات الرانك عبر الذكاء', 'Enable rank requests via AI', 'Rang-Anfragen über KI aktivieren'))
      + aiRow(L('قناة الإدارة لطلبات الرانك', 'Staff channel for rank requests', 'Team-Kanal für Rang-Anfragen'), '<select data-am="rank.staffChannel">' + rkOpts + '</select>', d.rankStaffFallback ? '' : L('⚠️ ما في قناة مراجعة/سجل إدارة — حدد قناة هنا', '⚠️ No review/mod-log channel — pick one here', '⚠️ Kein Prüfkanal'))
      + aiRow(L('طلبات العضو باليوم', 'Requests per member / day', 'Anfragen pro Mitglied / Tag'), amNum('rank.userDaily', rk.userDaily ?? 5, 1, 50))
      + aiRow(L('مهلة بين الطلبات (ثانية)', 'Cooldown between requests (seconds)', 'Wartezeit (Sekunden)'), amNum('rank.cooldownSeconds', rk.cooldownSeconds ?? 30, 0, 3600))
      + amSw('rank.proofPrecheck', rk.proofPrecheck !== false, L('فحص مبدئي لصورة الإثبات', 'Proof image pre-check', 'Vorprüfung des Nachweisbildes'), L('ملاحظة للإدارة فقط — ما يوافق', 'Note for staff only — never approves', 'Nur Hinweis'))
      + '<p class="small muted">' + esc(L('آخر 7 أيام', 'Last 7 days', 'Letzte 7 Tage')) + ': ⏳ ' + num(rw.pending || 0) + ' ' + esc(L('بانتظار الإدارة', 'pending', 'offen')) + ' • ✅ ' + num(rw.approved || 0) + ' ' + esc(L('مقبول', 'approved', 'genehmigt')) + ' • ❌ ' + num(rw.rejected || 0) + ' ' + esc(L('مرفوض', 'rejected', 'abgelehnt')) + '</p>');
    const fc = d.fnstats || {}; const fd = d.fnstatsData || { board: [], pendingList: [] };
    const fchOpts = '<option value="">' + esc(L('الافتراضي: قناة سجل الإشراف', 'Default: mod-log channel', 'Standard: Mod-Log-Kanal')) + '</option>' + channelOptions('text', fc.staffChannel);
    const fwOpts = '<option value="">' + esc(L('الافتراضي: قناة لوحة الترتيب أو قناة الذكاء', 'Default: leaderboard panel or AI channel', 'Standard: KI-Kanal')) + '</option>' + channelOptions('text', fc.weeklyChannel);
    const fRow = (e, i, pend) => '<tr data-fs-mode="' + esc(e.mode || '') + '"><td>' + (pend ? '#' + e.id : '<span class="rank-n rank-' + (i + 1) + '">' + (i + 1) + '</span>') + '</td><td class="small" dir="ltr">' + esc(e.epic_name || '—') + '<br><span class="muted">' + esc(mask(e.user_id || '')) + '</span></td><td class="small">' + esc(fsMode(e.mode)) + '</td><td><b>' + esc(e.score ?? '—') + '</b></td><td class="small">' + num(e.wins) + ' • ' + esc(e.win_rate ?? '—') + '%</td><td class="small">' + num(e.matches) + '</td><td class="small">' + esc(e.avg_elims ?? '—') + '</td>'
      + (pend ? '<td class="small">' + esc((() => { try { return JSON.parse(e.flags || '[]').join(', '); } catch { return ''; } })()) + '</td>' : '')
      + '<td><button class="btn btn-sm btn-danger" type="button" data-fs-rm="' + e.id + '">🗑️</button></td></tr>';
    const FS_MODES = { build: 'Battle Royale Build', zero_build: 'Battle Royale Zero Build', ranked_build: 'Ranked Battle Royale Build', ranked_zero_build: 'Ranked Battle Royale Zero Build', reload_build: 'Reload Build', reload_zero_build: 'Reload Zero Build', ranked_reload_build: 'Ranked Reload Build', ranked_reload_zero_build: 'Ranked Reload Zero Build', og: 'Fortnite OG', og_zero_build: 'Fortnite OG Zero Build', ranked_og: 'Ranked Fortnite OG', ranked_og_zero_build: 'Ranked Fortnite OG Zero Build', blitz: 'Blitz', ballistic: 'Ballistic', other: 'وضع ثاني', unknown: 'وضع غير محدد' };
    const fsMode = (m) => FS_MODES[m] || m || '';
    const fsSeen = {};
    const fBoard = (fd.board || []).map((e) => { fsSeen[e.mode] = (fsSeen[e.mode] || 0) + 1; return fRow(e, fsSeen[e.mode] - 1, false); }).join(''); // # = position within its own mode
    const fPend = (fd.pendingList || []).map((e) => fRow(e, 0, true)).join('');
    const fnstatsCard = card('📊 ' + L('تقييم إحصائيات فورتنايت', 'Fortnite stats rating', 'Fortnite-Statistik-Bewertung'),
      '<p class="small muted">' + esc(L('العضو يرسل صورة CAREER من فورتنايت في قناة الذكاء (صورة بدون كلام، أو مع طلب مثل "قيّم إحصائياتي"). الذكاء يقرأ الأرقام، والبوت يحسب تقييم من 100 بمعادلة ثابتة (نسبة الفوز 35 • معدل القتلات 30 • توب 10 15 • الخبرة 10 • الفوزات 10) ويرد ببطاقة فيها نقاط القوة والضعف وترتيبه. الصور المشكوك فيها (قراءة غير مؤكدة، أرقام مو متطابقة، اسم مختلف عن الحساب المربوط، صورة مكررة) تروح للإدارة للموافقة قبل ما تنحسب.', 'A member posts a Fortnite CAREER screenshot in the AI channel (image only, or with a request like "rate my stats"). The AI reads the numbers, the bot computes a score out of 100 with a fixed formula (win rate 35 • avg elims 30 • top 10 15 • experience 10 • wins 10) and replies with a card showing strengths, weaknesses and rank. Suspicious images (unsure reading, inconsistent numbers, name differs from the linked account, duplicate image) go to staff for approval before they count.', 'Ein Mitglied postet einen Fortnite-CAREER-Screenshot im KI-Kanal. Die KI liest die Zahlen, der Bot berechnet eine Punktzahl von 100 mit fester Formel. Verdächtige Bilder gehen zur Freigabe ans Team.')) + '</p>'
      + amSw('fnstats.enabled', fc.enabled !== false, L('تفعيل تقييم الإحصائيات', 'Enable stats rating', 'Bewertung aktivieren'))
      + amSw('fnstats.inAiChannel', fc.inAiChannel !== false, L('استقبال الصور في قناة الذكاء', 'Accept screenshots in the AI channel', 'Screenshots im KI-Kanal annehmen'))
      + aiRow(L('قنوات إحصائيات إضافية (اختياري)', 'Extra stats channels (optional)', 'Zusätzliche Statistik-Kanäle'), amMulti('fnstats.channels', amChannels(), fc.channels))
      + aiRow(L('قناة مراجعة الإدارة', 'Staff review channel', 'Prüfkanal des Teams'), '<select data-am="fnstats.staffChannel">' + fchOpts + '</select>')
      + aiRow(L('قناة لوحة الترتيب (الصورة المثبتة)', 'Leaderboard channel (pinned image)', 'Ranglisten-Kanal (angepinntes Bild)'), '<select data-am="fnstats.panelChannelId"><option value="">' + esc(L('بدون لوحة', 'No panel', 'Keine Rangliste')) + '</option>' + channelOptions('text', fc.panelChannelId) + '</select>', fc.panelMessageId ? L('اللوحة منشورة وتتحدث تلقائيا', 'Panel posted, updates automatically', 'Rangliste gepostet') : '')
      + aiRow(L('أقل عدد ماتشات للدخول في الترتيب', 'Minimum matches to be ranked', 'Mindestanzahl Matches'), amNum('fnstats.minMatches', fc.minMatches ?? 20, 0, 1000))
      + amSw('fnstats.requireReview', Boolean(fc.requireReview), L('كل الصور تحتاج موافقة الإدارة', 'Every submission needs staff approval', 'Jede Einreichung braucht Freigabe'))
      + amSw('fnstats.checkEpicName', fc.checkEpicName !== false, L('مقارنة الاسم بالحساب المربوط', 'Compare name with linked account', 'Namen mit verknüpftem Konto vergleichen'))
      + aiRow(L('صور لكل عضو باليوم', 'Submissions per member / day', 'Einreichungen pro Mitglied / Tag'), amNum('fnstats.userDaily', fc.userDaily ?? 5, 1, 50))
      + aiRow(L('أي نتيجة تنحفظ للعضو', 'Which result is kept per member', 'Welches Ergebnis behalten wird'), amSel('fnstats.keep', fc.keep || 'best', [['best', L('أفضل نتيجة', 'Best score', 'Beste Punktzahl')], ['latest', L('آخر نتيجة معتمدة', 'Latest approved', 'Letzte freigegebene')]]))
      + amSw('fnstats.weekly', Boolean(fc.weekly), L('نشر أفضل 10 كل أحد الساعة 8 مساءً', 'Post top 10 every Sunday 8 PM', 'Top 10 jeden Sonntag 20 Uhr posten'))
      + aiRow(L('قناة النشر الأسبوعي', 'Weekly post channel', 'Kanal für Wochenpost'), '<select data-am="fnstats.weeklyChannel">' + fwOpts + '</select>')
      + '<p class="small muted">' + esc(L('في الترتيب', 'Ranked', 'Gewertet')) + ': ' + num(fd.counted || 0) + ' • ' + esc(L('بانتظار الإدارة', 'Pending review', 'Offen')) + ': ' + num(fd.pending || 0) + (fc.panelMessageId ? ' • ' + esc(L('لوحة الترتيب منشورة', 'Leaderboard panel posted', 'Rangliste gepostet')) : '') + '</p>'
      + '<h4 style="margin:12px 0 6px">🏆 ' + esc(L('الترتيب', 'Leaderboard', 'Rangliste')) + '</h4>'
      + '<div class="row" style="margin-bottom:8px"><label class="small">' + esc(L('فلتر الوضع', 'Mode filter', 'Modusfilter')) + '</label> <select id="fsModeFilter"><option value="all">' + esc(L('كل الأوضاع', 'All modes', 'Alle Modi')) + '</option>' + Object.entries(FS_MODES).filter(([k]) => k !== 'unknown').map(([k, v]) => '<option value="' + k + '">' + esc(v) + '</option>').join('') + '</select></div>'
      + (fBoard ? '<div class="table-wrap"><table><thead><tr><th>#</th><th>' + esc(L('اللاعب', 'Player', 'Spieler')) + '</th><th>' + esc(L('الوضع', 'Mode', 'Modus')) + '</th><th>' + esc(L('التقييم', 'Score', 'Punkte')) + '</th><th>' + esc(L('فوز', 'Wins', 'Siege')) + '</th><th>' + esc(L('ماتشات', 'Matches', 'Matches')) + '</th><th>' + esc(L('معدل', 'Avg', 'Ø')) + '</th><th></th></tr></thead><tbody>' + fBoard + '</tbody></table></div>' : '<div class="empty">' + esc(L('ما في إحصائيات معتمدة للحين', 'No approved stats yet', 'Noch keine freigegebenen Statistiken')) + '</div>')
      + (fPend ? '<h4 style="margin:12px 0 6px">⏳ ' + esc(L('بانتظار مراجعة الإدارة (الموافقة من أزرار ديسكورد)', 'Waiting for staff (approve with the Discord buttons)', 'Wartet auf das Team')) + '</h4><div class="table-wrap"><table><thead><tr><th>#</th><th>' + esc(L('اللاعب', 'Player', 'Spieler')) + '</th><th>' + esc(L('الوضع', 'Mode', 'Modus')) + '</th><th>' + esc(L('التقييم', 'Score', 'Punkte')) + '</th><th>' + esc(L('فوز', 'Wins', 'Siege')) + '</th><th>' + esc(L('ماتشات', 'Matches', 'Matches')) + '</th><th>' + esc(L('معدل', 'Avg', 'Ø')) + '</th><th>' + esc(L('السبب', 'Reason', 'Grund')) + '</th><th></th></tr></thead><tbody>' + fPend + '</tbody></table></div>' : ''));
    const save = '<div class="row" style="position:sticky;bottom:12px;z-index:5;justify-content:flex-end;margin-top:18px"><button class="btn btn-primary" type="button" id="amSave">💾 ' + esc(L('حفظ إعدادات الذكاء', 'Save AI settings', 'KI-Einstellungen speichern')) + '</button></div>';
    return '<div data-no-tr>' + head + '<div class="grid g2" style="margin-top:18px;align-items:start"><div>' + power + assistant + mediaCard + '</div><div>' + moderation + rankCard + fnstatsCard + '</div></div>' + tester + cases + exc + save + '</div>';
  };
  function amCollect() {
    const out = {};
    $$('[data-am]').forEach((el) => {
      const v = el.type === 'checkbox' ? el.checked : el.dataset.multi ? [...el.selectedOptions].map((o) => o.value) : el.dataset.list ? el.value.split('\n').map((x) => x.trim()).filter(Boolean) : el.dataset.num ? Number(el.value) : el.value;
      const keys = el.dataset.am.split('.'); let o = out;
      keys.slice(0, -1).forEach((k) => { o[k] = o[k] || {}; o = o[k]; });
      o[keys.at(-1)] = v;
    });
    ['assistant.channelId', 'assistant.model', 'moderation.reportChannel', 'rank.staffChannel', 'fnstats.staffChannel', 'fnstats.weeklyChannel', 'fnstats.panelChannelId', 'moderation.model', 'media.visionModel', 'media.imageModel'].forEach((p) => { const [a, b] = p.split('.'); if (out[a] && out[a][b] === '') out[a][b] = null; });
    return out;
  }
  root.addEventListener('click', async (e) => {
    if (S.page !== 'aimod' || S.view !== 'guild') return;
    const tg = e.target.closest('button'); if (!tg) return;
    const base = '/api/guilds/' + S.gid + '/ai';
    const busy = async (fn) => { tg.disabled = true; try { await fn(); } catch (err) { toast('❌ ' + err.message, 'bad'); } finally { tg.disabled = false; } };
    if (tg.id === 'amSave') return busy(async () => { await api(base + '/mod/config', { method: 'PUT', body: amCollect() }); toast('✅ ' + L('تم الحفظ — يطبّق فوراً بدون إعادة تشغيل', 'Saved — applies instantly, no restart', 'Gespeichert – sofort aktiv')); renderPage(true); });
    if (tg.id === 'amDrawCheck') return busy(async () => { await api(base + '/media/check', { method: 'POST', body: {} }); renderPage(true); });
    if (tg.dataset.fsRm) return busy(async () => { if (!confirm(L('تشيل هذا الإدخال من الترتيب؟', 'Remove this entry from the leaderboard?', 'Eintrag entfernen?'))) return; await api(base + '/fnstats/' + tg.dataset.fsRm + '/remove', { method: 'POST', body: {} }); renderPage(true); });
    if (tg.dataset.amEx) return busy(async () => { await api(base + '/mod/exceptions/' + tg.dataset.amEx, { method: 'DELETE' }); renderPage(true); });
    if (tg.id === 'amTest') return busy(async () => {
      const text = $('#amTestText').value.trim(); if (!text) return; const out = $('#amTestOut'); out.textContent = '…';
      const r = await api(base + '/mod/test', { method: 'POST', body: { text, ai: $('#amTestAi').checked } });
      const v = r.verdict;
      out.innerHTML = '<div>' + esc(L('الفلتر المحلي', 'Local filter', 'Lokaler Filter')) + ': <b>' + r.pre.score + '</b> ' + (r.pre.suspicious ? '<span class="badge warn">' + esc(L('مشبوه', 'suspicious', 'verdächtig')) + '</span>' : '<span class="badge ok">' + esc(L('نظيف', 'clean', 'sauber')) + '</span>') + (r.pre.terms.length ? ' <span class="muted">(' + esc(r.pre.terms.join('، ')) + ')</span>' : '') + '</div>'
        + (v ? '<div style="margin-top:6px">Gemini (<span dir="ltr">' + esc(v.model) + '</span>): ' + (v.violation ? '<span class="badge bad">' + esc(Ln(AM_CAT[v.category] || [v.category, v.category])) + '</span>' : '<span class="badge ok">' + esc(L('مو مخالفة', 'not a violation', 'kein Verstoß')) + '</span>') + ' · ' + Math.round(v.confidence * 100) + '% · ' + esc(v.severity) + '<br><span class="muted">' + esc(v.reason_ar || '') + '</span></div>' : r.error ? '<div class="muted" dir="ltr">' + esc(r.error) + '</div>' : '')
        + '<div style="margin-top:6px">' + esc(L('القرار', 'Decision', 'Entscheidung')) + ': <b>' + esc(Ln(AM_ACTION[r.decision.level] || [r.decision.level, r.decision.level])) + '</b></div>';
    });
  });

  P.leveling = async () => {
    const lr = (await api(`/api/guilds/${S.gid}/level-roles`)).levelRoles;
    const d = S.meta.defaults.xp;
    return `<div class="grid g2">${card('⭐ إعدادات المستويات', F('toggle', 'leveling.enabled', 'تفعيل نظام المستويات') + F('toggle', 'leveling.announce', 'الإعلان عند رفع المستوى') + F('toggle', 'leveling.card', '🖼️ بطاقة LEVEL UP مصممة (صورة العضو والمستوى القديم والجديد وشريط XP)') + F('select', 'leveling.destination', 'مكان إعلان الترقية', { options: [['auto', 'تلقائي: قناة الإعلانات أو قناة LEVEL UP بالاسم'], ['same', 'نفس القناة'], ['dm', 'رسالة خاصة للعضو']], help: 'عند غياب القناة يُرسل في نفس القناة ثم خاص، بدون صمت' }) + F('channel', 'channels.levelUp', 'قناة إعلانات LEVEL UP', { help: 'فارغ = اكتشاف قناة LEVEL UP بالاسم، وإلا نفس القناة' }) + F('toggle', 'leveling.stackRoles', 'الاحتفاظ برتب المستويات السابقة') + F('channels', 'leveling.noXpChannels', 'قنوات بدون XP'))}
      ${card('⚡ معدلات XP', `<p class="muted small">فارغ = القيمة الافتراضية.</p>` + F('num', 'rates.xpMin', 'أقل XP لكل رسالة', { min: 0, max: 1000, placeholder: d.min }) + F('num', 'rates.xpMax', 'أعلى XP لكل رسالة', { min: 0, max: 1000, placeholder: d.max }) + F('num', 'rates.xpCooldown', 'كولداون XP (ثوانٍ)', { min: 0, max: 3600, placeholder: d.cooldownSeconds }) + F('num', 'rates.voicePerMinute', 'XP لكل دقيقة صوتية', { min: 0, max: 100, placeholder: d.voicePerMinute }))}</div>
      ${card('🎭 رتب المستويات', `<div class="row" style="margin-bottom:12px"><input type="number" id="lrLevel" class="num-sm" min="1" max="500" placeholder="المستوى" inputmode="numeric"><select id="lrRole" style="max-width:260px"><option value="">اختر الرتبة…</option>${roleOptions(null)}</select><button class="btn btn-primary btn-sm" id="lrAdd">➕ إضافة</button></div>
        ${lr.length ? `<div class="table-wrap"><table><thead><tr><th>المستوى</th><th>الرتبة</th><th></th></tr></thead><tbody>${lr.map((r) => `<tr><td><b>${r.level}</b></td><td><span class="chip"><i class="dot" style="background:${roleColor(r.role_id)}"></i>${esc(roleName(r.role_id))}</span></td><td><button class="btn btn-sm btn-danger" data-lr-del="${r.level}">حذف</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد رتب مستويات</div>'}`)}`;
  };
  root.addEventListener('click', async (e) => {
    const t = e.target;
    try {
      if (t.id === 'lrAdd') { await api(`/api/guilds/${S.gid}/level-roles`, { method: 'POST', body: { level: Number($('#lrLevel').value), roleId: $('#lrRole').value } }); toast('✅ تمت الإضافة'); renderPage(true); }
      const d = t.closest('[data-lr-del]'); if (d) { await api(`/api/guilds/${S.gid}/level-roles/${d.dataset.lrDel}`, { method: 'DELETE' }); toast('🗑️ تم الحذف'); renderPage(true); }
    } catch (err) { toast(`❌ ${err.message}`, 'bad'); }
  });

  const TYPE_LABEL = { role: '🎭 رتبة', color: '🎨 لون اسم', xpboost: '⚡ مضاعف XP', vip: '💎 VIP', custom: '📦 مخصص' };
  P.economy = async () => {
    const items = (await api(`/api/guilds/${S.gid}/shop`)).items; S.cache.shop = items;
    const e = S.meta.defaults.economy;
    return `<div class="grid g2">${card('🪙 الاقتصاد', F('toggle', 'economy.enabled', 'تفعيل الاقتصاد والمتجر') + F('num', 'rates.messageCoins', 'عملات لكل رسالة', { min: 0, max: 1000, placeholder: e.messageCoins }))}
      ${card('🎁 المكافآت', '<p class="muted small">فارغ = القيمة الافتراضية.</p>' + F('num', 'rates.daily', 'المكافأة اليومية', { min: 0, max: 1e6, placeholder: e.dailyAmount }) + F('num', 'rates.streakBonus', 'إضافة لكل يوم متتالي', { min: 0, max: 1e5, placeholder: e.dailyStreakBonus }) + F('num', 'rates.streakMax', 'أقصى أيام للسلسلة', { min: 0, max: 365, placeholder: e.dailyStreakMax }) + F('num', 'rates.weekly', 'المكافأة الأسبوعية', { min: 0, max: 1e7, placeholder: e.weeklyAmount }) + F('num', 'rates.monthly', 'المكافأة الشهرية', { min: 0, max: 1e8, placeholder: e.monthlyAmount }))}
      ${card('🌐 الدليل والمعارك والسمعة', F('toggle', 'probot.directoryEnabled', 'دليل السيرفرات والرفع والتصويت') + F('num', 'probot.voteReward', 'مكافأة التصويت 🪙', { min: 0, max: 100000 }) + F('num', 'probot.bumpCooldownHours', 'انتظار الرفع (ساعات)', { min: 1, max: 48 }) + F('toggle', 'probot.battlesEnabled', 'معارك البطاقات') + F('num', 'probot.packPrice', 'سعر حزمة البطاقة 🪙', { min: 0, max: 1000000 }) + F('num', 'probot.battlePrize', 'جائزة الفائز بالمعركة 🪙', { min: 0, max: 100000 }) + F('toggle', 'probot.passEnabled', 'التصريح الموسمي') + F('toggle', 'probot.repEnabled', 'السمعة والهدايا والخلفيات') + F('num', 'probot.repDailyLimit', 'نقاط سمعة يوميًا لكل عضو', { min: 1, max: 50 }) + F('toggle', 'probot.tagsEnabled', 'مكتبة الوسوم') + F('num', 'probot.tagsMax', 'أقصى عدد وسوم', { min: 1, max: 5000 }))}</div>
      ${card('🛒 المتجر', `<div class="row" style="margin-bottom:12px"><button class="btn btn-primary" data-shop-edit="new">➕ عنصر جديد</button></div>${items.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>العنصر</th><th>النوع</th><th>السعر</th><th>المدة</th><th>المخزون</th><th></th></tr></thead><tbody>${items.map((i) => `<tr><td>${i.id}</td><td><b>${esc(i.name)}</b><div class="dim small">${esc(i.description || '')}</div></td><td>${TYPE_LABEL[i.type] || esc(i.type)}${i.type === 'role' && i.role_id ? `<div class="small muted">${esc(roleName(i.role_id))}</div>` : ''}${i.type === 'color' && i.color ? ` <i class="dot" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#${esc(i.color)}"></i>` : ''}</td><td>${num(i.price)} 🪙</td><td>${i.duration_days ? `${i.duration_days} يوم` : '∞'}</td><td>${i.stock ?? '∞'}</td><td class="row"><button class="btn btn-sm" data-shop-edit="${i.id}">✏️</button><button class="btn btn-sm btn-danger" data-shop-del="${i.id}">🗑️</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">المتجر فارغ</div>'}`)}`;
  };
  function shopModal(item) {
    const i = item || { type: 'role', price: 1000 };
    const tierOpts = Object.keys(S.meta.defaults.vipTiers).map((k) => `<option value="${k}"${(i.data?.tier || (typeof i.data === 'string' ? JSON.parse(i.data || '{}').tier : '')) === k ? ' selected' : ''}>${k}</option>`).join('');
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="card modal"><div class="card-title">${item ? '✏️ تعديل عنصر' : '➕ عنصر جديد'}</div>
      <div class="field stack"><div class="lbl">الاسم</div><input type="text" id="si_name" maxlength="60" value="${esc(i.name || '')}"></div>
      <div class="field stack"><div class="lbl">الوصف</div><input type="text" id="si_desc" maxlength="200" value="${esc(i.description || '')}"></div>
      <div class="field"><div class="lbl">النوع</div><div class="ctl"><select id="si_type">${S.meta.shopTypes.map((t) => `<option value="${t}"${t === i.type ? ' selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select></div></div>
      <div class="field" data-for-type="role"><div class="lbl">الرتبة</div><div class="ctl"><select id="si_role"><option value="">—</option>${roleOptions(i.role_id)}</select></div></div>
      <div class="field" data-for-type="color"><div class="lbl">اللون</div><div class="ctl"><input type="text" id="si_color" dir="ltr" placeholder="ff0055" maxlength="7" value="${esc(i.color || '')}"></div></div>
      <div class="field" data-for-type="vip"><div class="lbl">مستوى VIP</div><div class="ctl"><select id="si_tier">${tierOpts}</select></div></div>
      <div class="field"><div class="lbl">السعر 🪙</div><div class="ctl"><input type="number" id="si_price" min="0" inputmode="numeric" value="${i.price ?? ''}"></div></div>
      <div class="field"><div><div class="lbl">المدة (أيام)</div><div class="help">فارغ = دائم</div></div><div class="ctl"><input type="number" id="si_days" min="1" inputmode="numeric" value="${i.duration_days ?? ''}"></div></div>
      <div class="field"><div><div class="lbl">المخزون</div><div class="help">فارغ = غير محدود</div></div><div class="ctl"><input type="number" id="si_stock" min="0" inputmode="numeric" value="${i.stock ?? ''}"></div></div>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn btn-ghost" id="si_cancel">إلغاء</button><button class="btn btn-primary" id="si_save">💾 حفظ</button></div></div>`;
    document.body.appendChild(bg); I18N.translateDom(bg);
    const sync = () => $$('[data-for-type]', bg).forEach((el) => { el.style.display = el.dataset.forType === $('#si_type', bg).value ? '' : 'none'; });
    sync(); $('#si_type', bg).addEventListener('change', sync);
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.id === 'si_cancel') bg.remove(); });
    $('#si_save', bg).addEventListener('click', async () => {
      const n = (id) => { const v = $(id, bg).value; return v === '' ? null : Number(v); };
      const body = { name: $('#si_name', bg).value, description: $('#si_desc', bg).value || null, type: $('#si_type', bg).value, roleId: $('#si_role', bg).value || null, color: $('#si_color', bg).value, tier: $('#si_tier', bg).value, price: n('#si_price'), durationDays: n('#si_days'), stock: n('#si_stock') };
      try { await api(`/api/guilds/${S.gid}/shop${item ? `/${item.id}` : ''}`, { method: item ? 'PUT' : 'POST', body }); bg.remove(); toast('✅ تم الحفظ'); renderPage(true); } catch (err) { toast(`❌ ${err.message}`, 'bad'); }
    });
  }
  root.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-shop-edit]'); const del = e.target.closest('[data-shop-del]');
    if (ed) { const id = ed.dataset.shopEdit; const it = id === 'new' ? null : S.cache.shop.find((x) => String(x.id) === id); if (it && typeof it.data === 'string') it.data = JSON.parse(it.data || '{}'); shopModal(it); }
    if (del && await confirmDlg('حذف هذا العنصر من المتجر؟')) { try { await api(`/api/guilds/${S.gid}/shop/${del.dataset.shopDel}`, { method: 'DELETE' }); toast('🗑️ تم الحذف'); renderPage(true); } catch (err) { toast(`❌ ${err.message}`, 'bad'); } }
  });

  P.vip = () => {
    const tiers = S.meta.defaults.vipTiers;
    const cols = [['price', 'السعر 🪙'], ['days', 'المدة (أيام)'], ['earnLevel', 'يُكتسب عند مستوى'], ['xpMultiplier', 'مضاعف XP'], ['dailyBonus', 'إضافة يومية']];
    return card('💎 رتبة VIP', F('role', 'roles.vip', 'رتبة VIP في السيرفر', { help: 'تُعطى لكل من يملك VIP' }))
      + `<div class="grid g3" style="margin-top:16px">${Object.entries(tiers).map(([k, t]) => card(`${t.emoji} ${k.toUpperCase()}`, cols.map(([f, l]) => F('num', `vipTiers.${k}.${f}`, l, { min: f === 'xpMultiplier' ? 1 : 0, max: f === 'xpMultiplier' ? 10 : 1e7, step: f === 'xpMultiplier' ? 0.05 : 1, placeholder: t[f] })).join(''))).join('')}</div>
      <p class="muted small" style="margin-top:10px">الحقول الفارغة تستخدم القيم الافتراضية (الظاهرة باهتة). الأعضاء يشترون VIP بـ <code>/vip buy</code> أو يكتسبونه بالمستوى.</p>`;
  };

  P.news = () => card('🔴 تنبيهات البث المباشر (YouTube / Twitch)', F('toggle', 'streams.enabled', 'تفعيل تنبيهات البث والفيديوهات الجديدة') + F('channel', 'channels.streams', 'قناة التنبيهات') + F('role', 'streams.pingRole', 'رتبة المنشن (اختياري)')
    + '<div class="notice" style="margin-top:12px">أضف صناع المحتوى من ديسكورد: <code>/streams add</code>. YouTube يعمل مجاناً عبر RSS، و Twitch يحتاج TWITCH_CLIENT_ID و TWITCH_CLIENT_SECRET. TikTok غير مدعوم (لا يوجد API رسمي).</div>') + card('📰 الأخبار والتحديثات التلقائية', F('toggle', 'news.enabled', 'تفعيل النشر التلقائي') + F('channel', 'channels.news', 'قناة الأخبار') + F('channel', 'channels.updates', 'قناة التحديثات (نسخ اللعبة)', { help: 'فارغ = قناة الأخبار' }) + F('role', 'news.pingRole', 'منشن رتبة عند النشر')
    + S.meta.games.map((g) => F('toggle', `news.games.${g.id}`, `${g.emoji} أخبار ${g.name}`)).join(''))
    + `<div class="notice" style="margin-top:16px">🪂 فورت نايت: أخبار ونسخ التحديث عبر fortnite-api.com${S.meta.fortniteStats ? ' • إحصائيات اللاعبين مفعّلة ✅' : ''}<br>🚗 GTA • 🔥 Free Fire: أخبار عبر RSS. يمكنك فحص المصادر يدوياً بـ <code>/news check</code>.</div>`;

  P.activities = async () => {
    const a = await api(`/api/guilds/${S.gid}/activities`);
    const ST = { registration: ['ok', 'التسجيل مفتوح'], running: ['warn', 'جارية'], finished: ['', 'انتهت'], cancelled: ['bad', 'ملغاة'], scheduled: ['', 'مجدولة'], open: ['ok', 'مفتوحة'], closed: ['', 'مغلقة'] };
    const st = (s) => { const [c, l] = ST[s] || ['', s]; return `<span class="badge ${c}">${esc(l)}</span>`; };
    const tbl = (head, rows) => (rows.length ? `<div class="table-wrap"><table><thead><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<div class="empty">لا يوجد</div>');
    return `<div class="notice">تُدار من ديسكورد بالأوامر (/tournament، /giveaway، /poll، /event). هنا عرض مباشر للحالة.</div>`
      + card('🏆 البطولات', tbl(['#', 'الاسم', 'اللعبة', 'اللاعبون', 'الحالة'], a.tournaments.map((t) => `<tr><td>${t.id}</td><td><b>${esc(t.name)}</b>${t.prize ? `<div class="small muted">🎁 ${esc(t.prize)}</div>` : ''}</td><td>${esc(t.game)}</td><td>${t.players}/${t.max_players}</td><td>${st(t.status)}</td></tr>`)))
      + `<div class="grid g2">${card('🎁 السحوبات', tbl(['الجائزة', 'المشاركون', 'ينتهي', 'الحالة'], a.giveaways.map((g) => `<tr><td><b>${esc(g.prize)}</b><div class="small muted">${g.winners} فائز</div></td><td>${g.entries}</td><td class="small">${fmtDate(g.ends_at)}</td><td>${g.ended ? '<span class="badge">انتهى</span>' : '<span class="badge ok">نشط</span>'}</td></tr>`)))}
      ${card('📊 الاقتراعات', tbl(['السؤال', 'المصوتون', 'الحالة'], a.polls.map((p) => `<tr><td><b>${esc(p.question)}</b><div class="small muted">${p.options.map((o, i) => `${esc(o)} (${(p.tally.find((x) => x.option_idx === i) || {}).c || 0})`).join(' • ')}</div></td><td>${p.voters}</td><td>${p.ended ? '<span class="badge">انتهى</span>' : '<span class="badge ok">نشط</span>'}</td></tr>`)))}</div>`
      + `<div class="grid g2">${card('📅 الفعاليات', tbl(['الفعالية', 'الموعد', 'المشاركون', 'الحالة'], a.events.map((e) => `<tr><td><b>${esc(e.name)}</b>${e.game ? `<div class="small muted">${esc(e.game)}</div>` : ''}</td><td class="small">${fmtDate(e.starts_at)}</td><td>${e.participants}</td><td>${st(e.status)}</td></tr>`)))}
      ${card('🏰 الكلانات', tbl(['الكلان', 'النقاط', 'فوز/خسارة'], a.clans.map((c) => `<tr><td><b>[${esc(c.tag)}] ${esc(c.name)}</b></td><td>${num(c.points)}</td><td>${c.wins}/${c.losses}</td></tr>`)))}</div>`;
  };

  P.messages = async () => {
    const msgs = await messagesList();
    const groups = [...new Set(msgs.map((m) => m.key.split('.')[0]))];
    S.cache.msgFilter = S.cache.msgFilter || { q: '', group: 'welcome', customOnly: false };
    const f = S.cache.msgFilter;
    return `<div class="notice">خصّص أي رد من ردود البوت. استخدم المتغيرات بين أقواس مثل <code>{user}</code> — تظهر الافتراضية تحت كل نص.</div>
      <div class="card"><div class="row"><input type="text" id="msgQ" placeholder="🔎 ابحث في المفاتيح أو النصوص…" value="${esc(f.q)}" style="flex:1;min-width:200px"><select id="msgGroup" style="max-width:200px"><option value="">كل الأقسام</option>${groups.map((g) => `<option${g === f.group ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select><label class="row small"><input type="checkbox" id="msgCustom"${f.customOnly ? ' checked' : ''}> المخصصة فقط</label></div></div>
      <div id="msgList" style="margin-top:16px"></div>`;
  };
  function renderMsgList() {
    const el = $('#msgList'); if (!el) return;
    const f = S.cache.msgFilter; const q = f.q.toLowerCase();
    const list = S.cache.messages.filter((m) => (!f.group || m.key.startsWith(`${f.group}.`)) && (!f.customOnly || m.custom != null) && (!q || m.key.toLowerCase().includes(q) || String(msgVal(m)).toLowerCase().includes(q)));
    const shown = list.slice(0, 40);
    el.innerHTML = shown.map((m) => `<div class="msg-item${m.custom != null ? ' custom' : ''}"><div class="row" style="justify-content:space-between"><span class="k">${esc(m.key)}</span>${m.custom != null ? '<span class="badge ok">مخصص</span>' : ''}</div>
      <textarea rows="2" data-msg="${esc(m.key)}" style="margin-top:6px;min-height:60px">${esc(msgVal(m))}</textarea><div class="small muted pv" style="margin:6px 0">${md(msgVal(m), previewVars())}</div>
      <div class="row"><button class="btn btn-sm btn-primary" data-msg-save="${esc(m.key)}">💾 حفظ</button>${m.custom != null ? `<button class="btn btn-sm btn-ghost" data-msg-reset="${esc(m.key)}">↩️ الافتراضي</button>` : ''}</div></div>`).join('')
      + (list.length > 40 ? `<div class="empty">يظهر 40 من ${list.length} — استخدم البحث للتصفية</div>` : '') + (list.length ? '' : '<div class="empty">لا نتائج</div>'); I18N.translateDom(el);
  }
  root.addEventListener('input', (e) => { if (e.target.id === 'msgQ') { S.cache.msgFilter.q = e.target.value; renderMsgList(); } });
  root.addEventListener('change', (e) => { if (e.target.id === 'fsModeFilter') { const v = e.target.value; document.querySelectorAll('tr[data-fs-mode]').forEach((tr) => { tr.style.display = v === 'all' || tr.dataset.fsMode === v ? '' : 'none'; }); } });
  root.addEventListener('change', (e) => { if (e.target.id === 'msgGroup') { S.cache.msgFilter.group = e.target.value; renderMsgList(); } if (e.target.id === 'msgCustom') { S.cache.msgFilter.customOnly = e.target.checked; renderMsgList(); } });

  // ------------------------------------------------------------------ shell / routing
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const modKey = isMac ? '⌘' : 'Ctrl';
  const skeleton = () => `<div class="skel" aria-busy="true" aria-label="${esc(t('m.loading'))}"><div class="row" style="gap:16px;flex-wrap:nowrap"><div class="sk" style="width:48px;height:48px;border-radius:15px;flex:none"></div><div style="flex:1;display:grid;gap:8px"><div class="sk" style="height:22px;width:40%;border-radius:8px"></div><div class="sk" style="height:14px;width:65%;border-radius:8px"></div></div></div><div class="grid g4">${'<div class="sk" style="height:96px"></div>'.repeat(4)}</div><div class="grid g2"><div class="sk" style="height:240px"></div><div class="sk" style="height:240px"></div></div></div>`;
  const avatarUrl = (u) => (u?.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : null);
  const displayName = (u) => u?.globalName || u?.username || '';
  function hideSplash() { const s = $('#splash'); if (s && !s.classList.contains('gone')) { s.classList.add('gone'); setTimeout(() => s.setAttribute('hidden', ''), 400); } }
  function showSplash(text) { const s = $('#splash'); if (!s) return; s.removeAttribute('hidden'); $('.splash-sub', s).textContent = text || ''; requestAnimationFrame(() => s.classList.remove('gone')); }
  const stateCard = (ico, title, desc, actions = '', extra = '') => `<div class="card state-card page-enter">${extra}<div class="state-ico">${icon(ico)}</div><h2>${esc(title)}</h2><p>${esc(desc)}</p><div class="row">${actions}</div></div>`;
  const loginHref = (next) => `/auth/login?next=${encodeURIComponent(next || `/${location.hash && !/signed-out/.test(location.hash) ? location.hash : ''}`)}`;

  function ensureShell() {
    if ($('#content')) return;
    document.body.classList.add('side-ready');
    root.innerHTML = `<div class="app-shell"><aside class="sidebar" id="sidebar" aria-label="Sidebar"></aside><div class="scrim" id="scrim"></div>
      <div class="main"><header class="topbar" id="topbar"></header><main class="content" id="content" tabindex="-1"></main></div></div>`;
    $('#scrim').addEventListener('click', closeNav);
    enableSwipe($('#sidebar'));
    renderSidebar(); renderTopbar();
  }
  function closeNav() { document.body.classList.remove('nav-open'); unlockScroll(); }
  function leaveShell() { document.body.classList.remove('side-ready', 'nav-open'); }

  const HUB = [['profile', 'grid', 'Overview', '#/profile'], ['servers', 'server', 'Servers', '#/'], ['premium', 'gem', 'Premium', '#/profile/premium'], ['collection', 'star', 'Collection', '#/profile/collection'], ['shop', 'coins', 'Shop', '#/profile/shop'], ['wallet', 'database', 'Wallet', '#/profile/wallet'], ['community', 'users', 'Community', '#/profile/community']];
  function renderSidebar() {
    const sb = $('#sidebar'); if (!sb) return;
    const inGuild = Boolean(S.gid && S.dc);
    const u = S.me?.user;
    const link = (href, id, ic, label, badge = '') => `<a class="nav-link" href="${href}" data-nav="${id}" data-tip="${esc(label)}">${icon(ic)}<span class="lbl-t">${esc(label)}</span>${badge}</a>`;
    const sec = ([g, items]) => {
      const closed = (prefs.navClosed || []).includes(g);
      return `<div class="nav-sec${closed ? ' closed' : ''}" data-sec="${g}"><button class="nav-head" type="button" data-sec-toggle="${g}" aria-expanded="${!closed}"><span>${esc(t(`g.${g}`))}</span>${icon('chev', 'chev')}</button>
        <div class="nav-items"><div>${items.map(([id, ic]) => link(`#/g/${S.gid}/${id}`, id, ic, t(`p.${id}`))).join('')}</div></div></div>`;
    };
    const srvCount = (S.guilds || []).filter((g) => g.botIn).length;
    sb.innerHTML = `<a class="side-brand" href="#/profile" data-tip="NEXORA">${logo()}<span class="bt"><b>NEXORA</b><small>Bot Dashboard</small></span></a>
      <div class="side-scroll">
        <div class="side-user">${userAvatar({ ...u, avatar: avatarUrl(u), name: displayName(u) })}<div class="su-t"><b>${esc(displayName(u))}</b><small dir="ltr">@${esc(u?.username || '')}</small></div>${S.profile?.totals?.premium ? '<span class="pro-badge">PRO</span>' : ''}</div>
        <div class="nav-sec"><div class="nav-cap">PROFILE HUB</div><div class="nav-items"><div>${HUB.map(([id, ic, label, href]) => link(href, id, ic, label, id === 'servers' && srvCount ? `<span class="nav-count">${num(srvCount)}</span>` : '')).join('')}</div></div></div>
        <div class="nav-sec"><div class="nav-cap">ACCOUNT</div><div class="nav-items"><div>${link('#/settings', 'settings', 'settings', 'Settings')}${link('#/about', 'about', 'info', t('p.about'))}</div></div></div>
        ${inGuild ? `<div class="side-search">${icon('search')}<input type="search" id="navSearch" placeholder="${esc(t('nav.search'))}" aria-label="${esc(t('nav.search'))}"></div><div class="nav-none hidden" id="navNone">${esc(t('nav.none'))}</div><button class="guild-switch" type="button" id="guildSwitch" data-tip="${esc(S.dc.guild.name)}">${guildIcon(S.dc.guild)}<span class="gs-t"><b>${esc(S.dc.guild.name)}</b><small>${esc(t('s.switch'))}</small></span>${icon('chevUpDown')}</button>${NAV.map(sec).join('')}` : ''}
        <a class="side-premium" href="#/profile/premium"><span class="sp-ico">${icon('gem')}</span><b>NEXORA Premium</b><small>VIP وخلفيات وهدايا في سيرفراتك</small><span class="btn btn-white btn-block">اكتشف Premium</span></a>
      </div>
      <div class="side-foot"><div class="side-user-row">${userAvatar({ ...u, avatar: avatarUrl(u), name: displayName(u) })}<span class="lbl-t">${esc(displayName(u))}</span>
        <button class="icon-btn" type="button" id="sideLogout" data-tip="${esc(t('lo.btn'))}" aria-label="${esc(t('lo.btn'))}">${icon('logout')}</button></div>
        <button class="collapse-btn" type="button" id="collapseBtn" data-tip="${esc(t(prefs.sidebarCollapsed ? 'top.expand' : 'top.collapse'))}">${icon('panel')}<span>${esc(t('top.collapse'))}</span></button></div>`;
    markActive();
    const ns = $('#navSearch');
    if (ns) ns.addEventListener('input', () => {
      const q = norm(ns.value.trim());
      let any = false;
      $$('.nav-sec[data-sec]').forEach((secEl) => {
        let secAny = false;
        $$('.nav-link', secEl).forEach((a) => { const hit = !q || norm(a.textContent + ' ' + (t('d.' + a.dataset.nav) || '')).includes(q); a.classList.toggle('hidden', !hit); if (hit) { secAny = true; any = true; } });
        secEl.classList.toggle('hidden', !secAny);
        if (q && secAny) secEl.classList.remove('closed');
      });
      $('#navNone')?.classList.toggle('hidden', any);
    });
  }
  function markActive() {
    const cur = S.view === 'guild' ? S.page : S.view === 'settings' ? 'settings' : S.view === 'servers' ? 'servers' : S.view === 'about' ? 'about' : S.view === 'profile' ? (S.profilePage || 'profile') : '';
    $$('[data-nav]').forEach((a) => { const on = a.dataset.nav === cur; a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  }
  function renderTopbar() {
    const tb = $('#topbar'); if (!tb) return;
    const u = S.me?.user;
    tb.innerHTML = `<button class="icon-btn menu-btn" type="button" id="menuBtn" aria-label="${esc(t('top.menu'))}">${icon('menu')}</button>
      <nav class="crumbs" id="crumbs" aria-label="Breadcrumb"></nav>
      <div class="top-actions">
        <button class="search-trigger" type="button" id="searchBtn" aria-label="${esc(t('top.search'))}">${icon('search')}<span>${esc(t('top.search'))}…</span><kbd>${modKey} K</kbd></button>
        <button class="icon-btn" type="button" id="themeBtn" data-tip="${esc(t('q.toggleTheme'))}" aria-label="${esc(t('q.toggleTheme'))}">${icon(resolvedTheme() === 'dark' ? 'sun' : 'moon')}</button>
        <button class="icon-btn" type="button" id="bellBtn" data-tip="${esc(t('top.notifications'))}" aria-label="${esc(t('top.notifications'))}">${icon('bell')}<span class="dot-badge hidden" id="bellBadge"></span></button>
        <button class="profile-btn" type="button" id="profileBtn" aria-label="${esc(t('top.profile'))}" aria-haspopup="menu">${userAvatar({ ...u, avatar: avatarUrl(u), name: displayName(u) })}<span class="uname">${esc(displayName(u))}</span></button>
      </div>`;
    updateCrumbs(); updateBell();
  }
  function updateCrumbs() {
    const c = $('#crumbs'); if (!c) return;
    const sep = (last) => icon('chevR', `sep${last ? ' last' : ''}`);
    const parts = [`<a href="#/" aria-label="${esc(t('top.home'))}">${icon('home')}</a>`];
    if (S.view === 'guild' && S.dc) {
      parts.push(sep(), `<a class="gname-c" href="#/g/${S.gid}/overview">${esc(S.dc.guild.name)}</a>`, sep(), `<span class="grp">${esc(t(`g.${PAGE_GROUP[S.page]}`))}</span>`, sep(true), `<span class="cur" aria-current="page">${esc(t(`p.${S.page}`))}</span>`);
    } else if (S.view === 'settings') parts.push(sep(true), `<span class="cur">${esc(t('p.settings'))}</span>`);
    else if (S.view === 'servers') parts.push(sep(true), `<span class="cur">${esc(t('p.servers'))}</span>`);
    else if (S.view === 'about') parts.push(sep(true), `<span class="cur">${esc(t('p.about'))}</span>`);
    else if (S.view === 'profile') parts.push(sep(), `<a href="#/profile">Profile</a>`, sep(true), `<span class="cur">${esc(S.profilePage ? S.profilePage[0].toUpperCase() + S.profilePage.slice(1) : 'Overview')}</span>`);
    else if (S.view === 'notfound') parts.push(sep(true), `<span class="cur">404</span>`);
    c.innerHTML = parts.join('');
  }
  const setTitle = (s) => { document.title = s ? `${s} · NEXORA` : t('app.title'); };
  function enableSwipe(el) {
    let x0 = null;
    el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
      const rtl = document.documentElement.dir === 'rtl';
      if ((rtl && dx > 60) || (!rtl && dx < -60)) document.body.classList.remove('nav-open');
    }, { passive: true });
  }

  // ------------------------------------------------------------------ notifications
  const NT = { alerts: [], gid: null, at: 0, loading: false };
  const readSet = () => new Set(readJSON('nx.read', []));
  function updateBell() {
    const b = $('#bellBadge'); if (!b) return;
    const read = readSet(); const n = prefs.alerts ? NT.alerts.filter((a) => !read.has(a.id)).length : 0;
    b.textContent = n > 9 ? '9+' : String(n); b.classList.toggle('hidden', n === 0);
  }
  async function loadAlerts(force = false) {
    if (!S.gid || !prefs.alerts) { NT.alerts = []; updateBell(); return; }
    if (!force && NT.gid === S.gid && Date.now() - NT.at < 120_000) return;
    const gid = S.gid; NT.loading = true;
    try {
      const o = await api(`/api/guilds/${gid}/overview`);
      if (gid !== S.gid) return;
      const list = [];
      const off = (o.modules || []).filter((m) => !m.enabled).length;
      if (o.counts?.openReports) list.push({ id: `${gid}:r:${o.counts.openReports}`, k: 'bad', ic: 'alert', text: t('n.reports', { n: num(o.counts.openReports) }), href: `#/g/${gid}/moderation` });
      if (o.tickets?.open) list.push({ id: `${gid}:t:${o.tickets.open}`, k: 'warn', ic: 'ticket', text: t('n.tickets', { n: num(o.tickets.open) }), href: `#/g/${gid}/tickets` });
      if (off) list.push({ id: `${gid}:m:${off}`, k: 'info', ic: 'power', text: t('n.modulesOff', { n: num(off) }), href: `#/g/${gid}/systems` });
      NT.alerts = list; NT.gid = gid; NT.at = Date.now();
    } catch { /* keep previous */ } finally { NT.loading = false; updateBell(); }
  }
  const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? t('m.justNow') : m < 60 ? t('m.minAgo', { n: m }) : t('m.hAgo', { n: Math.round(m / 60) }); };
  function openNotifications(anchor) {
    const render = () => {
      const read = readSet(); const act = readJSON('nx.activity', []).slice(0, 8);
      const alerts = !prefs.alerts ? '' : !S.gid ? `<div class="np-item"><div class="ni">${icon('server')}</div><div class="nt muted">${esc(t('n.pickServer'))}</div></div>`
        : NT.loading && !NT.alerts.length ? `<div class="np-item"><div class="ni">${icon('refresh')}</div><div class="nt muted">${esc(t('n.loading'))}</div></div>`
        : NT.alerts.map((a) => `<a class="np-item ${a.k}${read.has(a.id) ? '' : ' unread'}" href="${a.href}" data-alert="${esc(a.id)}"><div class="ni">${icon(a.ic)}</div><div><div class="nt">${esc(a.text)}</div><div class="nm">${esc(S.dc?.guild.name || '')}</div></div></a>`).join('');
      const acts = act.map((a) => `<div class="np-item ${a.k === 'bad' ? 'bad' : 'ok'}"><div class="ni">${icon(a.k === 'bad' ? 'x' : 'check')}</div><div><div class="nt">${esc(a.m)}</div><div class="nm">${esc(ago(a.at))}</div></div></div>`).join('');
      const empty = !alerts.trim() && !acts ? `<div class="np-empty">${icon('bell')}<div>${esc(t('top.noNotif'))}</div></div>` : '';
      return `<div class="np-head"><b>${esc(t('top.notifications'))}</b><div class="row" style="gap:4px"><button class="btn btn-sm btn-ghost" type="button" id="npRead">${esc(t('top.markRead'))}</button></div></div>
        <div class="np-body">${alerts.trim() ? `<div class="np-sec">${esc(t('top.alerts'))}</div>${alerts}` : ''}${acts ? `<div class="np-sec">${esc(t('top.activity'))}</div>${acts}` : ''}${empty}</div>`;
    };
    const { pop, close } = popover(anchor, render(), 'notif-panel');
    const markAll = () => { writeJSON('nx.read', [...new Set([...readSet(), ...NT.alerts.map((a) => a.id)])].slice(-200)); updateBell(); };
    pop.addEventListener('click', (e) => {
      if (e.target.closest('#npRead')) { markAll(); pop.innerHTML = render(); return; }
      const a = e.target.closest('[data-alert]'); if (a) { writeJSON('nx.read', [...readSet(), a.dataset.alert].slice(-200)); updateBell(); close(); }
    });
    if (S.gid && prefs.alerts) loadAlerts().then(() => { if (pop.isConnected) pop.innerHTML = render(); });
  }
  function openProfileMenu(anchor) {
    const u = S.me?.user; if (!u) return;
    const { pop, close } = popover(anchor, `<div class="menu-user">${userAvatar({ ...u, avatar: avatarUrl(u), name: displayName(u) })}<div style="min-width:0"><b>${esc(displayName(u))}</b><small>${esc(u.username)} · <span dir="ltr">${esc(mask(u.id))}</span></small></div></div><div class="menu-sep"></div>
      <button class="menu-item" type="button" data-act="settings">${icon('settings')}${esc(t('p.settings'))}</button>
      <button class="menu-item" type="button" data-act="servers">${icon('server')}${esc(t('q.servers2'))}</button>
      <button class="menu-item" type="button" data-act="shortcuts">${icon('keyboard')}${esc(t('top.shortcuts'))}</button>
      ${S.installEvt ? `<button class="menu-item" type="button" data-act="install">${icon('download')}${esc(t('w.install'))}</button>` : ''}
      <div class="menu-sep"></div><button class="menu-item danger" type="button" data-act="logout">${icon('logout')}${esc(t('lo.btn'))}</button>`);
    pop.addEventListener('click', (e) => {
      const a = e.target.closest('[data-act]'); if (!a) return; close();
      ({ settings: () => { location.hash = '#/settings'; }, servers: () => { location.hash = '#/'; }, shortcuts: showShortcuts, install: promptInstall, logout })[a.dataset.act]();
    });
  }
  function showShortcuts() {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    const row = (k, d) => `<div><span>${esc(d)}</span><span>${k.map((x) => `<kbd>${x}</kbd>`).join(' ')}</span></div>`;
    bg.innerHTML = `<div class="card dlg" role="dialog" aria-modal="true"><div class="dlg-ico">${icon('keyboard')}</div><h3>${esc(t('k.title'))}</h3><div class="shortcuts" style="margin:14px 0 20px">
      ${row([modKey, 'K'], t('k.palette'))}${row(['/'], t('k.palette'))}${row([modKey, 'S'], t('k.save'))}${row([modKey, 'B'], t('k.sidebar'))}${row([modKey, '⇧', 'L'], t('k.theme'))}${row(['?'], t('k.help'))}${row(['Esc'], t('k.close'))}</div>
      <div class="row"><button class="btn btn-primary" type="button" data-close>${esc(t('c.close'))}</button></div></div>`;
    const close = pushOverlay(bg);
    bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
    document.body.appendChild(bg);
  }

  // ------------------------------------------------------------------ global search (command palette)
  const norm = (s) => String(s || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  function paletteItems() {
    const items = [];
    const enT = (k) => I18N.UI.en[k] || ''; const arT = (k) => I18N.UI.ar[k] || ''; const deT = (k) => I18N.UI.de[k] || '';
    if (S.gid && S.dc) NAV.forEach(([g, list]) => list.forEach(([id, ic]) => items.push({ sec: t('q.pages'), ic, label: t(`p.${id}`), hint: t(`g.${g}`), keys: [enT(`p.${id}`), arT(`p.${id}`), deT(`p.${id}`), t(`d.${id}`), id].join(' '), run: () => { location.hash = `#/g/${S.gid}/${id}`; } })));
    [['appearance', 'palette', 'st.appearance'], ['language', 'globe', 'st.language'], ['general', 'sliders', 'st.general'], ['account', 'user', 'st.account']].forEach(([id, ic, k]) =>
      items.push({ sec: t('p.settings'), ic, label: t(k), hint: t('p.settings'), keys: [enT(k), arT(k), deT(k), 'settings'].join(' '), run: () => { location.hash = `#/settings/${id}`; } }));
    if (S.gid) Object.values(S.fields || {}).forEach((f) => { if (f.label) items.push({ sec: t('q.fields'), ic: 'sliders', label: I18N.tr(String(f.label)), keys: String(f.label) + ' ' + f.path, run: () => focusField(f.path) }); });
    items.push({ sec: t('q.actions'), ic: resolvedTheme() === 'dark' ? 'sun' : 'moon', label: t('q.toggleTheme'), keys: 'theme dark light ثيم داكن فاتح dunkel hell', run: toggleTheme });
    Object.entries(I18N.LANGS).forEach(([code, l]) => items.push({ sec: t('q.actions'), ic: 'globe', label: t('q.lang', { name: l.name }), keys: `language لغة sprache ${code} ${l.name}`, run: () => setLanguage(code) }));
    HUB.forEach(([id, ic, label, href]) => items.push({ sec: t('q.pages'), ic, label, hint: 'Profile', keys: label + ' profile بروفايل', run: () => { location.hash = href; } }));
    items.push({ sec: t('q.actions'), ic: 'server', label: t('q.servers2'), keys: 'server servers سيرفر', run: () => { location.hash = '#/'; } });
    items.push({ sec: t('q.actions'), ic: 'keyboard', label: t('top.shortcuts'), keys: 'keyboard shortcuts اختصارات', run: showShortcuts });
    items.push({ sec: t('q.actions'), ic: 'logout', label: t('q.logout'), keys: 'logout sign out خروج abmelden', run: logout });
    (S.guilds || []).filter((g) => g.botIn).forEach((g) => items.push({ sec: t('q.servers'), ic: 'server', label: g.name, keys: g.name, run: () => { location.hash = `#/g/${g.id}/${prefs.defaultPage || 'overview'}`; } }));
    return items;
  }
  function openPalette() {
    if (!S.me?.authenticated) return;
    closeOverlays();
    if (!S.guilds) api('/api/guilds').then((r) => { S.guilds = r.guilds; }).catch(() => {});
    const bg = document.createElement('div'); bg.className = 'modal-bg palette-bg';
    bg.innerHTML = `<div class="card palette" role="dialog" aria-modal="true" aria-label="${esc(t('top.search'))}"><div class="pal-in">${icon('search')}<input type="search" id="palQ" placeholder="${esc(t('top.searchPh'))}" autocomplete="off" spellcheck="false" aria-controls="palList"><kbd>Esc</kbd></div><div class="pal-list" id="palList" role="listbox"></div><div class="pal-foot">${esc(t('q.hint'))}</div></div>`;
    const close = pushOverlay(bg);
    document.body.appendChild(bg);
    const input = $('#palQ', bg); const list = $('#palList', bg);
    let shown = []; let sel = 0;
    const draw = () => {
      const q = norm(input.value.trim()); const all = paletteItems();
      shown = q ? all.filter((it) => { const hay = norm(`${it.label} ${it.keys} ${it.hint || ''}`); return q.split(/\s+/).every((w) => hay.includes(w)); }).slice(0, 40) : all.filter((it) => it.sec !== t('q.fields')).slice(0, 40);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      if (!shown.length) { list.innerHTML = `<div class="pal-empty">${esc(t('q.none', { q: input.value.trim() }))}</div>`; return; }
      let last = ''; list.innerHTML = shown.map((it, i) => { const h = it.sec !== last ? `<div class="pal-sec">${esc(it.sec)}</div>` : ''; last = it.sec; return `${h}<div class="pal-item${i === sel ? ' on' : ''}" role="option" aria-selected="${i === sel}" data-i="${i}">${icon(it.ic)}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>`; }).join('');
      list.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' });
    };
    const run = (i) => { const it = shown[i]; if (!it) return; close(); it.run(); };
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    });
    list.addEventListener('click', (e) => { const it = e.target.closest('[data-i]'); if (it) run(Number(it.dataset.i)); });
    list.addEventListener('mousemove', (e) => { const it = e.target.closest('[data-i]'); if (it && Number(it.dataset.i) !== sel) { sel = Number(it.dataset.i); list.querySelectorAll('.pal-item').forEach((x) => x.classList.toggle('on', Number(x.dataset.i) === sel)); } });
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    draw(); setTimeout(() => input.focus(), 10);
  }
  function focusField(p) {
    const el = $(`[data-field="${CSS.escape(p)}"]`); if (!el) return;
    el.scrollIntoView({ behavior: prefs.reduceMotion ? 'auto' : 'smooth', block: 'center' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    el.querySelector('input,select,textarea')?.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ actions
  function toggleTheme() { setPrefs({ theme: resolvedTheme() === 'dark' ? 'light' : 'dark' }); renderTopbar(); if (S.view === 'settings') renderSettings(); }
  function setLanguage(code) {
    if (!I18N.LANGS[code]) return;
    setPrefs({ lang: code }); I18N.setLang(code);
    rerenderView(); toast(t('st.langSet'), 'info');
  }
  function localizeStatic() { $('#saveBar .msg span').textContent = t('sb.unsaved'); $('#discardBtn').textContent = t('sb.discard'); $('#saveBtn').textContent = t('sb.save'); $('#splash .splash-title').textContent = 'NEXORA'; }
  function rerenderView() {
    localizeStatic();
    if (S.view === 'welcome') return renderWelcome(S.welcomeOpts || {});
    if (S.view === 'signedout') return renderSignedOut();
    if (!$('#content')) return route();
    renderSidebar(); renderTopbar();
    if (S.view === 'guild') return renderPage(true);
    if (S.view === 'settings') return renderSettings();
    if (S.view === 'servers') return renderGuildList(true);
    if (S.view === 'about') return renderAbout();
    if (S.view === 'notfound') return renderNotFound();
    return undefined;
  }
  async function logout() {
    const ok = await confirmDlg(t('lo.confirmD'), { title: t('lo.confirmT'), ok: t('lo.btn'), raw: true });
    if (!ok) return;
    try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* session may already be gone */ }
    S.me = { ...(S.me || {}), authenticated: false, user: null, csrf: null }; S.gid = null; S.dc = null; S.guilds = null; S.draft = {}; NT.alerts = [];
    setSaveBar(false);
    location.hash = '#/signed-out';
  }
  function promptInstall() { const ev = S.installEvt; if (!ev) return; ev.prompt(); ev.userChoice?.finally(() => { S.installEvt = null; }); }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; });

  // ------------------------------------------------------------------ public screens
  function langPill() { return `<label class="lang-select">${icon('globe')}<select id="langSelect" aria-label="Language">${Object.entries(I18N.LANGS).map(([c, l]) => `<option value="${c}"${I18N.lang === c ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>`; }
  root.addEventListener('change', (e) => { if (e.target.id === 'langSelect') setLanguage(e.target.value); });
  function renderWelcome(opts = {}) {
    S.view = 'welcome'; S.welcomeOpts = opts; leaveShell(); closeOverlays(); setTitle('');
    const notConf = !S.me?.loginConfigured;
    const last = readJSON('nx.user', null);
    const cancelled = /login=cancelled/.test(location.hash);
    const feat = [['shield', 'w.f1'], ['star', 'w.f2'], ['trophy', 'w.f3'], ['radio', 'w.f4'], ['ticket', 'w.f5'], ['sparkle', 'w.f6']];
    const addBtn = S.me?.inviteUrl ? `<a class="btn btn-primary" href="${esc(S.me.inviteUrl)}" target="_blank" rel="noopener noreferrer">${icon('plus')}${esc(t('w.addBot'))}</a>` : '';
    const cta = notConf
      ? `<div class="card" style="max-width:520px"><h3>${icon('lock')} ${esc(t('w.notConf'))}</h3><p class="muted" style="margin:0">${esc(t('w.notConfD'))} <a href="/login-not-configured">${esc(t('w.details'))}</a></p></div>`
      : last && (opts.expired || !cancelled)
        ? `<div class="w-cta"><a class="btn btn-discord" data-login href="${loginHref()}">${last.avatar ? `<img class="avatar" src="${esc(last.avatar)}" alt="" style="width:26px;height:26px">` : DISCORD_SVG}${esc(t('w.continueAs', { name: last.name }))}</a>${addBtn}<button class="btn btn-ghost" type="button" id="otherAcct">${esc(t('w.otherAccount'))}</button></div>`
        : `<div class="w-cta"><a class="btn btn-discord" data-login href="${loginHref()}">${DISCORD_SVG}${esc(t('w.login'))}</a>${addBtn}${S.installEvt ? `<button class="btn btn-ghost" type="button" id="installBtn">${icon('download')}${esc(t('w.install'))}</button>` : ''}</div>`;
    root.innerHTML = `<div class="welcome">
      <header class="w-top"><div class="w-brand">${logo()}<span>NEXORA</span></div><div class="row" style="gap:8px">${langPill()}<button class="icon-btn" type="button" id="wTheme" aria-label="${esc(t('q.toggleTheme'))}">${icon(resolvedTheme() === 'dark' ? 'sun' : 'moon')}</button></div></header>
      <section class="w-hero page-enter">
        <div>
          <div class="w-badge"><i></i>${esc(t('w.badge'))}</div>
          <h1 class="w-title">${esc(t('w.title1'))}<br><span class="grad-text">${esc(t('w.title2'))}</span></h1>
          <p class="w-sub">${esc(t('w.sub'))}</p>
          ${Number.isFinite(S.me?.botGuilds) ? `<div class="w-stat">🥷 <b>${esc(String(S.me.botGuilds))}</b><span>${esc(t('w.serversCount', { n: S.me.botGuilds }))}</span></div>` : ''}
          ${cta}
          ${opts.expired ? `<div class="w-alert info">${esc(t('w.expired'))}</div>` : ''}
          ${cancelled ? `<div class="w-alert">${esc(t('w.cancelled'))}</div>` : ''}
          ${notConf ? '' : `<div class="w-note">${icon('lock')}<span>${esc(t('w.scopes'))}</span></div>`}
        </div>
        <div class="w-visual" aria-hidden="true"><div class="orb"></div><div class="ring"></div><div class="ring r2"></div><img class="w-avatar" src="/nexora-avatar.png?v=20261224-auditfix" alt="">
          <div class="float-card fc1"><span class="fi">${icon('shield')}</span>${esc(t('w.f1'))}</div>
          <div class="float-card fc2"><span class="fi">${icon('trophy')}</span>${esc(t('w.f3'))}</div>
          <div class="float-card fc3"><span class="fi">${icon('lock')}</span>${esc(t('w.secure'))}</div></div>
      </section>
      <section class="w-games" aria-label="Games"><span>🎮 Fortnite</span><span>🔥 Free Fire</span><span>🚗 GTA</span><span>🧱 Roblox</span><span>🤖 AI</span><span>🎙️ Voice AI</span></section>
      <section class="w-features">${feat.map(([ic, k]) => `<div class="card w-feature"><div class="fi">${icon(ic)}</div><b>${esc(t(k))}</b><span>${esc(t(`${k}d`))}</span></div>`).join('')}</section>
      <footer class="w-credit" style="text-align:center;padding:18px 12px 26px;opacity:.8;font-size:.9rem">👨‍💻 ${esc(t('w.designer'))} <b>Mustafa Elnour</b> · <a href="https://www.instagram.com/eln0ur_" target="_blank" rel="noopener noreferrer">Instagram</a> · <a href="https://www.tiktok.com/@eln0ur_1" target="_blank" rel="noopener noreferrer">TikTok</a> · <a href="https://discord.gg/Y7pGwCTAYA" target="_blank" rel="noopener noreferrer">${esc(t('w.support'))}</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer></div>`;
    $('#otherAcct')?.addEventListener('click', () => { localStorage.removeItem('nx.user'); renderWelcome({}); });
    $('#installBtn')?.addEventListener('click', promptInstall);
    $('#wTheme').addEventListener('click', () => { setPrefs({ theme: resolvedTheme() === 'dark' ? 'light' : 'dark' }); renderWelcome(opts); });
    hideSplash();
  }
  function renderSignedOut() {
    S.view = 'signedout'; leaveShell(); setTitle(t('p.signedout'));
    root.innerHTML = `<div class="center-page"><div class="card state-card page-enter">${logo()}<h2>${esc(t('lo.title'))}</h2><p>${esc(t('lo.desc'))}</p>
      <div class="row"><a class="btn btn-discord" data-login href="${loginHref('/')}">${DISCORD_SVG}${esc(t('lo.again'))}</a></div><div style="margin-top:18px">${langPill()}</div></div></div>`;
    hideSplash();
  }
  function renderNotFound() {
    S.view = 'notfound'; setTitle(t('p.notfound'));
    const html = `<div class="card state-card page-enter"><div class="big-404 grad-text">404</div><h2>${esc(t('e.nfT'))}</h2><p>${esc(t('e.nfD'))}</p><div class="row"><a class="btn btn-primary" href="#/">${icon('home')}${esc(t('e.home'))}</a></div></div>`;
    if (S.me?.authenticated) { ensureShell(); renderSidebar(); updateCrumbs(); $('#content').innerHTML = `<div class="center-page" style="min-height:60vh">${html}</div>`; }
    else { leaveShell(); root.innerHTML = `<div class="center-page">${html}</div>`; }
    hideSplash();
  }


  // ------------------------------------------------------------------ profile hub (ZMN-style, real NEXORA data)
  async function renderProfile(page = 'overview') {
    S.view = 'profile'; S.profilePage = page === 'overview' ? 'profile' : page; S.gid = S.gid; setTitle('Profile');
    ensureShell(); renderSidebar(); updateCrumbs();
    const content = $('#content');
    content.innerHTML = skeleton(); hideSplash();
    let prof = S.profile;
    try { prof = (await api('/api/me/profile')).profile; S.profile = prof; renderSidebar(); } catch (e) {
      content.innerHTML = `<div class="card error-card"><div class="state-ico">${icon('alert')}</div><h3>${esc(t('e.load'))}</h3><p class="muted">${esc(e.message)}</p></div>`; return;
    }
    const u = S.me.user; const T = prof.totals;
    const stat = (ico, v, l) => `<div class="card stat"><span class="ico">${icon(ico)}</span><span class="l">${l}</span><span class="v">${v}</span></div>`;
    const xpPct = T.xpNeeded ? Math.min(100, Math.round(T.xpCurrent / T.xpNeeded * 100)) : 0;
    const cover = `<section class="profile-cover"><div class="pc-banner"></div><div class="pc-body">${userAvatar({ ...u, avatar: avatarUrl(u), name: displayName(u) })}
      <div class="pc-t"><h1>${esc(displayName(u))} ${T.premium ? '<span class="pro-badge">PRO</span>' : ''}</h1><small dir="ltr">@${esc(u.username)}</small>
      ${prefs.bio ? `<p class="pc-bio">${esc(prefs.bio)}</p>` : ''}</div>
      <div class="pc-xp"><div class="row" style="justify-content:space-between"><b>Level ${num(T.level)}</b><span class="muted small">${num(T.xpCurrent)} / ${num(T.xpNeeded)} XP</span></div><div class="bar"><i style="width:${xpPct}%"></i></div></div></div></section>`;
    const perGuild = prof.guilds.length ? `<div class="grid g2">${prof.guilds.map((g) => `<div class="card guild-stat">${guildIcon({ id: g.guildId, icon: g.icon, name: g.name })}<div class="gs-t"><b>${esc(g.name)}</b><small>Level ${num(g.level)} · #${num(g.rankXp)} XP · ${num(g.coins)} 🪙 · ${num(g.rep)} rep${g.vipTier ? ' · ' + esc(g.vipTier) : ''}</small></div><a class="btn btn-sm" href="#/g/${g.guildId}/overview">فتح</a></div>`).join('')}</div>`
      : '<div class="card"><div class="empty">لسه مفيش نشاط مسجل ليك في أي سيرفر — اتكلم والعب في سيرفر فيه NEXORA وهيظهر هنا.</div></div>';
    let body = '';
    if (page === 'overview') {
      const maxA = Math.max(1, ...prof.activity.map((a) => a.messages || 0));
      body = `${cover}<div class="grid g4">${stat('star', num(T.xp), 'XP الكلي')}${stat('coins', num(T.coins), 'Points · النقاط')}${stat('trophy', num(T.wins), 'انتصارات')}${stat('gem', T.premium ? 'PRO' : '—', 'Premium')}</div>
      <h2 class="sec-h">Showcase</h2><div class="grid g3">${stat('star', num(T.backgrounds), 'خلفيات مملوكة')}${stat('trophy', num(T.cards), 'بطاقات Battles')}${stat('users', num(T.rep), 'سمعة Rep')}</div>
      <h2 class="sec-h">نشاط حديث</h2>${card('', prof.activity.length ? prof.activity.map((a) => `<div class="an-row"><span dir="ltr">${esc(a.day)}</span><div class="bar"><i style="width:${Math.round((a.messages || 0) / maxA * 100)}%"></i></div><b>${num(a.messages)} 💬 · ${num(a.voice_minutes)}د 🔊</b></div>`).join('') : '<div class="empty">لا نشاط في آخر 14 يوم</div>')}
      <h2 class="sec-h">سيرفراتك</h2>${perGuild}`;
    } else if (page === 'premium') {
      const vips = prof.guilds.filter((g) => g.vipTier);
      body = `<div class="premium-hero"><span class="pb-ico">${icon('gem')}</span><h1>NEXORA Premium</h1><p>حالة VIP الحالية في سيرفراتك — التفعيل من إدارة كل سيرفر أو من متجر السيرفر بالنقاط.</p></div>
      ${vips.length ? `<div class="grid g2">${vips.map((g) => `<div class="card"><b>${esc(g.name)}</b><div class="muted">${esc(g.vipTier)}${g.vipExpires ? ' · حتى ' + esc(fmtDate(g.vipExpires)) : ''}</div></div>`).join('')}</div>`
        : '<div class="card"><div class="empty">ما عندكش Premium مفعّل في أي سيرفر حالياً.</div><div class="row" style="justify-content:center"><a class="btn btn-primary" href="#/profile/shop">شوف متجر النقاط</a></div></div>'}`;
    } else if (page === 'collection') {
      const bgs = prof.guilds.flatMap((g) => g.backgrounds.map((b) => ({ b, g: g.name })));
      const cards = prof.guilds.flatMap((g) => g.cards.map((c) => ({ ...c, g: g.name })));
      body = `<h2 class="sec-h">Collection</h2><h3 class="sub-h">الخلفيات</h3>${bgs.length ? `<div class="grid g3">${bgs.map((x) => `<div class="card collect-tile"><span class="ico">${icon('star')}</span><b>${esc(x.b)}</b><small>${esc(x.g)}</small></div>`).join('')}</div>` : '<div class="card"><div class="empty">لسه ما اشتريتش خلفيات — بتتشرى بنقاطك من أوامر البوت في السيرفر.</div></div>'}
      <h3 class="sub-h">بطاقات Battles</h3>${cards.length ? `<div class="grid g3">${cards.map((c) => `<div class="card collect-tile"><span class="ico">${icon('trophy')}</span><b>${esc(c.card_id)}</b><small>×${num(c.copies || 1)} · ${esc(c.g)}</small></div>`).join('')}</div>` : '<div class="card"><div class="empty">لسه ما عندكش بطاقات Battles.</div></div>'}`;
    } else if (page === 'shop') {
      const items = prof.guilds.flatMap((g) => g.shop);
      body = `<h2 class="sec-h">Shop</h2><p class="muted">عناصر متاجر سيرفراتك — الشراء بيتم داخل Discord بنقاطك (رصيدك الكلي ${num(T.coins)} 🪙).</p>
      ${items.length ? `<div class="grid g3">${items.map((i) => `<div class="card shop-tile"><span class="ico">${icon('coins')}</span><b>${esc(i.name)}</b><small>${esc(i.description || '')}</small><span class="badge">${num(i.price)} 🪙 · ${esc(i.guildName)}</span></div>`).join('')}</div>`
        : '<div class="card"><div class="empty">متاجر سيرفراتك فاضية حالياً — الإدارة تقدر تضيف عناصر من صفحة الاقتصاد.</div></div>'}`;
    } else if (page === 'wallet') {
      body = `<h2 class="sec-h">Wallet</h2><div class="grid g3">${stat('coins', num(T.coins), 'رصيد النقاط الكلي')}${stat('star', num(T.xp), 'XP')}${stat('users', num(T.rep), 'Rep')}</div>
      <h3 class="sub-h">الرصيد في كل سيرفر</h3>${perGuild}`;
    } else if (page === 'community') {
      body = `<h2 class="sec-h">Community</h2><div class="grid g3">${stat('users', num(T.rep), 'سمعة Rep')}${stat('trophy', num(T.wins), 'انتصارات')}${stat('message', num(T.messages), 'رسائل')}</div>
      <div class="card"><b>سيرفر الدعم</b><p class="muted">مجتمع UCHIHA CLAN ودعم NEXORA.</p><div class="row"><a class="btn btn-primary" href="https://discord.gg/Y7pGwCTAYA" target="_blank" rel="noopener noreferrer">انضم لسيرفر الدعم</a><a class="btn" href="#/">سيرفراتك</a></div></div>
      <h3 class="sub-h">نشاطك في السيرفرات</h3>${perGuild}`;
    }
    content.innerHTML = `<div class="page-enter">${body}</div>`;
    hideSplash();
  }

  function renderAbout() {
    S.view = 'about'; setTitle(t('p.about'));
    ensureShell(); renderSidebar(); updateCrumbs();
    const games = ['Fortnite', 'Free Fire', 'GTA', 'Roblox'];
    $('#content').innerHTML = `<div class="page-enter"><section class="about-hero">${logo('about-logo')}<h1>NEXORA</h1><p>${esc(t('d.about'))}</p><div class="chips" style="justify-content:center">${games.map((g) => `<span class="badge ok">🎮 ${g}</span>`).join('')}</div><div class="row" style="justify-content:center;margin-top:18px">${S.me?.inviteUrl ? `<a class="btn btn-primary" href="${esc(S.me.inviteUrl)}" target="_blank" rel="noopener noreferrer">${icon('plus')}${esc(t('w.addBot'))}</a>` : ''}<a class="btn" href="https://discord.gg/Y7pGwCTAYA" target="_blank" rel="noopener noreferrer">${esc(t('w.support'))}</a><a class="btn" href="https://youtu.be/gUWs9rdOc3w" target="_blank" rel="noopener noreferrer">▶ YouTube</a></div></section>
    <div class="grid g3">${[['shield','w.f1'],['sparkle','w.f6'],['trophy','w.f3']].map(([ic,k]) => `<div class="card w-feature"><div class="fi">${icon(ic)}</div><b>${esc(t(k))}</b><span>${esc(t(k+'d'))}</span></div>`).join('')}</div>
    ${card('Mustafa Elnour', `<div class="row"><a class="btn btn-sm" href="https://www.instagram.com/eln0ur_" target="_blank" rel="noopener noreferrer">Instagram @eln0ur_</a><a class="btn btn-sm" href="https://www.tiktok.com/@eln0ur_1" target="_blank" rel="noopener noreferrer">TikTok @eln0ur_1</a><a class="btn btn-sm" href="https://www.instagram.com/nexora.bot.ar" target="_blank" rel="noopener noreferrer">Instagram NEXORA</a></div>`)}</div>`;
    hideSplash();
  }
  // ------------------------------------------------------------------ servers
  async function renderGuildList(quiet = false) {
    S.view = 'servers'; S.gid = null; S.dc = null; setTitle(t('p.servers'));
    ensureShell(); renderSidebar(); updateCrumbs(); updateBell();
    const content = $('#content');
    if (!quiet || !S.guilds) content.innerHTML = `<div class="skel"><div class="sk" style="height:60px;width:50%;margin:0 auto;border-radius:12px"></div><div class="guild-grid">${'<div class="sk" style="height:200px"></div>'.repeat(4)}</div></div>`;
    hideSplash();
    try {
      const { guilds } = await api('/api/guilds'); S.guilds = guilds;
      if (S.view !== 'servers') return;
      const ready = guilds.filter((g) => g.botIn); const others = guilds.filter((g) => !g.botIn);
      const cardG = (g) => `<div class="card guild-card" data-guild-name="${esc(norm(g.name))}" data-bot="${g.botIn ? '1' : '0'}">${guildIcon(g)}<div class="gname" title="${esc(g.name)}">${esc(g.name)}</div><div class="gmeta">${g.botIn ? `<span class="badge ok">${esc(t('s.ready'))}</span>` : ''} ${g.owner ? `<span class="badge">${esc(t('s.owner'))}</span>` : ''} ${g.members != null ? `<span class="badge">👥 <bdi>${num(g.members)}</bdi></span>` : ''}</div>
        ${g.botIn ? `<a class="btn btn-primary" href="#/g/${g.id}/${prefs.defaultPage || 'overview'}">${icon('settings')}${esc(t('s.manage'))}</a>` : `<a class="btn" href="${esc(g.inviteUrl)}" target="_blank" rel="noopener">${icon('plus')}${esc(t('s.addBot'))}</a>`}</div>`;
      content.innerHTML = `<div class="page-enter"><h1 class="grad-title">${esc(t('s.choose'))}</h1><p class="muted" style="margin-top:-6px">${esc(t('s.chooseD'))}</p><section class="hero-strip"><div><span class="live-dot"></span><b>${S.me?.botGuilds != null ? num(S.me.botGuilds) : num(ready.length)}</b><small>${esc(t('p.servers'))} · ${num(ready.length)} ${esc(t('s.ready'))} · ${num(ready.reduce((a,g)=>a+(g.members||0),0))} 👥</small></div><div class="hero-actions"><input class="search" type="search" id="guildSearch" placeholder="🔎 ${esc(t('p.servers'))}…" aria-label="${esc(t('p.servers'))}"></div></section><div class="filter-pills" role="group" aria-label="Filter"><button type="button" class="fp on" data-gfilter="all">All</button><button type="button" class="fp" data-gfilter="1">Active</button><button type="button" class="fp" data-gfilter="0">Inactive</button><button class="btn btn-sm" type="button" id="refreshGuilds" style="margin-inline-start:auto">${icon('refresh')}${esc(t('s.refresh'))}</button></div>
        ${ready.length ? `<div class="guild-grid">${ready.map(cardG).join('')}</div>` : ''}
        ${others.length ? `<div class="sec-title">${esc(t('s.without'))}</div><div class="guild-grid">${others.map(cardG).join('')}</div>` : ''}
        ${!guilds.length ? `<div class="card"><div class="empty">${esc(t('s.none'))}</div></div>` : ''}</div>`;
      let gFilter = 'all';
      const applyGuildFilter = () => { const q = norm($('#guildSearch')?.value.trim() || ''); $$('.guild-card').forEach((c) => c.classList.toggle('hidden', (Boolean(q) && !c.dataset.guildName.includes(q)) || (gFilter !== 'all' && c.dataset.bot !== gFilter))); };
      $('#guildSearch')?.addEventListener('input', applyGuildFilter);
      $$('[data-gfilter]').forEach((b) => b.addEventListener('click', () => { gFilter = b.dataset.gfilter; $$('[data-gfilter]').forEach((x) => x.classList.toggle('on', x === b)); applyGuildFilter(); }));
      $('#refreshGuilds').addEventListener('click', async (e) => { e.currentTarget.classList.add('loading'); try { await api('/api/guilds?refresh=1'); } catch { /* shown below */ } renderGuildList(true); });
    } catch (e) {
      content.innerHTML = `<div class="card error-card"><div class="state-ico">${icon('alert')}</div><h3>${esc(t('e.load'))}</h3><p class="muted">${esc(e.message)}</p><button class="btn" type="button" id="retryBtn">${icon('refresh')}${esc(t('e.retry'))}</button></div>`;
      $('#retryBtn').addEventListener('click', () => renderGuildList());
    }
  }
  async function loadGuild(gid) {
    const [dc, st] = await Promise.all([api(`/api/guilds/${gid}/discord`), api(`/api/guilds/${gid}/settings`)]);
    S.gid = gid; S.dc = dc; S.settings = st.settings; S.eff = st; S.draft = {}; S.cache = {};
    setSaveBar(false);
  }
  const pageHead = (id) => `<div class="page-head"><div class="ph-ico">${icon(PAGE_ICON[id])}</div><div class="ph-t"><h1>${esc(t(`p.${id}`))}</h1><div class="sub">${esc(t(`d.${id}`))}</div></div></div>`;
  // Basic settings stay visible; long cards fold the rest under "Advanced".
  function enhanceAdvanced(scope) {
    $$('.card', scope).forEach((c) => {
      const fields = $$(':scope > .field', c);
      if (fields.length <= 6 || c.querySelector(':scope > details.adv')) return;
      const det = document.createElement('details'); det.className = 'adv';
      det.innerHTML = `<summary>${esc(t('adv.more'))} (${fields.length - 6})</summary>`;
      fields.slice(6).forEach((f) => det.appendChild(f));
      c.appendChild(det);
    });
  }
  async function renderPage(keepScroll = false) {
    const content = $('#content'); if (!content) return;
    const y = window.scrollY; const id = S.page;
    S.fields = {}; S.onDraft = null; markActive(); updateCrumbs();
    setTitle(`${t(`p.${id}`)} · ${S.dc?.guild?.name || ''}`);
    if (!keepScroll) content.innerHTML = skeleton();
    try {
      const html = await P[id]();
      if (S.page !== id || S.view !== 'guild') return;
      content.innerHTML = `<div class="${keepScroll ? '' : 'page-enter'}">${pageHead(id)}${html}</div>`;
      enhanceAdvanced(content);
      if (id === 'messages') renderMsgList();
      if (id === 'welcome') updateWelcomePreview();
      if (id === 'ai') aiAfter();
      I18N.translateDom(content);
      if (keepScroll) window.scrollTo(0, y);
    } catch (e) {
      content.innerHTML = `${pageHead(id)}<div class="card error-card"><div class="state-ico">${icon('alert')}</div><h3>${esc(t('e.load'))}</h3><p class="muted">${esc(e.message)}</p><button class="btn" type="button" id="retryBtn">${icon('refresh')}${esc(t('e.retry'))}</button></div>`;
      $('#retryBtn')?.addEventListener('click', () => renderPage());
    }
    hideSplash();
  }

  // ------------------------------------------------------------------ personal settings
  function renderSettings(section) {
    S.view = 'settings'; setTitle(t('p.settings'));
    ensureShell(); renderSidebar(); updateCrumbs();
    const u = S.me.user;
    const sw = (key, title, desc) => `<div class="field inline-sw"><div><div class="lbl">${esc(t(title))}</div><div class="help">${esc(t(desc))}</div></div><label class="switch"><input class="sw-in" type="checkbox" data-pref="${key}"${prefs[key] ? ' checked' : ''}><span></span></label></div>`;
    const themeBtn = (v, ic) => `<button type="button" data-theme-set="${v}" class="${prefs.theme === v ? 'on' : ''}" aria-pressed="${prefs.theme === v}">${icon(ic)}${esc(t(`st.${v}`))}</button>`;
    const customAccent = !ACCENTS.includes(String(prefs.accent).toLowerCase());
    const secs = [['appearance', 'palette'], ['language', 'globe'], ['general', 'sliders'], ['account', 'user'], ['server', 'server'], ['bot', 'sparkle'], ['developer', 'user'], ['legal', 'scroll']];
    $('#content').innerHTML = `<div class="page-enter"><div class="page-head"><div class="ph-ico">${icon('settings')}</div><div class="ph-t"><h1>${esc(t('p.settings'))}</h1><div class="sub">${esc(t('d.settings'))}</div></div></div>
      <div class="set-layout"><nav class="set-nav" aria-label="${esc(t('p.settings'))}">${secs.map(([id, ic]) => `<a href="#/settings/${id}" data-set-nav="${id}">${icon(ic)}${esc(t(`st.${id}`))}</a>`).join('')}</nav>
      <div>
        <section class="card set-sec" id="set-appearance"><h2>${icon('palette')}${esc(t('st.appearance'))}</h2><p class="muted">${esc(t('st.appearanceD'))}</p>
          <div class="field stack"><div class="lbl">${esc(t('st.theme'))}</div><div class="seg" role="group">${themeBtn('dark', 'moon')}${themeBtn('light', 'sun')}${themeBtn('system', 'monitor')}</div></div>
          <div class="field stack"><div class="lbl">${esc(t('st.accent'))}</div><div class="swatches">${ACCENTS.map((c) => `<button type="button" class="swatch${String(prefs.accent).toLowerCase() === c ? ' on' : ''}" style="background:${c}" data-accent="${c}" aria-label="${c}"></button>`).join('')}
            <label class="swatch-custom"><input type="color" id="accentCustom" value="${esc(/^#[0-9a-f]{6}$/i.test(prefs.accent) ? prefs.accent : '#8b5cf6')}"${customAccent ? ' class="on"' : ''}>${esc(t('st.custom'))}</label></div></div></section>
        <section class="card set-sec" id="set-language"><h2>${icon('globe')}${esc(t('st.language'))}</h2><p class="muted">${esc(t('st.languageD'))}</p>
          <div class="lang-cards">${Object.entries(I18N.LANGS).map(([c, l]) => `<button type="button" class="lang-card${I18N.lang === c ? ' on' : ''}" data-lang="${c}" aria-pressed="${I18N.lang === c}" lang="${c}" dir="${l.dir}"><span class="lc-code">${c.toUpperCase()}</span><span><b>${esc(l.name)}</b><small>${l.dir.toUpperCase()}</small></span></button>`).join('')}</div>
          <div class="notice" style="margin:14px 0 0">${esc(t('st.langNote'))}</div></section>
        <section class="card set-sec" id="set-general"><h2>${icon('sliders')}${esc(t('st.general'))}</h2><p class="muted">${esc(t('st.generalD'))}</p>
          <div class="card-title" style="margin:14px 0 0">${icon('bell')}${esc(t('st.notif'))}</div>
          ${sw('toasts', 'st.toasts', 'st.toastsD')}${sw('alerts', 'st.alerts', 'st.alertsD')}${sw('saveGuard', 'st.saveRemind', 'st.saveRemindD')}
          <div class="card-title" style="margin:18px 0 0">${icon('sparkle')}${esc(t('st.prefs'))}</div>
          <div class="field"><div class="lbl">${esc(t('st.defaultPage'))}</div><div class="ctl"><select id="defaultPage">${PAGE_IDS.map((p) => `<option value="${p}"${prefs.defaultPage === p ? ' selected' : ''}>${esc(t(`p.${p}`))}</option>`).join('')}</select></div></div>
          ${sw('rememberServer', 'st.remember', 'st.rememberD')}${sw('compact', 'st.compact', 'st.compactD')}${sw('reduceMotion', 'st.motion', 'st.motionD')}
          <div class="card-title" style="margin:18px 0 0">${icon('lock')}${esc(t('st.privacy'))}</div>
          ${sw('hideIds', 'st.hideIds', 'st.hideIdsD')}
          <div class="field"><div><div class="lbl">${esc(t('st.clear'))}</div><div class="help">${esc(t('st.clearD'))}</div></div><button class="btn btn-danger btn-sm" type="button" id="clearLocal">${esc(t('st.clearBtn'))}</button></div>
          <div class="card-title" style="margin:18px 0 0">${icon('user')}${esc(t('st.accountPrefs'))}</div>
          ${sw('sync', 'st.sync', 'st.syncD')}</section>
        <section class="card set-sec" id="set-account"><h2>${icon('user')}${esc(t('st.account'))}</h2><p class="muted">${esc(t('st.accountD'))}</p>
          <div class="acct">${userAvatar({ ...u, avatar: avatarUrl(u), name: displayName(u) })}<div><b>${esc(displayName(u))}</b><span class="status-dot">${esc(t('st.signedIn'))}</span></div></div>
          <div class="kv" style="margin-top:16px">
            <span class="k2">${esc(t('st.name'))}</span><span class="v2" dir="auto">${esc(displayName(u))}</span><span></span>
            <span class="k2">${esc(t('st.username'))}</span><span class="v2">${esc(u.username)}</span><span></span>
            <span class="k2">${esc(t('st.id'))}</span><span class="v2" id="uidV">${esc(mask(u.id))}</span><button class="btn btn-sm" type="button" id="copyId">${icon('copy')}${esc(t('st.copy'))}</button>
            <span class="k2">${esc(t('st.status'))}</span><span class="v2"><span class="status-dot">OAuth2</span></span><span></span>
          </div>
          <div class="field stack"><div class="lbl">Bio · نبذة البروفايل</div><textarea id="bioInput" maxlength="280" rows="3" placeholder="اكتب نبذة قصيرة تظهر في بروفايلك…">${esc(prefs.bio || '')}</textarea><div class="help">تظهر في مركز البروفايل وتُحفظ مع تفضيلاتك.</div></div>
          <div class="card-title" style="margin:18px 0 0">${icon('lock')}Sessions · الجلسات</div>
          <div class="kv"><span class="k2">Discord OAuth2</span><span class="v2"><span class="status-dot">${esc(t('st.signedIn'))}</span></span><span></span>
          <span class="k2">Device</span><span class="v2" dir="ltr">${esc(navigator.platform || '—')}</span><span></span></div>
          <div class="row" style="margin-top:18px"><button class="btn btn-danger" type="button" id="settingsLogout">${icon('logout')}${esc(t('lo.btn'))}</button></div></section>
        <section class="card set-sec" id="set-server"><h2>${icon('server')}Server Management</h2><div class="kv"><span class="k2">${esc(t('p.servers'))}</span><span class="v2">${S.dc?.guild ? esc(S.dc.guild.name) : '—'}</span><span></span><span class="k2">ID</span><span class="v2" dir="ltr">${esc(mask(S.gid || '—'))}</span><span></span></div><div class="row" style="margin-top:14px"><a class="btn btn-sm" href="#/">${icon('server')}${esc(t('p.servers'))}</a></div></section>
        <section class="card set-sec" id="set-bot"><h2>${icon('sparkle')}Bot Information</h2><div class="kv"><span class="k2">NEXORA</span><span class="v2" dir="ltr">1443944751760937042</span><span></span><span class="k2">${esc(t('p.servers'))}</span><span class="v2">${S.me?.botGuilds != null ? num(S.me.botGuilds) : '—'}</span><span></span></div><div class="row" style="margin-top:14px">${S.me?.inviteUrl ? `<a class="btn btn-primary btn-sm" href="${esc(S.me.inviteUrl)}" target="_blank" rel="noopener noreferrer">${icon('plus')}${esc(t('w.addBot'))}</a>` : ''}<a class="btn btn-sm" href="https://discord.gg/Y7pGwCTAYA" target="_blank" rel="noopener noreferrer">${esc(t('w.support'))}</a></div></section>
        <section class="card set-sec" id="set-developer"><h2>${icon('user')}Developer</h2><p><b>Mustafa Elnour</b></p><div class="row"><a class="btn btn-sm" href="https://www.instagram.com/eln0ur_" target="_blank" rel="noopener noreferrer">Instagram @eln0ur_</a><a class="btn btn-sm" href="https://www.tiktok.com/@eln0ur_1" target="_blank" rel="noopener noreferrer">TikTok @eln0ur_1</a></div></section>
        <section class="card set-sec" id="set-legal"><h2>${icon('scroll')}Terms & Privacy</h2><div class="row"><a class="btn btn-sm" href="/terms">Terms</a><a class="btn btn-sm" href="/privacy">Privacy</a><a class="btn btn-sm" href="https://discord.gg/Y7pGwCTAYA" target="_blank" rel="noopener noreferrer">${esc(t('w.support'))}</a></div></section>
      </div></div></div>`;
    const target = section && $(`#set-${section}`);
    if (target) setTimeout(() => target.scrollIntoView({ behavior: 'auto', block: 'start' }), 0);
    $$('[data-set-nav]').forEach((a) => a.classList.toggle('on', a.dataset.setNav === (section || 'appearance')));
    hideSplash();
  }
  const prefSaved = () => toast(prefs.sync ? t('st.saved') : t('st.savedLocal'), 'info');
  root.addEventListener('click', async (e) => {
    const th = e.target.closest('[data-theme-set]'); if (th) { setPrefs({ theme: th.dataset.themeSet }); renderTopbar(); renderSettings('appearance'); return; }
    const ac = e.target.closest('[data-accent]'); if (ac) { setPrefs({ accent: ac.dataset.accent }); $$('[data-accent]').forEach((x) => x.classList.toggle('on', x === ac)); return; }
    const lg = e.target.closest('[data-lang]'); if (lg) { setLanguage(lg.dataset.lang); return; }
    const sn = e.target.closest('[data-set-nav]'); if (sn) { e.preventDefault(); history.replaceState(null, '', sn.getAttribute('href')); lastHash = location.hash; $(`#set-${sn.dataset.setNav}`)?.scrollIntoView({ behavior: prefs.reduceMotion ? 'auto' : 'smooth', block: 'start' }); $$('[data-set-nav]').forEach((a) => a.classList.toggle('on', a === sn)); return; }
    if (e.target.closest('#copyId')) { try { await navigator.clipboard.writeText(S.me.user.id); toast(t('st.copied'), 'info'); } catch { /* clipboard blocked */ } return; }
    if (e.target.closest('#settingsLogout')) { logout(); return; }
    if (e.target.closest('#clearLocal')) {
      if (!(await confirmDlg(t('st.clearD'), { title: t('st.clear'), ok: t('st.clearBtn'), raw: true }))) return;
      ['nx.prefs', 'nx.activity', 'nx.read', 'nx.last', 'nx.user'].forEach((k) => localStorage.removeItem(k));
      prefs = { ...DEF_PREFS, lang: prefs.lang, updatedAt: 0 }; applyPrefs(); rerenderView(); toast(t('st.cleared'), 'info'); return;
    }
    const st = e.target.closest('[data-sec-toggle]');
    if (st) { const g = st.dataset.secToggle; const set = new Set(prefs.navClosed || []); set.has(g) ? set.delete(g) : set.add(g); setPrefs({ navClosed: [...set] }); const sec = st.closest('.nav-sec'); sec.classList.toggle('closed', set.has(g)); st.setAttribute('aria-expanded', String(!set.has(g))); return; }
    if (e.target.closest('#guildSwitch')) { location.hash = '#/'; return; }
    if (e.target.closest('#sideLogout')) { logout(); return; }
    if (e.target.closest('#collapseBtn')) { if (window.innerWidth <= 860) { closeNav(); return; } setPrefs({ sidebarCollapsed: !prefs.sidebarCollapsed }); renderSidebar(); return; }
    if (e.target.closest('#menuBtn')) { const open = !document.body.classList.contains('nav-open'); document.body.classList.toggle('nav-open', open); if (open) lockScroll(); else unlockScroll(); return; }
    if (e.target.closest('#searchBtn')) { openPalette(); return; }
    if (e.target.closest('#themeBtn')) { toggleTheme(); return; }
    const bell = e.target.closest('#bellBtn'); if (bell) { openNotifications(bell); return; }
    const pb = e.target.closest('#profileBtn'); if (pb) { openProfileMenu(pb); return; }
    const login = e.target.closest('[data-login]'); if (login) { try { sessionStorage.setItem('nx.login', '1'); } catch { /* ignore */ } showSplash(t('w.connecting')); }
  });
  root.addEventListener('change', (e) => {
    const p = e.target.dataset?.pref;
    if (p) { setPrefs({ [p]: e.target.checked }); if (p === 'alerts') { updateBell(); if (prefs.alerts) loadAlerts(true); } if (p === 'hideIds') { const v = $('#uidV'); if (v) v.textContent = mask(S.me.user.id); } if (p === 'sync' && prefs.sync) pushPrefs(); prefSaved(); return; }
    if (e.target.id === 'defaultPage') { setPrefs({ defaultPage: e.target.value }); prefSaved(); return; }
    if (e.target.id === 'bioInput') { setPrefs({ bio: e.target.value.trim().slice(0, 280) }); prefSaved(); return; }
    if (e.target.id === 'accentCustom') { setPrefs({ accent: e.target.value }); $$('[data-accent]').forEach((x) => x.classList.remove('on')); }
  });
  root.addEventListener('input', (e) => { if (e.target.id === 'accentCustom') { document.documentElement.style.setProperty('--a1', e.target.value); document.documentElement.style.setProperty('--a1-rgb', hexRgb(e.target.value)); } });

  // ------------------------------------------------------------------ router
  let lastHash = location.hash;
  async function route() {
    const hash = location.hash || '#/';
    const [hpath] = hash.split('?');
    if (Object.keys(S.draft).length && prefs.saveGuard && hash !== lastHash) {
      const ok = await confirmDlg(t('c.unsavedD'), { title: t('c.unsavedT'), ok: t('c.leave'), raw: true });
      if (!ok) { history.replaceState(null, '', lastHash || '#/'); return; }
    }
    lastHash = hash; closeOverlays();
    closeNav();
    S.draft = {}; setSaveBar(false);
    if (!S.me) {
      // Session + metadata in parallel; prefs sync is NOT on the boot path
      // (local prefs already applied) so a slow DB can never hold the splash.
      const [me, meta] = await Promise.all([api('/api/me'), S.meta ? Promise.resolve(S.meta) : api('/api/meta')]);
      S.me = me; S.meta = meta;
      if (!S.me.authenticated) { try { sessionStorage.removeItem('nx.login'); } catch { /* ignore */ } }
      if (S.me.authenticated) {
        const u = S.me.user; writeJSON('nx.user', { name: displayName(u), avatar: avatarUrl(u) });
        if (!S.metaPrefs) { S.metaPrefs = true; pullPrefs(); }
        let fresh = false; try { fresh = sessionStorage.getItem('nx.login') === '1'; sessionStorage.removeItem('nx.login'); } catch { /* ignore */ }
        if (fresh) setTimeout(() => toast(t('w.hello', { name: displayName(u) }), 'info'), 400);
        const last = localStorage.getItem('nx.last');
        if ((hpath === '#/' || hpath === '#') && prefs.rememberServer && last && /^#\/g\/\d{17,20}\/\w+$/.test(last)) { history.replaceState(null, '', last); lastHash = last; return route(); }
      }
    }
    if (!S.meta) S.meta = await api('/api/meta');
    if (hpath === '#/signed-out') return renderSignedOut();
    if (hpath === '#/logout') { if (!S.me.authenticated) return renderSignedOut(); history.replaceState(null, '', '#/'); lastHash = '#/'; renderGuildList(); logout(); return undefined; }
    if (!S.me.authenticated) return hpath === '#/' || hpath === '#' || hpath.startsWith('#/g/') || hpath.startsWith('#/settings') ? renderWelcome({ expired: S.expired }) : renderNotFound();
    ensureShell();
    if (hpath === '#/about') return renderAbout();
    const pm = hpath.match(/^#\/profile(?:\/(premium|collection|shop|wallet|community))?\/?$/);
    if (pm) return renderProfile(pm[1] || 'overview');
    if (hpath === '#/' || hpath === '#') return renderGuildList();
    const sm = hpath.match(/^#\/settings(?:\/(appearance|language|general|account|server|bot|developer|legal))?\/?$/);
    if (sm) return renderSettings(sm[1]);
    const m = hpath.match(/^#\/g\/(\d{17,20})(?:\/(\w+))?\/?$/);
    if (!m || (m[2] && !P[m[2]])) return renderNotFound();
    const [, gid, page] = m;
    try {
      if (S.gid !== gid || !S.dc) {
        S.view = 'guild'; S.page = page || prefs.defaultPage || 'overview';
        $('#content').innerHTML = skeleton(); updateCrumbs();
        await loadGuild(gid); renderSidebar(); NT.alerts = []; updateBell();
        setTimeout(() => loadAlerts(true), 1500);
      }
      S.view = 'guild'; S.page = page && P[page] ? page : (P[prefs.defaultPage] ? prefs.defaultPage : 'overview');
      if (prefs.rememberServer) localStorage.setItem('nx.last', `#/g/${gid}/${S.page}`);
      window.scrollTo(0, 0);
      await renderPage();
      $('#content').focus({ preventScroll: true });
    } catch (e) {
      S.gid = null; S.dc = null; S.view = 'servers'; renderSidebar(); updateCrumbs();
      if (e.status === 401) return;
      if (e.status === 404 || e.status === 403) localStorage.removeItem('nx.last');
      $('#content').innerHTML = `<div class="center-page" style="min-height:60vh">${stateCard(e.status === 403 ? 'lock' : 'alert', e.status === 404 ? t('e.noBot') : e.status === 403 ? t('e.noPerm') : t('e.generic'), e.message, `<a class="btn btn-primary" href="#/">${icon('server')}${esc(t('e.servers'))}</a>`)}</div>`;
      hideSplash();
    }
  }

  // ------------------------------------------------------------------ global keys, connectivity, boot
  const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey; const k = e.key.toLowerCase();
    if (e.key === 'Escape') { if (closeTopOverlay()) { e.preventDefault(); return; } if (document.body.classList.contains('nav-open')) closeNav(); return; }
    if (mod && k === 'k') { e.preventDefault(); overlays.length ? closeOverlays() : openPalette(); return; }
    if (mod && k === 's') { if (Object.keys(S.draft).length) { e.preventDefault(); saveDraft(); } return; }
    if (mod && k === 'b' && $('#sidebar')) { e.preventDefault(); setPrefs({ sidebarCollapsed: !prefs.sidebarCollapsed }); renderSidebar(); return; }
    if (mod && e.shiftKey && k === 'l') { e.preventDefault(); toggleTheme(); return; }
    if (typing(e.target) || overlays.length || mod || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); openPalette(); } else if (e.key === '?') { e.preventDefault(); showShortcuts(); }
  });
  let offBar = null;
  window.addEventListener('offline', () => { if (offBar) return; offBar = document.createElement('div'); offBar.className = 'offline-bar'; offBar.setAttribute('role', 'status'); offBar.innerHTML = `${icon('wifiOff')}<span>${esc(t('e.offline'))}</span>`; document.body.appendChild(offBar); });
  window.addEventListener('online', () => { if (offBar) { offBar.remove(); offBar = null; toast(t('e.online'), 'info'); } });
  window.addEventListener('hashchange', () => { route().catch(fatal); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) hideSplash(); });
  function fatal(e) {
    hideSplash(); leaveShell();
    root.innerHTML = `<div class="center-page"><div class="card state-card"><div class="state-ico">${icon('wifiOff')}</div><h2>${esc(t('e.conn'))}</h2><p>${esc(e?.message || '')}</p><div class="row"><button class="btn btn-primary" type="button" id="fatalRetry">${icon('refresh')}${esc(t('e.retry'))}</button></div></div></div>`;
    $('#fatalRetry').addEventListener('click', () => { S.me = null; S.meta = null; showSplash(t('m.loading')); route().catch(fatal); });
  }

  // ---- settings gear: language (20), appearance, support — always available
  function mountGear() {
    if ($('#nxGear')) return;
    const wrap = document.createElement('div'); wrap.id = 'nxGear';
    const langs = Object.entries(I18N.LANGS).map(([c, l]) => `<option value="${c}" ${prefs.lang === c ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
    wrap.innerHTML = `<div class="gear-scrim hidden" id="gearScrim"></div><button class="gear-btn" type="button" id="gearBtn" aria-label="${esc(t('p.settings'))}" aria-expanded="false">${icon('settings')}</button>
    <div class="gear-panel card hidden" id="gearPanel" role="dialog" aria-label="${esc(t('p.settings'))}">
      <div class="gear-head"><h3>${icon('settings')} ${esc(t('p.settings'))}</h3><button class="icon-btn gear-x" type="button" id="gearClose" aria-label="×">${icon('x')}</button></div>
      <label class="gear-lbl">🌐 ${esc(t('st.language'))}<select id="gearLang">${langs}</select></label>
      <label class="gear-lbl">🎨 ${esc(t('st.theme'))}<select id="gearTheme">
        <option value="dark" ${prefs.theme === 'dark' ? 'selected' : ''}>${esc(t('st.dark'))}</option>
        <option value="light" ${prefs.theme === 'light' ? 'selected' : ''}>${esc(t('st.light'))}</option>
        <option value="system" ${prefs.theme === 'system' ? 'selected' : ''}>${esc(t('st.system'))}</option></select></label>
      <div class="gear-links">
        <a class="btn btn-primary" href="https://discord.gg/Y7pGwCTAYA" target="_blank" rel="noopener noreferrer">🛟 ${esc(t('w.support'))}</a>
        <a class="btn btn-ghost" href="https://www.instagram.com/nexora.bot.ar" target="_blank" rel="noopener noreferrer">Instagram</a>
        <a class="btn btn-ghost" href="https://www.facebook.com/profile.php?id=61597969650825" target="_blank" rel="noopener noreferrer">Facebook</a>
      </div>
      <p class="dim small">🎙️ Voice AI · 🤖 ${esc(t('p.aiadmin'))} · 👋 ${esc(t('p.welcome'))}</p>
    </div>`;
    document.body.appendChild(wrap);
    const setGear = (open) => { const p = $('#gearPanel'); p.classList.toggle('hidden', !open); $('#gearScrim')?.classList.toggle('hidden', !open); document.body.classList.toggle('gear-open', open); $('#gearBtn').setAttribute('aria-expanded', String(open)); if (open) { document.documentElement.classList.add('scroll-locked'); document.body.classList.add('scroll-locked'); } else if (!overlays.length && !document.body.classList.contains('nav-open')) { document.documentElement.classList.remove('scroll-locked'); document.body.classList.remove('scroll-locked'); } };
    $('#gearClose')?.addEventListener('click', () => setGear(false)); $('#gearScrim')?.addEventListener('click', () => setGear(false)); $('#gearBtn').addEventListener('click', () => setGear($('#gearPanel').classList.contains('hidden')));
    document.addEventListener('pointerdown', (e) => { if (!$('#gearPanel').classList.contains('hidden') && !wrap.contains(e.target)) setGear(false); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#gearPanel').classList.contains('hidden')) setGear(false); });
    $('#gearLang').addEventListener('change', (e) => { setPrefs({ lang: e.target.value }); toast(t('st.langSet'), 'ok'); route().catch(fatal); });
    $('#gearTheme').addEventListener('change', (e) => { setPrefs({ theme: e.target.value }); toast(t('st.themeSet'), 'ok'); });
  }
  applyPrefs(); localizeStatic(); mountGear();
  route().catch(fatal);
})();
