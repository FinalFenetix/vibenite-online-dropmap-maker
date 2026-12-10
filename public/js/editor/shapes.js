// Renders drawing shapes as Leaflet layers.
import { S, emit, canEdit } from './state.js';
import { map, ll, fmtMeters, polyLength, dist } from './mapview.js';
import { PIN_ICONS } from './icons.js';
import { esc } from '../common.js';

const rendered = new Map(); // id -> L.LayerGroup
let handleGroup = null;
let draftGroups = new Map(); // remote drafting previews by user id
let localDraft = null;

const ARROWISH = new Set(['arrow', 'bus']);

function dashArray(st) {
  if (st.dash === 'dash') return `${st.weight * 2.5} ${st.weight * 2}`;
  if (st.dash === 'dot') return `1 ${st.weight * 2}`;
  return null;
}

function baseOpts(s, extra = {}) {
  const st = s.style;
  return {
    pane: 'drawings', color: st.color, weight: st.weight, opacity: st.opacity, fillColor: st.fill || st.color,
    fillOpacity: st.fillOpacity, dashArray: dashArray(st), lineCap: 'round', lineJoin: 'round',
    bubblingMouseEvents: false, className: 'shape' + (s.locked ? ' shape-locked' : ''), smoothFactor: 1, ...extra,
  };
}

function arrowHead(pts, st, sizeScreen) {
  if (pts.length < 2) return null;
  const a = pts[pts.length - 2], b = pts[pts.length - 1];
  const len = dist(a, b);
  if (len < 0.01) return null;
  const scale = map.getZoomScale(map.getZoom(), 0); // screen px per image px
  const size = Math.max(sizeScreen, st.weight * 3.2) / scale;
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  const bx = b[0] - ux * size, by = b[1] - uy * size;
  const w = size * 0.55;
  return [[b[0] + ux * st.weight * 0.6 / scale, b[1] + uy * st.weight * 0.6 / scale], [bx - uy * w, by + ux * w], [bx + uy * w, by - ux * w]];
}

function divMarker(p, html, opts = {}) {
  return L.marker(ll(p[0], p[1]), {
    pane: opts.pane || 'dicons', interactive: !!opts.interactive, keyboard: false, bubblingMouseEvents: false,
    icon: L.divIcon({ className: 'd-icon', html, iconSize: [0, 0] }),
  });
}

/** Build leaflet layers for a shape. interactive=false for previews. */
export function buildLayers(s, interactive = true) {
  const g = L.featureGroup();
  const st = s.style;
  const pts = s.points;
  const latlngs = pts.map(p => ll(p[0], p[1]));
  const opt = baseOpts(s, { interactive });
  let hit = null;

  switch (s.type) {
    case 'freehand':
    case 'line':
    case 'arrow':
    case 'bus':
    case 'path':
    case 'measure': {
      const o = { ...opt };
      if (s.type === 'measure') Object.assign(o, { dashArray: `${st.weight * 2} ${st.weight * 1.5}` });
      hit = L.polyline(latlngs, o).addTo(g);
      // fat invisible hit line makes thin lines easy to click
      if (interactive) hit = L.polyline(latlngs, { ...opt, opacity: 0, weight: Math.max(16, st.weight + 10), fill: false, dashArray: null, className: 'shape-hit' + (s.locked ? ' shape-locked' : '') }).addTo(g);
      if (ARROWISH.has(s.type) || (st.arrow && s.type !== 'measure')) {
        const head = arrowHead(pts, st, s.type === 'bus' ? 22 : 16);
        if (head) L.polygon(head.map(p => ll(p[0], p[1])), { ...opt, interactive: false, fillColor: st.color, fillOpacity: st.opacity, weight: 1, dashArray: null }).addTo(g);
      }
      if (s.type === 'path') {
        pts.forEach((p, i) => divMarker(p, `<div class="d-num" style="background:${esc(st.color)}">${i + 1}</div>`).addTo(g));
        if (pts.length > 1) divMarker(pts[pts.length - 1], `<div class="d-label" style="transform:translate(-50%, 14px)">${fmtMeters(polyLength(pts))}${s.text ? ' · ' + esc(s.text) : ''}</div>`).addTo(g);
      }
      if (s.type === 'measure' && pts.length > 1) {
        const a = pts[0], b = pts[pts.length - 1];
        divMarker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], `<div class="d-label">${fmtMeters(polyLength(pts))}</div>`).addTo(g);
      }
      if (s.type === 'bus' && pts.length > 1) {
        divMarker(pts[0], `<div class="d-bus" style="background:${esc(st.color)}">🚌 ${esc(s.text || 'BUS')}</div>`).addTo(g);
      }
      break;
    }
    case 'polygon':
    case 'zone':
      hit = L.polygon(latlngs, opt).addTo(g);
      if (s.text) divMarker(centroid(pts), `<div class="d-label">${esc(s.text)}</div>`).addTo(g);
      break;
    case 'rect': {
      const [a, b] = [pts[0], pts[1] || pts[0]];
      hit = L.rectangle([ll(a[0], a[1]), ll(b[0], b[1])], opt).addTo(g);
      if (s.text) divMarker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], `<div class="d-label">${esc(s.text)}</div>`).addTo(g);
      break;
    }
    case 'circle': {
      const r = pts[1] ? dist(pts[0], pts[1]) : 1;
      hit = L.circle(ll(pts[0][0], pts[0][1]), { ...opt, radius: Math.max(r, 0.5) }).addTo(g);
      if (s.text) divMarker(pts[0], `<div class="d-label">${esc(s.text)}</div>`).addTo(g);
      break;
    }
    case 'text': {
      const html = `<div class="d-text${S.selection.has(s.id) ? ' sel' : ''}" style="color:${esc(st.color)};font-size:${st.fontSize}px;opacity:${st.opacity}">${esc(s.text || 'Text')}</div>`;
      hit = divMarker(pts[0], html, { interactive }).addTo(g);
      break;
    }
    case 'pin': {
      const ic = PIN_ICONS[st.icon] || PIN_ICONS.drop;
      const html = `<div class="d-pin${S.selection.has(s.id) ? ' sel' : ''}" style="opacity:${Math.max(0.35, st.opacity)}"><div class="head" style="background:${esc(st.color)}">${ic.svg}</div>${s.text ? `<div class="lbl">${esc(s.text)}</div>` : ''}</div>`;
      hit = divMarker(pts[0], html, { interactive }).addTo(g);
      break;
    }
  }

  if (interactive && hit) {
    hit.on('mousedown', e => { L.DomEvent.stop(e); emit('shape:down', s.id, e); });
    hit.on('touchstart', e => emit('shape:down', s.id, e));
    hit.on('click', e => { L.DomEvent.stop(e); });
    hit.on('dblclick', e => { L.DomEvent.stop(e); emit('shape:dblclick', s.id, e); });
    hit.on('contextmenu', e => { L.DomEvent.stop(e); emit('shape:context', s.id, e); });
    hit.on('mouseover', e => emit('shape:over', s.id, e));
  }
  return g;
}

export function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

export function renderShape(id) {
  const old = rendered.get(id);
  if (old) { map.removeLayer(old); rendered.delete(id); }
  const s = S.shapes.get(id);
  if (!s || s.hidden || S.hideDrawings) return;
  const g = buildLayers(s, true).addTo(map);
  rendered.set(id, g);
  if (S.selection.has(id)) addSelectionOutline(s, g);
}

function addSelectionOutline(s, g) {
  if (s.type === 'text' || s.type === 'pin') return;
  const pts = s.points;
  const o = { pane: 'drawings', color: '#ffd23f', weight: 2, opacity: 1, dashArray: '5 5', fill: false, interactive: false };
  if (s.type === 'circle') L.circle(ll(...pts[0]), { ...o, radius: pts[1] ? dist(pts[0], pts[1]) : 1 }).addTo(g);
  else if (s.type === 'rect') L.rectangle([ll(...pts[0]), ll(...(pts[1] || pts[0]))], o).addTo(g);
  else if (s.type === 'polygon' || s.type === 'zone') L.polygon(pts.map(p => ll(...p)), o).addTo(g);
  else L.polyline(pts.map(p => ll(...p)), { ...o, weight: 2 }).addTo(g);
}

export function renderAll() {
  for (const g of rendered.values()) map.removeLayer(g);
  rendered.clear();
  for (const id of S.order) renderShape(id);
  renderHandles();
}

// re-render shapes whose look depends on zoom (arrowheads)
export function onZoom() {
  for (const id of S.order) {
    const s = S.shapes.get(id);
    if (s && (ARROWISH.has(s.type) || s.style.arrow)) renderShape(id);
  }
}

export function bringOrder() {
  // re-add in order so z-index follows S.order
  for (const id of S.order) { const g = rendered.get(id); if (g) g.bringToFront(); }
}

// ---------- edit handles ----------
const HANDLE_TYPES = new Set(['line', 'arrow', 'bus', 'path', 'measure', 'polygon', 'zone', 'rect', 'circle']);
const MIDPOINT_TYPES = new Set(['line', 'arrow', 'bus', 'path', 'polygon', 'zone', 'measure']);

export function renderHandles() {
  if (handleGroup) { map.removeLayer(handleGroup); handleGroup = null; }
  if (S.selection.size !== 1) return;
  const id = [...S.selection][0];
  const s = S.shapes.get(id);
  if (!s || s.locked || s.hidden || !HANDLE_TYPES.has(s.type) || !canEdit()) return;
  handleGroup = L.layerGroup().addTo(map);
  const mk = (p, cls, onDrag, onEnd) => {
    const m = L.marker(ll(...p), { pane: 'handles', draggable: true, keyboard: false, icon: L.divIcon({ className: 'handle ' + cls, iconSize: [12, 12] }) });
    m.on('drag', e => onDrag(e.latlng));
    m.on('dragend', () => onEnd());
    m.on('mousedown', e => L.DomEvent.stopPropagation(e));
    m.addTo(handleGroup);
    return m;
  };
  s.points.forEach((p, i) => {
    const m = mk(p, '', latlng => emit('handle:drag', id, i, latlng, false), () => emit('handle:end', id));
    m.on('contextmenu', e => { L.DomEvent.stop(e); emit('handle:remove', id, i); });
  });
  if (MIDPOINT_TYPES.has(s.type) && s.points.length < 200) {
    const closed = s.type === 'polygon' || s.type === 'zone';
    const n = s.points.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = s.points[i], b = s.points[(i + 1) % n];
      let inserted = false;
      mk([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'mid', latlng => { emit('handle:drag', id, i + 1, latlng, !inserted); inserted = true; }, () => emit('handle:end', id));
    }
  }
}

// ---------- drafts (in-progress shapes) ----------
export function setLocalDraft(shape) {
  if (localDraft) { map.removeLayer(localDraft); localDraft = null; }
  if (shape) localDraft = buildLayers(shape, false).addTo(map);
}
export function setRemoteDraft(userId, shape) {
  const old = draftGroups.get(userId);
  if (old) { map.removeLayer(old); draftGroups.delete(userId); }
  if (shape) draftGroups.set(userId, buildLayers(shape, false).addTo(map));
}

// ---------- geometry ----------
export function shapeBounds(s) {
  if (s.type === 'circle') {
    const r = s.points[1] ? dist(s.points[0], s.points[1]) : 0;
    return [[s.points[0][0] - r, s.points[0][1] - r], [s.points[0][0] + r, s.points[0][1] + r]];
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of s.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [[x0, y0], [x1, y1]];
}

export function isArea(s) { return ['polygon', 'zone', 'rect', 'circle'].includes(s.type); }

export function containsPoint(s, [x, y]) {
  if (s.type === 'circle') return s.points[1] && Math.hypot(x - s.points[0][0], y - s.points[0][1]) <= dist(s.points[0], s.points[1]);
  if (s.type === 'rect') {
    const [a, b] = [s.points[0], s.points[1] || s.points[0]];
    return x >= Math.min(a[0], b[0]) && x <= Math.max(a[0], b[0]) && y >= Math.min(a[1], b[1]) && y <= Math.max(a[1], b[1]);
  }
  if (s.type === 'polygon' || s.type === 'zone') {
    let inside = false;
    const p = s.points;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
    }
    return inside;
  }
  return false;
}

export function areaPx(s) {
  if (s.type === 'circle') { const r = s.points[1] ? dist(s.points[0], s.points[1]) : 0; return Math.PI * r * r; }
  if (s.type === 'rect') { const [a, b] = [s.points[0], s.points[1] || s.points[0]]; return Math.abs((b[0] - a[0]) * (b[1] - a[1])); }
  let A = 0; const p = s.points;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) A += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]);
  return Math.abs(A / 2);
}
