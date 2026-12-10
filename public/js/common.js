// Shared helpers: API calls, toasts, modals, menus, auth dialogs, icons.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export async function api(path, { method = 'GET', body, query } = {}) {
  let url = '/api' + path;
  if (query) {
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== ''));
    if ([...q].length) url += '?' + q;
  }
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function timeAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const hh = Math.round(m / 60); if (hh < 24) return `${hh}h ago`;
  const d = Math.round(hh / 24); if (d < 30) return `${d}d ago`;
  return new Date(t).toLocaleDateString();
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export function throttle(fn, ms) {
  let last = 0, t = null, lastArgs;
  return (...a) => {
    lastArgs = a;
    const now = performance.now();
    if (now - last >= ms) { last = now; fn(...a); }
    else if (!t) t = setTimeout(() => { t = null; last = performance.now(); fn(...lastArgs); }, ms - (now - last));
  };
}

// ---------- toasts ----------
export function toast(text, type = '', opts = {}) {
  let box = $('#toasts');
  if (!box) { box = h('<div id="toasts"></div>'); document.body.append(box); }
  const el = h(`<div class="toast ${type}"><span></span></div>`);
  el.firstChild.textContent = text;
  if (opts.action) {
    const b = h(`<button class="btn sm">${esc(opts.action.label)}</button>`);
    b.onclick = () => { opts.action.run(); el.remove(); };
    el.append(b);
  }
  box.append(el);
  setTimeout(() => el.remove(), opts.ms || (type === 'error' ? 5000 : 2800));
}
export const toastError = e => toast(e?.message || String(e), 'error');

// ---------- modals ----------
export function modal({ title, body = '', buttons = [], wide = false, onOpen } = {}) {
  return new Promise(resolve => {
    const back = h(`<div class="modal-back"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <header><h2></h2><span class="spacer"></span><button class="btn ghost icon sm" data-x aria-label="Close">${ICON.x}</button></header>
      <div class="body"></div><footer></footer></div></div>`);
    $('h2', back).textContent = title || '';
    const bodyEl = $('.body', back);
    if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.append(body);
    const foot = $('footer', back);
    if (!buttons.length) foot.remove();
    const close = v => { back.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const ctx = { el: back, body: bodyEl, close, error: msg => { const e = $('.error', back); if (e) e.textContent = msg || ''; } };
    for (const b of buttons) {
      const btn = h(`<button class="btn ${b.class || ''}">${esc(b.label)}</button>`);
      btn.onclick = async () => {
        if (!b.run) return close(b.value);
        btn.disabled = true;
        try { const r = await b.run(ctx); if (r !== false) close(r === undefined ? b.value : r); }
        catch (e) { ctx.error(e.message); }
        finally { btn.disabled = false; }
      };
      if (b.default) btn.dataset.default = '1';
      foot.append(btn);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
        const d = $('[data-default]', back);
        if (d) { e.preventDefault(); e.stopPropagation(); d.click(); }
      }
    }
    document.addEventListener('keydown', onKey, true);
    $('[data-x]', back).onclick = () => close(null);
    back.addEventListener('mousedown', e => { if (e.target === back) close(null); });
    document.body.append(back);
    onOpen?.(ctx);
    setTimeout(() => $('input:not([type=checkbox]):not([type=radio]), textarea', bodyEl)?.focus(), 30);
  });
}

export async function prompt(title, { value = '', placeholder = '', label = '', okLabel = 'OK', multiline = false } = {}) {
  const field = multiline
    ? `<textarea name="v" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input type="text" name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="600">`;
  return modal({
    title,
    body: `<label class="field">${label ? `<span>${esc(label)}</span>` : ''}${field}</label>`,
    buttons: [{ label: 'Cancel', value: null }, { label: okLabel, class: 'primary', default: true, run: ({ el }) => $('[name=v]', el).value }],
    onOpen: ({ el }) => setTimeout(() => $('[name=v]', el)?.select(), 40),
  });
}

export function confirmBox(title, text, { okLabel = 'Confirm', danger = false } = {}) {
  return modal({
    title, body: `<p>${esc(text)}</p>`,
    buttons: [{ label: 'Cancel', value: false }, { label: okLabel, class: danger ? 'danger' : 'primary', value: true, default: true }],
  }).then(v => !!v);
}

// ---------- context menu ----------
let openMenu = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }
export function menu(anchorOrPoint, items) {
  closeMenu();
  const el = h('<div class="menu" role="menu"></div>');
  for (const it of items) {
    if (it === '-') { el.append(h('<hr>')); continue; }
    if (!it || it.hidden) continue;
    const b = h(`<button class="${it.danger ? 'danger' : ''}">${it.icon ? ICON[it.icon] || '' : ''}<span></span>${it.kb ? `<span class="kb">${esc(it.kb)}</span>` : ''}</button>`);
    b.querySelector('span').textContent = it.label;
    b.onclick = e => { e.stopPropagation(); closeMenu(); it.run?.(); };
    el.append(b);
  }
  document.body.append(el);
  let x, y;
  if (anchorOrPoint instanceof Element) {
    const r = anchorOrPoint.getBoundingClientRect();
    x = r.right - el.offsetWidth; y = r.bottom + 6;
    if (x < 8) x = r.left;
  } else ({ x, y } = anchorOrPoint);
  x = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8));
  y = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8));
  el.style.left = x + 'px'; el.style.top = y + 'px';
  openMenu = el;
  setTimeout(() => document.addEventListener('mousedown', function off(e) {
    if (!el.contains(e.target)) { closeMenu(); document.removeEventListener('mousedown', off); }
  }), 0);
  return el;
}

// ---------- tooltips (data-tip) ----------
export function installTooltips() {
  let tip = null, timer = null;
  document.addEventListener('mouseover', e => {
    const t = e.target.closest('[data-tip]');
    clearTimeout(timer); tip?.remove(); tip = null;
    if (!t) return;
    timer = setTimeout(() => {
      tip = h('<div class="tip"></div>');
      tip.textContent = t.dataset.tip;
      document.body.append(tip);
      const r = t.getBoundingClientRect();
      const side = t.dataset.tipSide || 'bottom';
      let x = side === 'right' ? r.right + 8 : r.left + r.width / 2 - tip.offsetWidth / 2;
      let y = side === 'right' ? r.top + r.height / 2 - tip.offsetHeight / 2 : r.bottom + 6;
      x = Math.max(6, Math.min(x, innerWidth - tip.offsetWidth - 6));
      if (y + tip.offsetHeight > innerHeight) y = r.top - tip.offsetHeight - 6;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    }, 350);
  });
  document.addEventListener('mousedown', () => { clearTimeout(timer); tip?.remove(); tip = null; });
}

// ---------- auth ----------
export const auth = { user: null };

export async function loadMe() {
  try { auth.user = (await api('/auth/me')).user; } catch { auth.user = null; }
  return auth.user;
}

export function avatarHtml(u, cls = '') {
  const name = u?.displayName || u?.name || '?';
  return `<span class="avatar ${cls}" style="background:${esc(u?.color || '#999')}" title="${esc(name)}">${esc(name.slice(0, 1))}</span>`;
}

export function authDialog(mode = 'login') {
  const body = h(`<div>
    <div class="seg" style="margin-bottom:8px"><button data-m="login">Sign in</button><button data-m="register">Create account</button></div>
    <form autocomplete="on">
      <label class="field"><span>Username</span><input type="text" name="username" autocomplete="username" required maxlength="20"></label>
      <label class="field reg"><span>Display name <em class="muted">(optional)</em></span><input type="text" name="displayName" maxlength="32"></label>
      <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
      <label class="field reg"><span>Confirm password</span><input type="password" name="password2" autocomplete="new-password"></label>
      <div class="error"></div>
      <p class="small muted reg">No email needed. Pick a password you'll remember: there is no email reset (an admin can't see it either).</p>
    </form></div>`);
  const setMode = m => {
    mode = m;
    $$('.seg button', body).forEach(b => b.classList.toggle('on', b.dataset.m === m));
    $$('.reg', body).forEach(e => e.classList.toggle('hidden', m !== 'register'));
    $('[name=password]', body).autocomplete = m === 'register' ? 'new-password' : 'current-password';
  };
  $$('.seg button', body).forEach(b => b.onclick = e => { e.preventDefault(); setMode(b.dataset.m); });
  setMode(mode);
  $('form', body).onsubmit = e => { e.preventDefault(); $('.modal footer .primary')?.click(); };
  return modal({
    title: 'Welcome to Vibenite', body,
    buttons: [{
      label: 'Continue', class: 'primary', default: true,
      run: async () => {
        const f = Object.fromEntries(new FormData($('form', body)));
        if (mode === 'register' && f.password !== f.password2) throw new Error('Passwords do not match.');
        const { user } = await api(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: f });
        auth.user = user;
        toast(mode === 'login' ? `Welcome back, ${user.displayName}!` : `Account created. Welcome, ${user.displayName}!`, 'ok');
        return user;
      },
    }],
  });
}

export function accountDialog() {
  const u = auth.user;
  const body = h(`<div>
    <label class="field"><span>Display name</span><input type="text" name="displayName" maxlength="32" value="${esc(u.displayName)}"></label>
    <label class="field"><span>Cursor / avatar colour</span><input type="color" name="color" value="${esc(u.color)}" style="width:60px;height:34px;border:0;background:none"></label>
    <p class="small muted">Signed in as <b>@${esc(u.username)}</b>${u.isAdmin ? ' · <span class="badge edit">admin</span>' : ''}</p>
    <details><summary class="small" style="cursor:pointer">Change password</summary>
      <label class="field"><span>Current password</span><input type="password" name="current" autocomplete="current-password"></label>
      <label class="field"><span>New password</span><input type="password" name="next" autocomplete="new-password"></label>
      <button class="btn sm" data-pw>Update password</button>
    </details>
    <details style="margin-top:10px"><summary class="small" style="cursor:pointer;color:var(--danger)">Delete account</summary>
      <p class="small muted">Deletes your account and every map you own. This can't be undone.</p>
      <label class="field"><span>Password</span><input type="password" name="delpw" autocomplete="current-password"></label>
      <button class="btn sm danger" data-del>Delete my account</button>
    </details>
    <div class="error"></div></div>`);
  $('[data-pw]', body).onclick = async () => {
    try {
      await api('/auth/password', { method: 'POST', body: { current: $('[name=current]', body).value, next: $('[name=next]', body).value } });
      toast('Password updated. Other devices were signed out.', 'ok');
    } catch (e) { $('.error', body).textContent = e.message; }
  };
  $('[data-del]', body).onclick = async () => {
    if (!await confirmBox('Delete account?', 'All of your maps will be deleted.', { danger: true, okLabel: 'Delete' })) return;
    try { await api('/auth/me', { method: 'DELETE', body: { password: $('[name=delpw]', body).value } }); location.href = '/'; }
    catch (e) { $('.error', body).textContent = e.message; }
  };
  return modal({
    title: 'Your account', body,
    buttons: [{ label: 'Close', value: null }, {
      label: 'Save', class: 'primary', default: true,
      run: async () => {
        const { user } = await api('/auth/me', { method: 'PATCH', body: { displayName: $('[name=displayName]', body).value, color: $('[name=color]', body).value } });
        auth.user = user; toast('Saved', 'ok'); return user;
      },
    }],
  });
}

export async function logout() {
  await api('/auth/logout', { method: 'POST' });
  auth.user = null;
}

// ---------- UI icons (inline SVG, stroke = currentColor) ----------
const sv = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const ICON = {
  x: sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  plus: sv('<path d="M12 5v14M5 12h14"/>'),
  select: sv('<path d="M5 3l14 8-6 2-3 6z"/>'),
  pen: sv('<path d="M3 21c3-1 4-4 7-7s6-5 8-7l-2-2c-2 2-4 5-7 8s-6 4-7 7z"/>'),
  line: sv('<path d="M5 19L19 5"/>'),
  arrow: sv('<path d="M5 19L19 5M10 5h9v9"/>'),
  path: sv('<circle cx="5" cy="18" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="19" cy="15" r="2"/><path d="M6.5 16.5l4-6.5M13.5 9.5l4 4"/>'),
  polygon: sv('<path d="M12 3l8 6-3 11H7L4 9z"/>'),
  rect: sv('<rect x="4" y="5" width="16" height="14" rx="1"/>'),
  circle: sv('<circle cx="12" cy="12" r="8"/>'),
  text: sv('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
  pin: sv('<path d="M12 21s-6-6-6-11a6 6 0 0112 0c0 5-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>'),
  measure: sv('<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>'),
  bus: sv('<rect x="4" y="4" width="16" height="13" rx="2"/><path d="M4 11h16M8 21v-4M16 21v-4"/>'),
  eraser: sv('<path d="M20 20H9l-5-5 10-10 7 7-6 6"/><path d="M9 9l6 6"/>'),
  ping: sv('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8" opacity=".5"/>'),
  undo: sv('<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>'),
  redo: sv('<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h3"/>'),
  trash: sv('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  eye: sv('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: sv('<path d="M3 3l18 18M10.6 5.1A10 10 0 0112 5c6 0 10 7 10 7a17 17 0 01-3.2 3.9M6.5 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 004.2-.9"/>'),
  lock: sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>'),
  unlock: sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 017.5-2"/>'),
  share: sv('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>'),
  copy: sv('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>'),
  download: sv('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'),
  upload: sv('<path d="M12 21V9M7 14l5-5 5 5M4 3h16"/>'),
  image: sv('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  history: sv('<path d="M3 12a9 9 0 109-9 9 9 0 00-7 3.3L3 8"/><path d="M3 3v5h5M12 7v5l3 3"/>'),
  more: sv('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  menu: sv('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  chat: sv('<path d="M21 12a8 8 0 01-12 7l-5 1 1-4a8 8 0 1116-4z"/>'),
  layers: sv('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
  fire: sv('<path d="M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-4 5-4 7-1-1-2-2-2-4-2 2-3 5-3 9 0 4 3 7 7 7z"/>'),
  target: sv('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'),
  star: sv('<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.3L12 17.5 6.5 20.4l1-6.3L3 9.7l6.2-.9z"/>'),
  starFill: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.3L12 17.5 6.5 20.4l1-6.3L3 9.7l6.2-.9z"/></svg>',
  search: sv('<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5"/>'),
  user: sv('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>'),
  logout: sv('<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>'),
  home: sv('<path d="M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/>'),
  grid: sv('<path d="M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"/>'),
  fit: sv('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  help: sv('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17h.01"/>'),
  edit: sv('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>'),
  dup: sv('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 00-2-2H5a2 2 0 00-2 2v9a2 2 0 002 2h3"/>'),
  save: sv('<path d="M5 3h11l5 5v11a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z"/><path d="M7 3v6h9M7 21v-7h10v7"/>'),
  link: sv('<path d="M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1"/>'),
  chart: sv('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  data: sv('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
  follow: sv('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3" fill="currentColor"/>'),
  zone: sv('<circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="4"/>'),
  globe: sv('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>'),
  front: sv('<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M4 16V4h12"/>'),
  back: sv('<rect x="4" y="4" width="12" height="12" rx="1"/><path d="M20 8v12H8"/>'),
};
