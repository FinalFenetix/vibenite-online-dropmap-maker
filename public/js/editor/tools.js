// Drawing tools & pointer interaction.
import { S, emit, on, uid, canEdit } from './state.js';
import { map, ll, px, toPx, dist, fmtMeters, polyLength } from './mapview.js';
import { setLocalDraft, renderHandles, shapeBounds } from './shapes.js';
import { commit, addShapes, deleteShapes, previewUpdate, commitFrom, patchShapes } from './ops.js';
import { prompt, toast, $, ICON, h, esc } from '../common.js';

export const TOOLS = [
  { id: 'select', name: 'Select / move', key: 'V', icon: 'select' },
  { id: 'pen', name: 'Pen (freehand)', key: 'P', icon: 'pen', draw: true },
  { id: 'line', name: 'Line', key: 'L', icon: 'line', draw: true },
  { id: 'arrow', name: 'Arrow', key: 'A', icon: 'arrow', draw: true },
  { id: 'path', name: 'Loot path (numbered waypoints + distance)', key: 'W', icon: 'path', draw: true },
  { id: 'polygon', name: 'Area / polygon', key: 'G', icon: 'polygon', draw: true },
  { id: 'rect', name: 'Rectangle', key: 'R', icon: 'rect', draw: true },
  { id: 'circle', name: 'Circle', key: 'C', icon: 'circle', draw: true },
  { id: 'text', name: 'Text', key: 'T', icon: 'text', draw: true },
  { id: 'pin', name: 'Pin / drop marker', key: 'D', icon: 'pin', draw: true },
  { id: 'bus', name: 'Battle bus route', key: 'B', icon: 'bus', draw: true },
  '-',
  { id: 'measure', name: 'Measure distance', key: 'M', icon: 'measure' },
  { id: 'eraser', name: 'Eraser', key: 'E', icon: 'eraser', draw: true },
  { id: 'ping', name: 'Ping (or Alt+click)', key: 'Q', icon: 'ping' },
];
const DRAG_TOOLS = new Set(['pen', 'line', 'arrow', 'rect', 'circle', 'bus', 'measure']);
const CLICK_TOOLS = new Set(['path', 'polygon']);

let draft = null;           // shape being drawn
let dragging = false;
let spaceDown = false;
let measureLayer = null;
let moveState = null;
let marquee = null;
export const pointer = { px: [1024, 1024], inside: false };

const container = () => map.getContainer();
const evPx = e => px(map.mouseEventToLatLng(e));
const scale = () => map.getZoomScale(map.getZoom(), 0);

export function newShape(type, points, extra = {}) {
  const st = S.style;
  const isBus = type === 'bus';
  return {
    id: uid(), type, points,
    style: {
      color: isBus ? '#3fa9ff' : st.color, fill: isBus ? '#3fa9ff' : st.color, fillOpacity: st.fillOpacity, opacity: st.opacity,
      weight: isBus ? Math.max(6, st.weight) : st.weight, dash: isBus ? 'dash' : st.dash, fontSize: st.fontSize, icon: st.icon,
      arrow: type === 'path' ? st.arrow : false,
    },
    name: '', text: '', hidden: false, locked: false, createdBy: S.user?.id ?? null, ...extra,
  };
}

export function setTool(id) {
  if (!canEdit() && !['select', 'measure', 'ping'].includes(id)) {
    toast(S.user ? 'You have view-only access to this map.' : 'Sign in to draw.');
    id = 'select';
  }
  cancelDraft();
  if (id !== 'measure') clearMeasure();
  S.tool = id;
  const c = container();
  c.classList.toggle('tool-draw', !['select', 'text', 'eraser'].includes(id));
  c.classList.toggle('tool-text', id === 'text');
  c.classList.toggle('tool-eraser', id === 'eraser');
  c.classList.toggle('tool-select', id === 'select');
  updateDragging();
  emit('tool:changed', id);
}

function updateDragging() {
  const allow = S.tool === 'select' || spaceDown;
  if (allow) map.dragging.enable(); else map.dragging.disable();
  container().classList.toggle('panning', spaceDown);
}

// ---------- draft helpers ----------
function showDraft() {
  setLocalDraft(draft);
  emit('draft', draft);
  if (draft && CLICK_TOOLS.has(draft.type)) {
    const pts = draft.points;
    const len = draft.type === 'path' ? ` · ${fmtMeters(polyLength(pts))}` : '';
    emit('banner', `<b>${draft.type === 'path' ? 'Loot path' : 'Area'}</b>${len} · click to add points, <kbd>Enter</kbd> or double-click to finish, <kbd>Backspace</kbd> undo point, <kbd>Esc</kbd> cancel`,
      [{ label: 'Finish', primary: true, run: finishClickDraft }, { label: 'Cancel', run: cancelDraft }]);
  }
}
export function cancelDraft() {
  if (!draft) return;
  draft = null; dragging = false;
  setLocalDraft(null); emit('draft', null); emit('banner', null);
}
function finishDraft() {
  const d = draft;
  draft = null; dragging = false;
  setLocalDraft(null); emit('draft', null); emit('banner', null);
  if (!d) return;
  if (d.type === 'freehand') d.points = simplify(d.points, 0.8 / scale());
  const minPts = { polygon: 3, path: 2 }[d.type] || 2;
  if (d.points.length < minPts) return;
  const span = polyLength(d.points);
  if (span < 3 / scale()) return; // ignore accidental clicks
  addShapes([d]);
  if (['polygon', 'rect', 'circle', 'path'].includes(d.type)) selectOnly(d.id, false);
}
function finishClickDraft() {
  if (!draft) return;
  // drop the rubber-band point
  draft.points = draft.points.slice(0, -1);
  if (draft.points.length >= 2 && dist(draft.points.at(-1), draft.points.at(-2)) < 2 / scale()) draft.points.pop();
  finishDraft();
}

function constrain(a, b, e, type) {
  if (!e.shiftKey) return b;
  if (type === 'rect') {
    const s = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    return [a[0] + Math.sign(b[0] - a[0]) * s, a[1] + Math.sign(b[1] - a[1]) * s];
  }
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const snap = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
  const d = dist(a, b);
  return [a[0] + Math.cos(snap) * d, a[1] + Math.sin(snap) * d];
}

// Ramer–Douglas–Peucker
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const sq = tol * tol;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0, idx = -1;
    const [x1, y1] = pts[a], [x2, y2] = pts[b];
    const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = pts[i];
      let t = len ? ((x - x1) * dx + (y - y1) * dy) / len : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = x1 + t * dx - x, ey = y1 + t * dy - y, d = ex * ex + ey * ey;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > sq) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(toPx);
}

// ---------- measure (temporary, local only) ----------
function clearMeasure() { if (measureLayer) { map.removeLayer(measureLayer); measureLayer = null; } }
function drawMeasure(a, b) {
  clearMeasure();
  measureLayer = L.layerGroup().addTo(map);
  L.polyline([ll(...a), ll(...b)], { color: '#fff', weight: 3, dashArray: '8 6', interactive: false, pane: 'handles' }).addTo(measureLayer);
  L.circleMarker(ll(...a), { radius: 4, color: '#fff', fillColor: '#ffd23f', fillOpacity: 1, interactive: false, pane: 'handles' }).addTo(measureLayer);
  L.marker(ll(...b), { interactive: false, pane: 'handles', icon: L.divIcon({ className: '', html: `<div class="measure-tip">${fmtMeters(dist(a, b))}</div>`, iconSize: [0, 0] }) }).addTo(measureLayer);
}

// ---------- selection ----------
export function selectOnly(id, toggle) {
  if (toggle) { if (S.selection.has(id)) S.selection.delete(id); else S.selection.add(id); }
  else { S.selection.clear(); if (id) S.selection.add(id); }
  emit('selection:changed');
}
export function selectIds(ids) { S.selection = new Set(ids); emit('selection:changed'); }

// ---------- pointer handling ----------
let tapStart = null;
function onDown(e) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  tapStart = e.target.closest('.leaflet-marker-icon, .leaflet-interactive, .leaflet-popup, .leaflet-control') ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
  if (e.target.closest('.leaflet-control, .handle')) return;
  const p = evPx(e);
  if (e.altKey || S.tool === 'ping') { emit('ping', p); return; }
  if (spaceDown) return;

  if (S.tool === 'select') {
    if (e.shiftKey && !e.target.closest('.leaflet-interactive, .d-icon')) startMarquee(e);
    return;
  }
  if (S.tool === 'measure') { draft = { type: 'measure', points: [p, p] }; dragging = true; return; }
  if (!canEdit()) return;

  if (DRAG_TOOLS.has(S.tool)) {
    container().setPointerCapture?.(e.pointerId);
    const type = S.tool === 'pen' ? 'freehand' : S.tool;
    draft = newShape(type, type === 'freehand' ? [toPx(p)] : [toPx(p), toPx(p)]);
    dragging = true;
    showDraft();
  } else if (CLICK_TOOLS.has(S.tool)) {
    if (!draft) { draft = newShape(S.tool, [toPx(p), toPx(p)]); showDraft(); return; }
    // close polygon when clicking near first point
    const first = draft.points[0];
    if (S.tool === 'polygon' && draft.points.length > 3 && dist(first, p) * scale() < 12) { finishClickDraft(); return; }
    draft.points[draft.points.length - 1] = toPx(p);
    draft.points.push(toPx(p));
    showDraft();
  } else if (S.tool === 'text') {
    e.preventDefault();
    createText(p);
  } else if (S.tool === 'pin') {
    const s = newShape('pin', [toPx(p)]);
    addShapes([s]);
    selectOnly(s.id);
  }
}

function onMove(e) {
  const p = evPx(e);
  pointer.px = p;
  emit('pointer:move', p);
  if (moveState) return;
  if (!draft) return;
  if (draft.type === 'measure') {
    if (!dragging) return;
    draft.points[1] = constrain(draft.points[0], p, e, 'line');
    drawMeasure(draft.points[0], draft.points[1]);
    return;
  }
  if (CLICK_TOOLS.has(draft.type)) {
    draft.points[draft.points.length - 1] = toPx(p);
    showDraft();
    return;
  }
  if (!dragging) return;
  if (draft.type === 'freehand') {
    const last = draft.points[draft.points.length - 1];
    if (dist(last, p) * scale() >= 2) draft.points.push(toPx(p));
  } else {
    draft.points[1] = toPx(constrain(draft.points[0], p, e, draft.type));
  }
  showDraft();
}

function onUp(e) {
  // plain tap on empty map (used for placing spawn markers)
  if (tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 5 && performance.now() - tapStart.t < 600 && !e.altKey && !spaceDown) emit('map:tap', evPx(e), e);
  tapStart = null;
  if (!draft || !dragging) return;
  if (draft.type === 'measure') { draft = null; dragging = false; return; }
  dragging = false;
  finishDraft();
}

async function createText(p, existing) {
  const text = await prompt(existing ? 'Edit text' : 'Add text', { value: existing?.text || '', multiline: true, placeholder: 'e.g. Land here, rotate north after first circle', okLabel: existing ? 'Save' : 'Add' });
  if (text == null || !text.trim()) return;
  if (existing) patchShapes([existing.id], s => { s.text = text; });
  else { const s = newShape('text', [toPx(p)], { text }); addShapes([s]); }
}

// ---------- shape interactions ----------
on('shape:down', (id, e) => {
  const oe = e.originalEvent || e;
  // ping / drawing tools are handled by the container's pointerdown (it bubbles from shapes too)
  if (oe.altKey || spaceDown) return;
  if (S.tool === 'eraser') {
    if (!canEdit()) return;
    const s = S.shapes.get(id);
    if (s?.locked) return toast('That shape is locked');
    deleteShapes([id]);
    eraserActive = true;
    return;
  }
  if (S.tool !== 'select') return;
  const shift = oe.shiftKey || oe.ctrlKey || oe.metaKey;
  if (!S.selection.has(id) || shift) selectOnly(id, shift);
  const s = S.shapes.get(id);
  if (!canEdit() || !s || s.locked || !S.selection.has(id)) return;
  startMove(px(e.latlng));
});

let eraserActive = false;
on('shape:over', id => {
  if (S.tool === 'eraser' && eraserActive && canEdit()) {
    const s = S.shapes.get(id);
    if (s && !s.locked) deleteShapes([id]);
  }
});
document.addEventListener('pointerup', () => { eraserActive = false; });

on('shape:dblclick', id => editLabel(id));

export async function editLabel(id) {
  const s = S.shapes.get(id);
  if (!s || !canEdit()) return;
  if (s.type === 'text') return createText(null, s);
  const t = await prompt(s.type === 'pin' ? 'Pin label' : 'Label', { value: s.text, placeholder: s.type === 'pin' ? 'e.g. Drop 1 – Burdies' : 'Shown on the map', okLabel: 'Save' });
  if (t == null) return;
  patchShapes([id], x => { x.text = t.slice(0, 600); });
}

function startMove(start) {
  const ids = [...S.selection].filter(id => !S.shapes.get(id)?.locked);
  if (!ids.length) return;
  map.dragging.disable();
  const before = ids.map(id => JSON.parse(JSON.stringify(S.shapes.get(id))));
  moveState = { start, before, moved: false, lastSend: 0 };
  const onMoveDoc = ev => {
    const p = evPx(ev);
    const dx = p[0] - start[0], dy = p[1] - start[1];
    if (!moveState.moved && Math.hypot(dx, dy) * scale() < 3) return;
    moveState.moved = true;
    const shapes = before.map(b => ({ ...b, points: b.points.map(q => toPx([q[0] + dx, q[1] + dy])) }));
    const now = performance.now();
    const live = now - moveState.lastSend > 120;
    if (live) moveState.lastSend = now;
    previewUpdate(shapes, { live });
  };
  const onUpDoc = () => {
    document.removeEventListener('pointermove', onMoveDoc);
    document.removeEventListener('pointerup', onUpDoc);
    if (moveState?.moved) commitFrom(before);
    moveState = null;
    updateDragging();
  };
  document.addEventListener('pointermove', onMoveDoc);
  document.addEventListener('pointerup', onUpDoc);
}

// vertex handles
let handleBefore = null, handleLastSend = 0;
on('handle:drag', (id, i, latlng, insert) => {
  const s = S.shapes.get(id);
  if (!s) return;
  if (!handleBefore) handleBefore = [JSON.parse(JSON.stringify(s))];
  const c = JSON.parse(JSON.stringify(s));
  const p = toPx(px(latlng));
  if (insert) c.points.splice(i, 0, p); else c.points[i] = p;
  const now = performance.now();
  const live = now - handleLastSend > 120;
  if (live) handleLastSend = now;
  previewUpdate([c], { live });
});
on('handle:end', () => {
  if (handleBefore) commitFrom(handleBefore);
  handleBefore = null;
  renderHandles();
});
on('handle:remove', (id, i) => {
  const s = S.shapes.get(id);
  const min = s.type === 'polygon' || s.type === 'zone' ? 3 : 2;
  if (!s || s.points.length <= min || s.type === 'rect' || s.type === 'circle') return;
  patchShapes([id], x => x.points.splice(i, 1));
});

// ---------- marquee ----------
function startMarquee(e) {
  map.dragging.disable();
  const rect = container().getBoundingClientRect();
  const x0 = e.clientX - rect.left, y0 = e.clientY - rect.top;
  marquee = h('<div class="marquee"></div>');
  container().append(marquee);
  const a = evPx(e);
  let b = a;
  const mv = ev => {
    b = evPx(ev);
    const x1 = ev.clientX - rect.left, y1 = ev.clientY - rect.top;
    Object.assign(marquee.style, { left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px' });
  };
  const up = () => {
    document.removeEventListener('pointermove', mv);
    document.removeEventListener('pointerup', up);
    marquee.remove(); marquee = null;
    const [x0p, x1p] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    const [y0p, y1p] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    const hits = S.order.filter(id => {
      const s = S.shapes.get(id);
      if (!s || s.hidden) return false;
      const [[sx0, sy0], [sx1, sy1]] = shapeBounds(s);
      return sx0 >= x0p && sx1 <= x1p && sy0 >= y0p && sy1 <= y1p;
    });
    selectIds([...new Set([...S.selection, ...hits])]);
    updateDragging();
  };
  document.addEventListener('pointermove', mv);
  document.addEventListener('pointerup', up);
}

// ---------- keyboard ----------
export function onKeyDown(e) {
  if (e.code === 'Space' && !spaceDown) { spaceDown = true; updateDragging(); e.preventDefault(); return true; }
  if (draft && CLICK_TOOLS.has(draft.type)) {
    if (e.key === 'Enter') { finishClickDraft(); return true; }
    if (e.key === 'Backspace') {
      if (draft.points.length > 2) { draft.points.splice(draft.points.length - 2, 1); showDraft(); } else cancelDraft();
      return true;
    }
  }
  if (e.key === 'Escape') {
    if (draft) { cancelDraft(); return true; }
    if (measureLayer) { clearMeasure(); return true; }
    if (S.selection.size) { selectIds([]); return true; }
    if (S.tool !== 'select') { setTool('select'); return true; }
  }
  return false;
}
export function onKeyUp(e) {
  if (e.code === 'Space') { spaceDown = false; updateDragging(); }
}

export function initTools() {
  const c = container();
  c.addEventListener('pointerdown', onDown);
  c.addEventListener('pointermove', onMove);
  c.addEventListener('pointerup', onUp);
  c.addEventListener('pointerleave', () => { pointer.inside = false; emit('pointer:leave'); });
  c.addEventListener('pointerenter', () => { pointer.inside = true; });
  c.addEventListener('dblclick', e => { if (draft && CLICK_TOOLS.has(draft.type)) { e.preventDefault(); finishClickDraft(); } });
  c.addEventListener('contextmenu', e => {
    if (draft && CLICK_TOOLS.has(draft.type)) { e.preventDefault(); finishClickDraft(); }
  });
  map.on('click', () => { if (S.tool === 'select' && !moveState) selectIds([]); });
  setTool('select');
}
