// Editor chrome: tool rail, style bar, selection panel, top bar, presence, chat, banner, context menus.
import { S, emit, on, canEdit, shapeLabel, SHAPE_NAMES, uid } from './state.js';
import { map, ll, fmtMeters, polyLength, metersPerPx, gridCell, nearestPoi, fitMap } from './mapview.js';
import { TOOLS, setTool, editLabel, selectIds, pointer, newShape } from './tools.js';
import { isArea, areaPx, containsPoint, centroid, shapeBounds } from './shapes.js';
import { commit, patchShapes, deleteShapes, previewUpdate, commitFrom, addShapes, undo, redo, canUndo, canRedo } from './ops.js';
import { countsIn, worldView, bulkDeleteInSelection } from './world.js';
import { markerSvg, PIN_ICONS } from './icons.js';
import { setFollow, getFollow, sendChat } from './collab.js';
import { renameShape, zoomTo } from './sidebar.js';
import { $, $$, h, esc, ICON, menu, toast, avatarHtml, timeAgo } from '../common.js';

export const COLORS = ['#ffd23f', '#ff5370', '#4ee08a', '#3fa9ff', '#b388ff', '#ff9f43', '#ffffff', '#00e5ff', '#ff4fd8'];
const clone = o => JSON.parse(JSON.stringify(o));

// ---------------- tool rail ----------------
export function renderToolrail() {
  const rail = $('#toolrail');
  rail.innerHTML = '';
  for (const t of TOOLS) {
    if (t === '-') { rail.append(h('<hr>')); continue; }
    const disabled = !canEdit() && !['select', 'measure', 'ping'].includes(t.id);
    const b = h(`<button data-tool="${t.id}" data-tip="${esc(t.name)}  (${t.key})" data-tip-side="right" ${disabled ? 'disabled' : ''}>${ICON[t.icon]}<span class="kbd">${t.key}</span></button>`);
    b.onclick = () => setTool(t.id);
    rail.append(b);
  }
  rail.append(h('<hr>'));
  const u = h(`<button data-tip="Undo (Ctrl+Z)" data-tip-side="right" id="railUndo">${ICON.undo}</button>`); u.onclick = undo;
  const r = h(`<button data-tip="Redo (Ctrl+Y)" data-tip-side="right" id="railRedo">${ICON.redo}</button>`); r.onclick = redo;
  const hp = h(`<button data-tip="Shortcuts (?)" data-tip-side="right">${ICON.help}</button>`); hp.onclick = () => emit('help');
  rail.append(u, r, hp);
  markTool();
  markHistory();
}
function markTool() { $$('#toolrail [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === S.tool)); }
function markHistory() {
  const u = $('#railUndo'), r = $('#railRedo');
  if (u) u.disabled = !canUndo() || !canEdit();
  if (r) r.disabled = !canRedo() || !canEdit();
}

// ---------------- style bar ----------------
const STYLE_TOOLS = new Set(['pen', 'line', 'arrow', 'path', 'polygon', 'rect', 'circle', 'text', 'pin', 'bus']);
let styleBefore = null;

function selectedEditable() { return canEdit() ? [...S.selection].map(id => S.shapes.get(id)).filter(s => s && !s.locked) : []; }

export function renderStylebar() {
  const bar = $('#stylebar');
  const sel = selectedEditable();
  const tool = S.tool;
  const show = (STYLE_TOOLS.has(tool) && canEdit()) || sel.length;
  bar.classList.toggle('hidden', !show);
  if (!show) return;
  // when shapes are selected, the bar edits them; else it sets defaults for new shapes
  const types = sel.length ? new Set(sel.map(s => s.type)) : new Set([{ pen: 'freehand' }[tool] || tool]);
  const st = sel.length ? sel[0].style : S.style;
  const has = (...t) => t.some(x => types.has(x));
  const areaish = has('polygon', 'rect', 'circle', 'zone');
  const lineish = has('freehand', 'line', 'arrow', 'path', 'polygon', 'rect', 'circle', 'bus', 'measure', 'zone');
  bar.innerHTML = `
    ${sel.length ? `<span class="hint">${sel.length > 1 ? sel.length + ' selected' : esc(SHAPE_NAMES[sel[0].type])}</span><span class="sep"></span>` : ''}
    <div class="swatches">${COLORS.map((c, i) => `<button class="swatch ${st.color.toLowerCase() === c ? 'on' : ''}" style="background:${c}" data-c="${c}" data-tip="${i + 1}"></button>`).join('')}
      <input type="color" class="custom" value="${esc(st.color.slice(0, 7))}" data-tip="Custom colour"></div>
    ${lineish ? `<span class="sep"></span><label class="grp">Width<input type="range" min="1" max="20" value="${st.weight}" data-k="weight"></label>
      <div class="seg" data-dash>${[['', 'Solid'], ['dash', 'Dash'], ['dot', 'Dot']].map(([v, n]) => `<button data-v="${v}" class="${st.dash === v ? 'on' : ''}">${n}</button>`).join('')}</div>` : ''}
    ${areaish ? `<span class="sep"></span><label class="grp">Fill<input type="range" min="0" max="1" step="0.05" value="${st.fillOpacity}" data-k="fillOpacity"></label>` : ''}
    <span class="sep"></span><label class="grp">Opacity<input type="range" min="0.1" max="1" step="0.05" value="${st.opacity}" data-k="opacity"></label>
    ${has('text') ? `<span class="sep"></span><label class="grp">Size<input type="range" min="10" max="64" value="${st.fontSize}" data-k="fontSize"></label>` : ''}
    ${has('path') ? `<span class="sep"></span><label class="grp"><input type="checkbox" data-arrow ${st.arrow ? 'checked' : ''}> Arrow</label>` : ''}
    ${has('pin') ? `<span class="sep"></span><label class="grp">Icon<select data-icon>${Object.entries(PIN_ICONS).map(([k, v]) => `<option value="${k}" ${st.icon === k ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>` : ''}`;

  const apply = (patch, live) => {
    if (!sel.length) { Object.assign(S.style, patch); localStorage.setItem('vn.style', JSON.stringify(S.style)); if (!live) renderStylebar(); return; }
    if (live) {
      if (!styleBefore) styleBefore = sel.map(clone);
      previewUpdate(sel.map(s => ({ ...clone(S.shapes.get(s.id)), style: { ...S.shapes.get(s.id).style, ...patch } })));
    } else {
      if (styleBefore) { const b = styleBefore; styleBefore = null; previewUpdate(sel.map(s => ({ ...clone(S.shapes.get(s.id)), style: { ...S.shapes.get(s.id).style, ...patch } }))); commitFrom(b); }
      else patchShapes(sel.map(s => s.id), s => Object.assign(s.style, patch));
    }
  };
  $$('[data-c]', bar).forEach(b => b.onclick = () => apply({ color: b.dataset.c, fill: b.dataset.c }));
  const cc = $('.custom', bar);
  cc.oninput = () => apply({ color: cc.value, fill: cc.value }, true);
  cc.onchange = () => apply({ color: cc.value, fill: cc.value });
  $$('[data-k]', bar).forEach(r => {
    r.oninput = () => apply({ [r.dataset.k]: +r.value }, true);
    r.onchange = () => apply({ [r.dataset.k]: +r.value });
  });
  $$('[data-dash] button', bar).forEach(b => b.onclick = () => apply({ dash: b.dataset.v }));
  $('[data-arrow]', bar)?.addEventListener('change', e => apply({ arrow: e.target.checked }));
  $('[data-icon]', bar)?.addEventListener('change', e => apply({ icon: e.target.value }));
}
export function pickColor(i) {
  const c = COLORS[i];
  if (!c) return;
  const sel = selectedEditable();
  if (sel.length) patchShapes(sel.map(s => s.id), s => { s.style.color = c; s.style.fill = c; });
  else { S.style.color = c; localStorage.setItem('vn.style', JSON.stringify(S.style)); }
  renderStylebar();
}
export function bumpWeight(d) {
  const sel = selectedEditable();
  if (sel.length) patchShapes(sel.map(s => s.id), s => { s.style.weight = Math.max(1, Math.min(20, s.style.weight + d)); });
  else S.style.weight = Math.max(1, Math.min(20, S.style.weight + d));
  renderStylebar();
}

// ---------------- selection info ----------------
function fmtArea(pxA) {
  const m2 = pxA * metersPerPx() ** 2;
  return m2 > 1e5 ? (m2 / 1e6).toFixed(2) + ' km²' : Math.round(m2).toLocaleString() + ' m²';
}
export function renderSelinfo() {
  const box = $('#selinfo');
  const sel = [...S.selection].map(id => S.shapes.get(id)).filter(Boolean);
  if (!sel.length) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const editable = canEdit();
  if (sel.length > 1) {
    box.innerHTML = `<h4>${sel.length} shapes selected</h4>
      <div class="row wrap">${editable ? `<button class="btn sm" data-a="dup">${ICON.dup} Duplicate</button><button class="btn sm" data-a="lock">${ICON.lock} Lock</button><button class="btn sm danger" data-a="del">${ICON.trash} Delete</button>` : ''}</div>`;
  } else {
    const s = sel[0];
    const [cx, cy] = s.type === 'circle' || s.points.length === 1 ? s.points[0] : centroid(s.points);
    const near = nearestPoi([cx, cy]);
    let measures = '';
    if (['line', 'arrow', 'path', 'measure', 'bus', 'freehand'].includes(s.type)) measures += `<span>Length</span><span>${fmtMeters(polyLength(s.points))}</span>`;
    if (isArea(s)) {
      measures += `<span>Area</span><span>${fmtArea(areaPx(s))}</span>`;
      if (s.type === 'circle' && s.points[1]) measures += `<span>Radius</span><span>${fmtMeters(Math.hypot(s.points[1][0] - s.points[0][0], s.points[1][1] - s.points[0][1]))}</span>`;
    }
    let contents = '';
    if (isArea(s)) {
      const { counts, loot, mats } = countsIn(p => containsPoint(s, p));
      const chips = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<span class="chip"><span class="ico">${markerSvg(t)}</span>${n} ${esc(S.typeById.get(t)?.name || t)}</span>`).join('');
      contents = `<div class="sec-h" style="margin-top:8px">Inside this area</div>${chips ? `<div class="contents">${chips}</div><div class="small muted" style="margin-top:4px">Loot score ${loot} · material spots ${mats}</div>` : '<div class="small muted">No mapped spawns inside.</div>'}`;
    }
    const author = (S.presence || []).find(p => p.id === s.createdBy)?.name || (S.members || []).find(m => m.id === s.createdBy)?.displayName || (S.map?.owner?.id === s.createdBy ? S.map.owner.displayName : null);
    box.innerHTML = `<h4><span class="sw" style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${esc(s.style.color)}"></span><span class="nm"></span></h4>
      ${editable && !s.locked ? `<input type="text" data-label maxlength="600" placeholder="${s.type === 'text' ? 'Text' : 'Label shown on map'}" style="margin-bottom:6px">` : ''}
      <div class="kv">
        <span>Type</span><span>${esc(SHAPE_NAMES[s.type])}${s.locked ? ' 🔒' : ''}</span>
        <span>Where</span><span>${gridCell([cx, cy]) || 'off map'}${near ? ` · ${near.d * metersPerPx() < 120 ? 'at' : 'near'} ${esc(near.poi.name)}` : ''}</span>
        ${measures}
        ${author ? `<span>By</span><span>${esc(author)}</span>` : ''}
      </div>
      ${contents}
      <div class="row wrap" style="margin-top:8px">
        <button class="btn sm" data-a="zoom">${ICON.fit} Zoom</button>
        ${editable ? `<button class="btn sm" data-a="dup">${ICON.dup}</button><button class="btn sm" data-a="lock">${s.locked ? ICON.unlock : ICON.lock}</button><button class="btn sm danger" data-a="del">${ICON.trash}</button>` : ''}
        ${isArea(s) && worldView.editMode ? `<button class="btn sm danger" data-a="bulk">Delete spawns inside</button>` : ''}
      </div>`;
    $('.nm', box).textContent = shapeLabel(s);
    const lbl = $('[data-label]', box);
    if (lbl) {
      lbl.value = s.text || '';
      lbl.onchange = () => patchShapes([s.id], x => { x.text = lbl.value; });
      lbl.onkeydown = e => { if (e.key === 'Enter') lbl.blur(); e.stopPropagation(); };
    }
  }
  const ids = sel.map(s => s.id);
  $$('[data-a]', box).forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'del') deleteShapes(ids);
    if (a === 'dup') duplicate(ids);
    if (a === 'lock') { const lock = !sel.every(s => s.locked); patchShapes(ids, x => { x.locked = lock; }); }
    if (a === 'zoom') zoomTo(sel[0]);
    if (a === 'bulk') bulkDeleteInSelection(sel[0], containsPoint);
  });
}

// ---------------- clipboard / duplicate / ordering ----------------
export function duplicate(ids, offset = 24 / map.getZoomScale(map.getZoom(), 0)) {
  const copies = ids.map(id => S.shapes.get(id)).filter(Boolean).map(s => ({ ...clone(s), id: uid(), locked: false, points: s.points.map(([x, y]) => [x + offset, y + offset]) }));
  if (!copies.length) return;
  addShapes(copies);
  selectIds(copies.map(c => c.id));
}
export function copySelection() {
  const shapes = S.order.filter(id => S.selection.has(id)).map(id => clone(S.shapes.get(id)));
  if (!shapes.length) return;
  localStorage.setItem('vn.clipboard', JSON.stringify(shapes));
  toast(`Copied ${shapes.length} shape${shapes.length > 1 ? 's' : ''}`);
}
export function paste() {
  if (!canEdit()) return;
  const shapes = JSON.parse(localStorage.getItem('vn.clipboard') || '[]');
  if (!shapes.length) return toast('Clipboard is empty');
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of shapes) { const [[a, b], [c, d]] = shapeBounds(s); x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d); }
  const target = pointer.inside ? pointer.px : [(x0 + x1) / 2 + 30, (y0 + y1) / 2 + 30];
  const dx = target[0] - (x0 + x1) / 2, dy = target[1] - (y0 + y1) / 2;
  const copies = shapes.map(s => ({ ...s, id: uid(), locked: false, points: s.points.map(([x, y]) => [x + dx, y + dy]) }));
  addShapes(copies);
  selectIds(copies.map(c => c.id));
}
export function reorder(ids, front) {
  const set = new Set(ids);
  const rest = S.order.filter(id => !set.has(id));
  const moving = S.order.filter(id => set.has(id));
  commit({ kind: 'order', ids: front ? [...rest, ...moving] : [...moving, ...rest] });
}
export function nudge(dx, dy) {
  const sel = selectedEditable();
  if (!sel.length) return;
  const k = 1 / map.getZoomScale(map.getZoom(), 0);
  patchShapes(sel.map(s => s.id), s => { s.points = s.points.map(([x, y]) => [x + dx * k, y + dy * k]); });
}

on('shape:context', (id, e) => {
  if (!S.selection.has(id)) selectIds([id]);
  const s = S.shapes.get(id);
  const oe = e.originalEvent || e;
  const ids = [...S.selection];
  const ed = canEdit();
  menu({ x: oe.clientX, y: oe.clientY }, [
    ed && { label: s.type === 'text' ? 'Edit text' : 'Edit label', icon: 'text', kb: 'Dbl-click', run: () => editLabel(id) },
    ed && { label: 'Rename in list', icon: 'edit', run: () => renameShape(id) },
    { label: 'Zoom to', icon: 'fit', run: () => zoomTo(s) },
    ed && '-',
    ed && { label: 'Duplicate', icon: 'dup', kb: 'Ctrl+D', run: () => duplicate(ids) },
    { label: 'Copy', icon: 'copy', kb: 'Ctrl+C', run: copySelection },
    ed && { label: 'Bring to front', icon: 'front', run: () => reorder(ids, true) },
    ed && { label: 'Send to back', icon: 'back', run: () => reorder(ids, false) },
    ed && { label: s.locked ? 'Unlock' : 'Lock', icon: s.locked ? 'unlock' : 'lock', run: () => patchShapes(ids, x => { x.locked = !s.locked; }) },
    ed && { label: 'Hide', icon: 'eyeOff', run: () => patchShapes(ids, x => { x.hidden = true; }) },
    ed && '-',
    ed && { label: 'Delete', icon: 'trash', danger: true, kb: 'Del', run: () => deleteShapes(ids) },
  ].filter(Boolean));
});

// ---------------- banner ----------------
on('banner', (html, buttons = []) => {
  const b = $('#banner');
  if (!html) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.innerHTML = `<span>${html}</span>`;
  for (const btn of buttons) {
    const el = h(`<button class="btn sm ${btn.primary ? 'primary' : ''}">${esc(btn.label)}</button>`);
    el.onclick = btn.run;
    b.append(el);
  }
});

// ---------------- presence ----------------
let lastPresence = null;
export function renderPresence(list = S.presence || []) {
  const box = $('#presence');
  const follow = getFollow();
  const shown = list.slice(0, 6);
  box.innerHTML = shown.map(p => `<span class="avatar ${String(follow) === String(p.id) ? 'following' : ''}" style="background:${esc(p.color)}" data-id="${esc(p.id)}" data-tip="${esc(p.name)}${S.me && String(S.me.id) === String(p.id) ? ' (you)' : ' · click to follow'}${p.role ? ' · ' + p.role : ''}">${esc(p.name.slice(0, 1))}</span>`).join('') +
    (list.length > 6 ? `<span class="more">+${list.length - 6}</span>` : '');
  $$('[data-id]', box).forEach(a => a.onclick = () => {
    if (S.me && String(S.me.id) === a.dataset.id) return;
    const p = list.find(x => String(x.id) === a.dataset.id);
    setFollow(p.id);
  });
  if (lastPresence) {
    const before = new Set(lastPresence.map(p => String(p.id)));
    const now = new Set(list.map(p => String(p.id)));
    for (const p of list) if (!before.has(String(p.id))) chatSys(`${p.name} joined`);
    for (const p of lastPresence) if (!now.has(String(p.id))) chatSys(`${p.name} left`);
  }
  lastPresence = list;
}
on('follow', () => renderPresence());

// ---------------- chat ----------------
let unread = 0;
function chatLine(m) {
  const log = $('#chatLog');
  const el = h(`<div class="msg"><b style="color:${esc(m.color)}"></b><span></span></div>`);
  el.firstChild.textContent = m.name;
  el.lastChild.textContent = m.text;
  el.title = new Date(m.at).toLocaleTimeString();
  log.append(el);
  log.scrollTop = log.scrollHeight;
}
function chatSys(text) {
  const log = $('#chatLog');
  const el = h('<div class="sys"></div>');
  el.textContent = text;
  log.append(el);
  log.scrollTop = log.scrollHeight;
}
export function initChat() {
  const chat = $('#chat');
  if (!S.mapId) { chat.classList.add('hidden'); return; }
  const setOpen = open => {
    chat.classList.toggle('collapsed', !open);
    localStorage.setItem('vn.chat', open ? '1' : '0');
    if (open) { unread = 0; $('#chatDot').classList.add('hidden'); const l = $('#chatLog'); l.scrollTop = l.scrollHeight; }
  };
  setOpen(localStorage.getItem('vn.chat') === '1');
  $('#chatHead').onclick = () => setOpen(chat.classList.contains('collapsed'));
  $('#chatForm').onsubmit = e => {
    e.preventDefault();
    const inp = $('#chatInput');
    if (inp.value.trim()) sendChat(inp.value.trim());
    inp.value = '';
  };
  $('#chatInput').onkeydown = e => { if (e.key === 'Escape') e.target.blur(); e.stopPropagation(); };
  on('chat', m => {
    chatLine(m);
    if (chat.classList.contains('collapsed')) { unread++; $('#chatDot').classList.remove('hidden'); }
  });
  on('chat:history', list => list.forEach(chatLine));
  on('pinged', p => chatSys(`${p.name} pinged ${gridCell([p.x, p.y]) || 'the map'}${nearestPoi([p.x, p.y]) ? ' near ' + nearestPoi([p.x, p.y]).poi.name : ''}`));
}
export function focusChat() {
  const chat = $('#chat');
  if (chat.classList.contains('hidden')) return;
  if (chat.classList.contains('collapsed')) $('#chatHead').click();
  $('#chatInput').focus();
}

on('tool:changed', () => { markTool(); renderStylebar(); });
on('history:changed', markHistory);
on('selection:changed', () => { renderStylebar(); renderSelinfo(); });
on('role:changed', () => { renderToolrail(); renderStylebar(); renderSelinfo(); });
