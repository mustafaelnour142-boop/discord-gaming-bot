/* Gaming bot dashboard — vanilla JS SPA (no build step, CSP-safe: no inline handlers). */
'use strict';
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('ar-EG');
  const getPath = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const CH_KINDS = { text: [0, 5, 15], voice: [2, 13], category: [4] };

  const S = { me: null, meta: null, gid: null, page: null, dc: null, settings: null, eff: null, draft: {}, fields: {}, cache: {} };
  const root = $('#root');

  // ------------------------------------------------------------------ API
  async function api(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && S.me?.csrf) headers['X-CSRF-Token'] = S.me.csrf;
    const res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    let data = null; try { data = await res.json(); } catch { /* not json */ }
    if (res.status === 401) { S.me = { ...(S.me || {}), authenticated: false }; renderLogin(); throw new Error(data?.message || 'سجّل الدخول'); }
    if (!res.ok) { const e = new Error(data?.message || `خطأ ${res.status}`); e.data = data; e.status = res.status; throw e; }
    return data;
  }
  function toast(msg, kind = 'ok') {
    const t = document.createElement('div'); t.className = `toast ${kind}`; t.textContent = msg;
    $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3200);
  }
  const loader = () => '<div class="loader"><div class="spin"></div>جارِ التحميل…</div>';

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
    $('#saveBar').classList.toggle('show', Object.keys(S.draft).length > 0);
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
  function rerender(p) { const el = $(`[data-field="${CSS.escape(p)}"]`); if (el) el.outerHTML = fieldHtml(S.fields[p]); }
  const card = (title, body, desc = '') => `<section class="card"><div class="card-title">${title}${desc ? `<span class="desc">— ${esc(desc)}</span>` : ''}</div>${body}</section>`;

  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.addTo) { const p = el.dataset.addTo; if (el.value) setDraft(p, [...(val(p) || []), el.value]); return; }
    const p = el.dataset.path; if (!p) return;
    const t = el.dataset.type;
    if (t === 'toggle') setDraft(p, el.checked);
    else if (t === 'num') setDraft(p, el.value === '' ? null : Number(el.value));
    else if (t === 'channel' || t === 'role') setDraft(p, el.value || null);
    else if (t === 'select') setDraft(p, el.value === '__default' ? null : el.value);
  });
  root.addEventListener('input', (e) => { const el = e.target; if (el.dataset.type === 'text') setDraft(el.dataset.path, el.value.trim() === '' && S.fields[el.dataset.path]?.nullable !== false ? null : el.value); });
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
      S.settings = r.settings; S.draft = {}; $('#saveBar').classList.remove('show');
      toast('✅ تم حفظ التغييرات — تُطبّق فوراً على البوت');
      S.cache = {}; renderPage();
    } catch (e) { toast(`❌ ${e.message}`, 'bad'); if (e.data?.path) { const el = $(`[data-field="${CSS.escape(e.data.path)}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } } finally { btn.disabled = false; }
  }
  $('#saveBtn').addEventListener('click', saveDraft);
  $('#discardBtn').addEventListener('click', () => { S.draft = {}; $('#saveBar').classList.remove('show'); renderPage(); });
  window.addEventListener('beforeunload', (e) => { if (Object.keys(S.draft).length) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------------ pages
  const NAV = [
    ['عام', [['overview', '📊', 'نظرة عامة'], ['general', '⚙️', 'الإعدادات العامة'], ['systems', '🧩', 'تفعيل الأنظمة']]],
    ['المجتمع', [['welcome', '👋', 'الترحيب والمغادرة'], ['channels', '🗂️', 'القنوات والرتب'], ['gameroles', '🎮', 'رتب الألعاب'], ['tempvoice', '🔊', 'الرومات المؤقتة']]],
    ['الإدارة', [['moderation', '🛡️', 'الرقابة والفلتر'], ['tickets', '🎫', 'التذاكر'], ['logs', '📜', 'السجلات'], ['backups', '💾', 'النسخ الاحتياطي']]],
    ['التفاعل', [['leveling', '⭐', 'المستويات'], ['economy', '🪙', 'الاقتصاد والمتجر'], ['vip', '💎', 'رتب VIP'], ['news', '📰', 'الأخبار والتحديثات'], ['activities', '🏆', 'البطولات والفعاليات']]],
    ['متقدم', [['messages', '✍️', 'تخصيص الرسائل']]],
  ];
  const PAGE_TITLES = Object.fromEntries(NAV.flatMap(([, items]) => items.map(([id, e, t]) => [id, `${e} ${t}`])));

  const P = {};
  P.overview = async () => {
    const o = await api(`/api/guilds/${S.gid}/overview`);
    const stat = (ico, v, l) => `<div class="card stat"><span class="ico">${ico}</span><span class="v">${v}</span><span class="l">${l}</span></div>`;
    const maxG = Math.max(1, ...o.topGames.map((g) => g.total));
    return `<div class="grid g4">${stat('👥', num(o.guild.members), 'الأعضاء')}${stat('🟢', num(o.guild.online), 'متصل الآن')}${stat('🎮', num(o.activity.activePlayers7d), 'لاعب نشط (7 أيام)')}${stat('💬', num(o.activity.messages7d), 'رسالة (7 أيام)')}</div>
    <div class="grid g4" style="margin-top:16px">${stat('🔊', num(o.activity.voiceMinutes7d), 'دقيقة صوتية (7 أيام)')}${stat('🎫', `${num(o.tickets.open || 0)} / ${num(o.tickets.total || 0)}`, 'تذاكر مفتوحة / الكل')}${stat('🏆', num(o.counts.tournaments), 'بطولات')}${stat('🚨', num(o.counts.openReports), 'بلاغات معلقة')}</div>
    <div class="grid g2" style="margin-top:16px">
      ${card('🏅 لوحة الصدارة (XP)', o.leaderboard.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>العضو</th><th>المستوى</th><th>XP</th></tr></thead><tbody>${o.leaderboard.map((r, i) => `<tr><td><span class="rank-n rank-${i + 1}">${i + 1}</span></td><td>${who(r)}</td><td>${r.level}</td><td>${num(r.xp)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد نشاط بعد</div>')}
      <div>${card('🎮 أكثر الألعاب نشاطاً (30 يوم)', o.topGames.length ? o.topGames.map((g) => `<div style="margin-bottom:10px"><div class="row" style="justify-content:space-between"><b>${esc(g.name)}</b><span class="muted">${num(g.total)}</span></div><div class="bar"><i style="width:${Math.round((g.total / maxG) * 100)}%"></i></div></div>`).join('') : '<div class="empty">لا توجد بيانات بعد — تُجمع من LFG والمباريات والبطولات</div>')}
      ${card('🔥 الأكثر نشاطاً (7 أيام)', o.topActive.length ? o.topActive.map((r) => `<div class="row" style="justify-content:space-between;margin-bottom:8px">${who(r)}<span class="muted small">💬 ${num(r.msgs)} • 🔊 ${num(r.vm)}د</span></div>`).join('') : '<div class="empty">—</div>')}
      ${card('⌨️ أكثر الأوامر استخداماً', o.topCommands.length ? `<div class="chips">${o.topCommands.map((c) => `<span class="chip">/${esc(c.command)} <b>${num(c.uses)}</b></span>`).join('')}</div>` : '<div class="empty">—</div>')}</div>
    </div>
    ${card('🧩 حالة الأنظمة', `<div class="chips">${o.modules.map((m) => `<span class="badge ${m.enabled ? 'ok' : 'bad'}">${m.emoji} ${esc(m.name)}</span>`).join('')}</div><div style="margin-top:10px"><a class="btn btn-sm" href="#/g/${S.gid}/systems">تعديل الأنظمة ←</a></div>`)}`;
  };

  P.general = () => {
    const def = S.meta.commands;
    const cmdRows = def.map((c) => {
      const disabled = (val('disabledCommands') || []).includes(c.name);
      const perm = val(`permissions.${c.name}`); const cd = val(`cooldowns.${c.name}`);
      const locked = ['config', 'setup'].includes(c.name);
      return `<tr><td><b>/${esc(c.name)}</b><div class="dim small">${esc(c.description)}</div></td>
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
  root.addEventListener('input', (e) => { if (e.target.id === 'cmdSearch') { const q = e.target.value.trim().toLowerCase(); $$('#cmdTable tbody tr').forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; }); } });

  P.systems = () => `<div class="notice">فعّل أو عطّل أي نظام — التغيير يُطبّق على البوت مباشرة بعد الحفظ. الأوامر التابعة لنظام معطّل ترد برسالة توضيحية.</div>
    <div class="grid g2">${S.meta.modules.map((m) => { S.fields[m.path] = { type: 'toggle', path: m.path, label: m.name }; const on = val(m.path) !== false;
      return `<div class="card mod-card${on ? '' : ' off'}" data-field="${esc(m.path)}"><div class="me">${m.emoji}</div><div class="mt"><b>${esc(m.name)}</b><span class="muted small">${esc(m.desc)}</span></div><label class="switch"><input type="checkbox" data-path="${esc(m.path)}" data-type="toggle"${on ? ' checked' : ''}><span></span></label></div>`; }).join('')}</div>`;

  async function messagesList() { if (!S.cache.messages) S.cache.messages = (await api(`/api/guilds/${S.gid}/messages`)).messages; return S.cache.messages; }
  const msgVal = (m) => m.custom ?? m.default;
  function previewVars() { const u = S.me.user; return { user: `<@${u.id}>`, username: u.username, server: S.dc.guild.name, count: S.cache.memberCount || 128, id: u.id }; }

  P.welcome = async () => {
    const msgs = await messagesList();
    const get = (k) => msgs.find((m) => m.key === k);
    const editor = (k, label, rows = 3) => { const m = get(k); return `<div class="field stack"><div><div class="lbl">${label} ${m.custom != null ? '<span class="badge ok">مخصص</span>' : ''}</div><div class="help">المتغيرات: {user} {username} {server} {count} {id}</div></div><div class="ctl"><textarea rows="${rows}" data-msg="${esc(k)}">${esc(msgVal(m))}</textarea><div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" data-msg-save="${esc(k)}">💾 حفظ النص</button><button class="btn btn-sm btn-ghost" data-msg-reset="${esc(k)}">↩️ الافتراضي</button></div></div></div>`; };
    S.onDraft = () => updateWelcomePreview();
    setTimeout(updateWelcomePreview, 0);
    return `<div class="grid g2"><div>${card('⚙️ الإعدادات', F('toggle', 'welcome.enabled', 'تفعيل رسالة الترحيب') + F('channel', 'channels.welcome', 'قناة الترحيب') + F('toggle', 'welcome.dm', 'إرسال رسالة خاصة للعضو') + F('toggle', 'welcome.card', '🖼️ بطاقة ترحيب مصممة (صورة العضو، اسمه، رقمه واسم السيرفر)') + F('text', 'welcome.image', 'صورة الترحيب (رابط https)', { url: true, max: 500, placeholder: 'https://…/banner.png' }) + F('roles', 'roles.autoJoin', 'رتب تلقائية عند الدخول') + F('toggle', 'leave.enabled', 'تفعيل رسالة المغادرة') + F('channel', 'channels.leave', 'قناة المغادرة'))}</div>
      <div>${card('👁️ معاينة مباشرة', '<div id="wPreview"></div>')}</div></div>
      ${card('✍️ نصوص الرسائل', editor('welcome.title', 'عنوان الترحيب', 2) + editor('welcome.message', 'نص الترحيب', 5) + editor('welcome.footer', 'التذييل', 2) + editor('welcome.dm', 'الرسالة الخاصة', 3) + editor('leave.message', 'رسالة المغادرة', 3))}`;
  };
  function updateWelcomePreview() {
    const el = $('#wPreview'); if (!el) return;
    const v = previewVars(); const txt = (k) => { const t = $(`[data-msg="${k}"]`); return t ? t.value : ''; };
    const img = val('welcome.image');
    el.innerHTML = `<div class="dc-preview"><div class="dc-msg"><span class="avatar">🤖</span><div style="flex:1;min-width:0"><span class="dc-name">البوت</span><span class="dc-bot">BOT</span>
      <div>${md('{user}', v)}</div><div class="dc-embed"><div class="thumb"></div><div class="t">${md(txt('welcome.title'), v)}</div><div class="d">${md(txt('welcome.message'), v)}</div>${img && /^https:\/\//.test(img) ? `<img class="big" src="${esc(img)}" alt="">` : ''}<div class="f">${md(txt('welcome.footer'), v)}</div></div></div></div>
      <div class="dim small" style="margin-top:12px">رسالة المغادرة:</div><div class="dc-embed" style="border-color:#f1c40f"><div class="d">${md(txt('leave.message'), v)}</div></div></div>`;
  }
  root.addEventListener('input', (e) => { if (e.target.dataset.msg) { updateWelcomePreview(); const p = e.target.closest('.msg-item')?.querySelector('.pv'); if (p) p.innerHTML = md(e.target.value, previewVars()); } });
  root.addEventListener('click', async (e) => {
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
    const warns = m.warns.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>العضو</th><th>السبب</th><th>التاريخ</th><th></th></tr></thead><tbody>${m.warns.map((w) => `<tr><td>${w.id}</td><td>${who(w)}</td><td>${esc(w.reason || '—')}</td><td class="small muted">${fmtDate(w.created_at)}</td><td><button class="btn btn-sm btn-danger" data-del-warn="${w.id}">حذف</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد تحذيرات 🎉</div>';
    const cases = m.cases.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>الإجراء</th><th>العضو</th><th>السبب</th><th>التاريخ</th></tr></thead><tbody>${m.cases.map((c) => `<tr><td>${c.id}</td><td><span class="badge warn">${esc(c.action)}</span></td><td>${who(c)}</td><td>${esc(c.reason || '—')}</td><td class="small muted">${fmtDate(c.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد إجراءات</div>';
    return `<div class="grid g2">${card('🛡️ الفلتر التلقائي', F('toggle', 'automod.enabled', 'تفعيل الفلتر') + F('toggle', 'automod.antiSpam', 'منع السبام') + F('num', 'automod.spamMessages', 'عدد الرسائل', { min: 2, max: 30 }) + F('num', 'automod.spamSeconds', 'خلال (ثوانٍ)', { min: 1, max: 60 })
        + F('toggle', 'automod.antiLinks', 'منع الروابط') + F('toggle', 'automod.antiInvites', 'منع دعوات ديسكورد') + F('num', 'automod.maxMentions', 'أقصى منشن في رسالة', { min: 1, max: 50 })
        + F('num', 'automod.timeoutAfterWarns', 'تايم أوت تلقائي بعد (تحذيرات)', { min: 0, max: 20, help: '0 = معطّل' }) + F('num', 'automod.timeoutMinutes', 'مدة التايم أوت (دقائق)', { min: 1, max: 40320 }))}
      <div>${card('🚫 الكلمات والروابط', F('tags', 'automod.bannedWords', 'الكلمات الممنوعة', { max: 50, help: 'يدعم تطبيع الحروف العربية (أ/ا/إ، ة/ه…)' }) + F('tags', 'automod.allowedDomains', 'النطاقات المسموحة', { placeholder: 'youtube.com' }) + F('roles', 'automod.bypassRoles', 'رتب مستثناة من الفلتر'))}
      ${card('📢 قنوات', F('channel', 'channels.modLogs', 'سجل الرقابة') + F('channel', 'channels.reports', 'قناة البلاغات'))}</div></div>
      ${card('⚠️ آخر التحذيرات', warns)}
      <div class="grid g2">${card('📈 الأكثر تحذيراً', m.topWarned.length ? m.topWarned.map((r) => `<div class="row" style="justify-content:space-between;margin-bottom:6px">${who(r)}<span class="badge bad">${r.c}</span></div>`).join('') : '<div class="empty">—</div>')}
      ${card('🚨 بلاغات معلقة', m.reports.length ? m.reports.map((r) => `<div style="margin-bottom:8px">${who(r)}<div class="muted small">${esc(r.reason || '')} • ${fmtDate(r.created_at)}</div></div>`).join('') : '<div class="empty">لا توجد بلاغات</div>')}</div>
      ${card('📋 آخر إجراءات الرقابة', cases)}`;
  };
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del-warn]'); if (!b) return;
    if (!confirm('حذف هذا التحذير؟')) return;
    try { await api(`/api/guilds/${S.gid}/warns/${b.dataset.delWarn}`, { method: 'DELETE' }); toast('🗑️ تم حذف التحذير'); renderPage(true); } catch (err) { toast(`❌ ${err.message}`, 'bad'); }
  });

  P.tickets = async () => {
    const t = await api(`/api/guilds/${S.gid}/tickets`);
    return `<div class="grid g3"><div class="card stat"><span class="ico">🎫</span><span class="v">${num(t.stats.total)}</span><span class="l">كل التذاكر</span></div><div class="card stat"><span class="ico">🟢</span><span class="v">${num(t.stats.open)}</span><span class="l">مفتوحة</span></div><div class="card stat"><span class="ico">✅</span><span class="v">${num((t.stats.total || 0) - (t.stats.open || 0))}</span><span class="l">مغلقة</span></div></div>
      <div class="notice" style="margin-top:16px">لإرسال لوحة فتح التذاكر في قناة: <code>/setup tickets</code></div>
      ${card('⚙️ إعدادات التذاكر', F('toggle', 'tickets.enabled', 'تفعيل التذاكر') + F('channel', 'categories.tickets', 'تصنيف التذاكر', { kind: 'category' }) + F('channel', 'channels.transcripts', 'قناة نسخ المحادثات') + F('roles', 'tickets.supportRoles', 'رتب الدعم') + F('tags', 'tickets.categories', 'أقسام التذاكر', { max: 32 }) + F('num', 'tickets.maxOpen', 'أقصى تذاكر مفتوحة لكل عضو', { min: 1, max: 10 }))}`;
  };

  P.logs = async () => {
    const l = await api(`/api/guilds/${S.gid}/logs`);
    const ev = [['messages', '💬 الرسائل'], ['members', '👥 الأعضاء'], ['moderation', '🛡️ الرقابة'], ['voice', '🔊 الصوت'], ['roles', '🎭 الرتب'], ['channels', '# القنوات'], ['server', '🏠 السيرفر']];
    return `<div class="grid g2">${card('📜 إعدادات السجلات', F('toggle', 'logging.enabled', 'تفعيل السجلات') + F('channel', 'channels.logs', 'قناة السجلات') + F('channel', 'channels.modLogs', 'قناة سجل الرقابة'))}
      ${card('🎛️ ما الذي يُسجّل؟', ev.map(([k, n]) => F('toggle', `logging.events.${k}`, n)).join(''))}</div>
      ${card('🕘 سجل تغييرات لوحة التحكم', l.audit.length ? `<div class="table-wrap"><table><thead><tr><th>المستخدم</th><th>الإجراء</th><th>التفاصيل</th><th>الوقت</th></tr></thead><tbody>${l.audit.map((a) => `<tr><td>${esc(a.user_name)}</td><td><span class="badge">${esc(a.action)}</span></td><td class="small muted" dir="ltr" style="text-align:right">${esc(a.detail || '')}</td><td class="small muted">${fmtDate(a.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد تغييرات بعد</div>')}
      ${card('🛡️ آخر إجراءات الرقابة', l.cases.length ? `<div class="table-wrap"><table><tbody>${l.cases.map((c) => `<tr><td>#${c.id}</td><td><span class="badge warn">${esc(c.action)}</span></td><td>${who(c)}</td><td>${esc(c.reason || '—')}</td><td class="small muted">${fmtDate(c.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">—</div>')}`;
  };

  P.backups = async () => {
    const b = await api(`/api/guilds/${S.gid}/backups`);
    return `<div class="notice warn">⚠️ الاستعادة تستبدل بيانات هذا السيرفر بالكامل (أو الإعدادات فقط إن اخترت ذلك). أنشئ نسخة قبلها.</div>
      ${card('💾 النسخ الاحتياطية', `<div class="row" style="margin-bottom:14px"><button class="btn btn-primary" id="bkCreate">➕ إنشاء نسخة الآن</button>
        <label class="row small"><input type="checkbox" id="bkSettingsOnly"> الإعدادات والرسائل فقط</label></div>
        ${b.backups.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>الملف</th><th>التاريخ</th><th></th></tr></thead><tbody>${b.backups.map((x) => `<tr><td>${x.id}</td><td class="small" dir="ltr">${esc(x.file)}</td><td class="small muted">${fmtDate(x.created_at)}</td><td class="row"><a class="btn btn-sm" href="/api/guilds/${S.gid}/backups/${x.id}/download">⬇️ تحميل</a><button class="btn btn-sm btn-danger" data-restore="${x.id}">♻️ استعادة</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد نسخ بعد</div>'}`)}
      ${card('📤 استعادة من ملف', '<p class="muted small">ارفع ملف JSON تم تحميله سابقاً من هذه اللوحة أو من أمر /backup.</p><input type="file" id="bkFile" accept="application/json,.json"><div style="margin-top:10px"><button class="btn btn-danger" id="bkUpload">♻️ استعادة من الملف</button></div>')}`;
  };
  root.addEventListener('click', async (e) => {
    const t = e.target;
    const settingsOnly = $('#bkSettingsOnly')?.checked || false;
    try {
      if (t.id === 'bkCreate') { t.disabled = true; await api(`/api/guilds/${S.gid}/backups`, { method: 'POST', body: {} }); toast('✅ تم إنشاء النسخة'); renderPage(true); }
      const r = t.closest('[data-restore]');
      if (r && confirm(`استعادة النسخة #${r.dataset.restore}${settingsOnly ? ' (الإعدادات فقط)' : ''}؟ سيتم استبدال البيانات الحالية.`)) {
        const res = await api(`/api/guilds/${S.gid}/backups/restore`, { method: 'POST', body: { backupId: Number(r.dataset.restore), settingsOnly } });
        toast(`✅ تمت الاستعادة (${res.tables} جدول)`); await loadGuild(S.gid); renderPage(true);
      }
      if (t.id === 'bkUpload') {
        const f = $('#bkFile').files[0]; if (!f) return toast('اختر ملفاً أولاً', 'bad');
        if (f.size > 8e6) return toast('الملف كبير جداً', 'bad');
        const data = JSON.parse(await f.text());
        if (!confirm('استعادة البيانات من هذا الملف؟ سيتم استبدال البيانات الحالية.')) return;
        const res = await api(`/api/guilds/${S.gid}/backups/restore`, { method: 'POST', body: { data, settingsOnly } });
        toast(`✅ تمت الاستعادة (${res.tables} جدول)`); await loadGuild(S.gid); renderPage(true);
      }
    } catch (err) { toast(`❌ ${err.message}`, 'bad'); if (t.id === 'bkCreate') t.disabled = false; }
  });

  P.leveling = async () => {
    const lr = (await api(`/api/guilds/${S.gid}/level-roles`)).levelRoles;
    const d = S.meta.defaults.xp;
    return `<div class="grid g2">${card('⭐ إعدادات المستويات', F('toggle', 'leveling.enabled', 'تفعيل نظام المستويات') + F('toggle', 'leveling.announce', 'الإعلان عند رفع المستوى') + F('channel', 'channels.levelUp', 'قناة الإعلانات', { help: 'فارغ = نفس القناة' }) + F('toggle', 'leveling.stackRoles', 'الاحتفاظ برتب المستويات السابقة') + F('channels', 'leveling.noXpChannels', 'قنوات بدون XP'))}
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
      ${card('🎁 المكافآت', '<p class="muted small">فارغ = القيمة الافتراضية.</p>' + F('num', 'rates.daily', 'المكافأة اليومية', { min: 0, max: 1e6, placeholder: e.dailyAmount }) + F('num', 'rates.streakBonus', 'إضافة لكل يوم متتالي', { min: 0, max: 1e5, placeholder: e.dailyStreakBonus }) + F('num', 'rates.streakMax', 'أقصى أيام للسلسلة', { min: 0, max: 365, placeholder: e.dailyStreakMax }) + F('num', 'rates.weekly', 'المكافأة الأسبوعية', { min: 0, max: 1e7, placeholder: e.weeklyAmount }))}</div>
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
    document.body.appendChild(bg);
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
    if (del && confirm('حذف هذا العنصر من المتجر؟')) { try { await api(`/api/guilds/${S.gid}/shop/${del.dataset.shopDel}`, { method: 'DELETE' }); toast('🗑️ تم الحذف'); renderPage(true); } catch (err) { toast(`❌ ${err.message}`, 'bad'); } }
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
    + `<div class="notice" style="margin-top:16px">🪂 فورت نايت: أخبار ونسخ التحديث عبر fortnite-api.com${S.meta.fortniteStats ? ' • إحصائيات اللاعبين مفعّلة ✅' : ''}<br>⚽ eFootball • 🥅 EA FC • 🚗 GTA • 🛹 skate. • 🔥 Free Fire: أخبار عبر RSS. يمكنك فحص المصادر يدوياً بـ <code>/news check</code>.</div>`;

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
      + (list.length > 40 ? `<div class="empty">يظهر 40 من ${list.length} — استخدم البحث للتصفية</div>` : '') + (list.length ? '' : '<div class="empty">لا نتائج</div>');
  }
  root.addEventListener('input', (e) => { if (e.target.id === 'msgQ') { S.cache.msgFilter.q = e.target.value; renderMsgList(); } });
  root.addEventListener('change', (e) => { if (e.target.id === 'msgGroup') { S.cache.msgFilter.group = e.target.value; renderMsgList(); } if (e.target.id === 'msgCustom') { S.cache.msgFilter.customOnly = e.target.checked; renderMsgList(); } });

  // ------------------------------------------------------------------ shell / routing
  function renderUserBox() {
    const box = $('#userBox');
    if (!S.me?.authenticated) { box.innerHTML = S.me?.loginConfigured ? `<a class="btn btn-sm btn-primary" href="/auth/login">تسجيل الدخول</a>` : ''; return; }
    const u = S.me.user;
    box.innerHTML = `<div class="user-chip"><span class="uname">${esc(u.globalName || u.username)}</span>${userAvatar(u)}<button class="icon-btn" id="logoutBtn" title="تسجيل الخروج" style="width:32px;height:32px;border-radius:50%">⎋</button></div>`;
    $('#logoutBtn').addEventListener('click', async () => { try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ } location.href = '/'; });
  }
  function renderLogin() {
    $('#menuBtn').classList.add('hidden'); renderUserBox();
    const notConf = !S.me?.loginConfigured;
    const next = encodeURIComponent(`/${location.hash || ''}`);
    root.innerHTML = `<div class="hero"><div class="hero-emoji" style="font-size:4rem">🎮</div><h1>لوحة تحكم <span style="background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent">بوت الألعاب</span></h1>
      <p>تحكم في كل أنظمة البوت لسيرفرك — فورت نايت، eFootball، EA FC، GTA، سكيت وفري فاير — من أي جهاز، حتى من جوالك.</p>
      ${notConf ? '<div class="card" style="max-width:520px;margin:0 auto"><h3>🔐 تسجيل الدخول غير مُعدّ بعد</h3><p class="muted">يحتاج المالك إلى إضافة Client Secret للتطبيق. <a href="/login-not-configured">التفاصيل</a></p></div>'
        : `<a class="btn btn-discord" href="/auth/login?next=${next}">تسجيل الدخول عبر ديسكورد</a><p class="small dim" style="margin-top:14px">نطلب فقط: اسمك وقائمة سيرفراتك (identify, guilds)</p>`}
      ${/login=cancelled/.test(location.hash) ? '<p class="small" style="color:#fca5a5">تم إلغاء تسجيل الدخول.</p>' : ''}</div>
      <div class="guild-grid">${[['🛡️', 'رقابة وفلتر ذكي'], ['⭐', 'مستويات واقتصاد ومتجر'], ['🏆', 'بطولات وكلانات'], ['📰', 'أخبار تلقائية']].map(([e, t]) => `<div class="card guild-card"><div style="font-size:2rem">${e}</div><b>${t}</b></div>`).join('')}</div>`;
  }
  async function renderGuildList() {
    $('#menuBtn').classList.add('hidden');
    root.innerHTML = loader();
    const { guilds } = await api('/api/guilds');
    const ready = guilds.filter((g) => g.botIn); const others = guilds.filter((g) => !g.botIn);
    const cardG = (g) => `<div class="card guild-card">${guildIcon(g)}<div class="gname">${esc(g.name)}</div>${g.botIn ? `<a class="btn btn-primary" href="#/g/${g.id}/overview">⚙️ إدارة</a>` : `<a class="btn" href="${esc(g.inviteUrl)}" target="_blank" rel="noopener">➕ إضافة البوت</a>`}</div>`;
    root.innerHTML = `<div class="hero" style="padding-bottom:10px"><h1>اختر السيرفر</h1><p>تظهر السيرفرات التي تملك فيها صلاحية <b>إدارة السيرفر</b>.</p><button class="btn btn-sm btn-ghost" id="refreshGuilds">🔄 تحديث القائمة</button></div>
      ${ready.length ? `<div class="guild-grid">${ready.map(cardG).join('')}</div>` : ''}
      ${others.length ? `<h3 style="text-align:center;margin:10px 0 16px" class="muted">سيرفرات بدون البوت</h3><div class="guild-grid">${others.map(cardG).join('')}</div>` : ''}
      ${!guilds.length ? '<div class="empty">لا توجد سيرفرات تملك فيها صلاحية الإدارة.</div>' : ''}`;
    $('#refreshGuilds').addEventListener('click', async () => { await api('/api/guilds?refresh=1'); renderGuildList(); });
  }
  async function loadGuild(gid) {
    const [dc, st] = await Promise.all([api(`/api/guilds/${gid}/discord`), api(`/api/guilds/${gid}/settings`)]);
    S.gid = gid; S.dc = dc; S.settings = st.settings; S.eff = st; S.draft = {}; S.cache = {};
    $('#saveBar').classList.remove('show');
  }
  function renderShell() {
    $('#menuBtn').classList.remove('hidden');
    root.innerHTML = `<div class="shell"><aside class="sidebar" id="sidebar"><div class="guild-head">${guildIcon(S.dc.guild)}<div style="min-width:0"><div class="name">${esc(S.dc.guild.name)}</div><a class="small" href="#/">↩ تغيير السيرفر</a></div></div>
      <nav class="nav">${NAV.map(([g, items]) => `<div class="nav-group">${g}</div>${items.map(([id, e, t]) => `<a href="#/g/${S.gid}/${id}" data-nav="${id}"><span class="e">${e}</span>${t}</a>`).join('')}`).join('')}</nav></aside>
      <div class="scrim" id="scrim"></div><main class="content" id="content"></main></div>`;
    $('#scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));
  }
  async function renderPage(keepScroll = false) {
    const content = $('#content'); if (!content) return;
    const y = window.scrollY;
    S.fields = {}; S.onDraft = null;
    $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === S.page));
    content.innerHTML = loader();
    try {
      const html = await P[S.page]();
      content.innerHTML = `<div class="page-head"><h1>${PAGE_TITLES[S.page]}</h1></div>${html}`;
      if (S.page === 'messages') renderMsgList();
      if (S.page === 'welcome') updateWelcomePreview();
      if (keepScroll) window.scrollTo(0, y);
    } catch (e) { content.innerHTML = `<div class="card"><h3>⚠️ تعذّر التحميل</h3><p class="muted">${esc(e.message)}</p><button class="btn" id="retryBtn">إعادة المحاولة</button></div>`; $('#retryBtn')?.addEventListener('click', () => renderPage()); }
  }

  let lastHash = location.hash;
  async function route() {
    if (Object.keys(S.draft).length && !confirm('لديك تغييرات غير محفوظة. المتابعة بدون حفظ؟')) { history.replaceState(null, '', lastHash || '#/'); return; }
    lastHash = location.hash;
    document.body.classList.remove('nav-open');
    S.draft = {}; $('#saveBar').classList.remove('show');
    if (!S.me) S.me = await api('/api/me');
    if (!S.meta) S.meta = await api('/api/meta');
    renderUserBox();
    if (!S.me.authenticated) return renderLogin();
    const m = location.hash.match(/^#\/g\/(\d{17,20})(?:\/(\w+))?/);
    try {
      if (!m) { S.gid = null; return await renderGuildList(); }
      const [, gid, page] = m;
      if (S.gid !== gid || !$('#content')) { root.innerHTML = loader(); await loadGuild(gid); renderShell(); }
      S.page = P[page] ? page : 'overview';
      window.scrollTo(0, 0);
      await renderPage();
    } catch (e) {
      root.innerHTML = `<div class="hero"><div class="hero-emoji">🚫</div><h1>${e.status === 404 ? 'البوت غير موجود في هذا السيرفر' : e.status === 403 ? 'لا تملك صلاحية' : 'حدث خطأ'}</h1><p>${esc(e.message)}</p><a class="btn" href="#/">↩ العودة للسيرفرات</a></div>`;
    }
  }
  $('#menuBtn').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  window.addEventListener('hashchange', route);
  route().catch((e) => { root.innerHTML = `<div class="hero"><h1>⚠️ تعذّر الاتصال</h1><p>${esc(e.message)}</p></div>`; });
})();
