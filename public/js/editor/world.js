// World data: chests, loot, launch pads... (shared across all maps), heatmaps, data editing, drop-spot analyser.
import { S, emit, on } from './state.js';
import { map, ll, px, gridCell, nearestPoi, fmtMeters, metersPerPx } from './mapview.js';
import { markerSvg } from './icons.js';
import { api, toast, toastError, esc, $, $$, h, confirmBox, modal, ICON } from '../common.js';

const typeLayers = new Map();   // type -> L.layerGroup
const markerLayer = new Map();  // marker id -> L.marker
export const worldView = {
  enabled: new Set(JSON.parse(localStorage.getItem('vn.types') || 'null') || ['chest', 'rare_chest', 'vault', 'launch_pad', 'rift']),
  heat: localStorage.getItem('vn.heat') || '',
  heatRadius: +localStorage.getItem('vn.heatRadius') || 28,
  heatBlur: +localStorage.getItem('vn.heatBlur') || 22,
  heatMax: +localStorage.getItem('vn.heatMax') || 3,
  editMode: false,
  placeType: 'chest',
};
let heatLayer = null;
const myRecent = []; // marker ids I placed this session (for undo)

const saveView = () => {
  localStorage.setItem('vn.types', JSON.stringify([...worldView.enabled]));
  localStorage.setItem('vn.heat', worldView.heat);
  localStorage.setItem('vn.heatRadius', worldView.heatRadius);
  localStorage.setItem('vn.heatBlur', worldView.heatBlur);
  localStorage.setItem('vn.heatMax', worldView.heatMax);
};

export async function loadMarkers() {
  try {
    const { markers } = await api('/markers');
    S.markers = new Map(markers.map(m => [m.id, m]));
  } catch (e) { toastError(e); }
  rebuildMarkers();
}

function layerFor(type) {
  let g = typeLayers.get(type);
  if (!g) { g = L.layerGroup(); typeLayers.set(type, g); if (worldView.enabled.has(type)) g.addTo(map); }
  return g;
}

function makeMarker(m) {
  const mine = S.user && m.by === S.user.id;
  const mk = L.marker(ll(m.x, m.y), {
    icon: L.divIcon({ className: 'wm' + (mine ? ' mine' : ''), html: markerSvg(m.type), iconSize: null }),
    keyboard: false, riseOnHover: true, bubblingMouseEvents: false,
    draggable: worldView.editMode && canChange(m),
  });
  mk.on('click', e => { L.DomEvent.stop(e); openMarkerPopup(m.id); });
  mk.on('contextmenu', e => {
    L.DomEvent.stop(e);
    if (worldView.editMode && canChange(S.markers.get(m.id))) removeMarker(m.id);
  });
  mk.on('dragend', async () => {
    const [x, y] = px(mk.getLatLng());
    try { await api(`/markers/${m.id}`, { method: 'PATCH', body: { x, y } }); } catch (e) { toastError(e); rebuildMarkers(); }
  });
  return mk;
}

function canChange(m) { return S.user && m && (m.by === S.user.id || S.user.isAdmin); }

export function rebuildMarkers() {
  for (const g of typeLayers.values()) g.clearLayers();
  markerLayer.clear();
  for (const m of S.markers.values()) addMarkerLayer(m);
  refreshHeat();
  emit('markers:changed');
}
function addMarkerLayer(m) {
  const mk = makeMarker(m);
  mk.addTo(layerFor(m.type));
  markerLayer.set(m.id, mk);
}
function removeMarkerLayer(id) {
  const mk = markerLayer.get(id);
  if (mk) { mk.remove(); for (const g of typeLayers.values()) g.removeLayer(mk); markerLayer.delete(id); }
}

// realtime updates from server
export function onRemoteMarkers(kind, payload) {
  if (kind === 'reload') return loadMarkers();
  if (kind === 'add' || kind === 'update') for (const m of payload) { S.markers.set(m.id, m); removeMarkerLayer(m.id); addMarkerLayer(m); }
  if (kind === 'delete') for (const id of payload) { S.markers.delete(id); removeMarkerLayer(id); }
  refreshHeatSoon();
  emit('markers:changed');
}

export function setTypeEnabled(type, on) {
  if (on) { worldView.enabled.add(type); layerFor(type).addTo(map); }
  else { worldView.enabled.delete(type); map.removeLayer(layerFor(type)); }
  saveView();
  emit('markers:changed');
}

// ---------- popup ----------
function openMarkerPopup(id) {
  const m = S.markers.get(id);
  if (!m) return;
  const t = S.typeById.get(m.type);
  const near = nearestPoi([m.x, m.y]);
  const el = h(`<div class="pop">
    <h4><span class="ico">${markerSvg(m.type)}</span><span></span></h4>
    ${m.label ? `<div><b class="lbl"></b></div>` : ''}
    ${m.notes ? `<div class="notes" style="white-space:pre-wrap"></div>` : ''}
    <div class="muted">${gridCell([m.x, m.y])} · ${near ? `${fmtMeters(near.d)} from ${esc(near.poi.name)}` : ''}</div>
    <div class="muted">Added by ${esc(m.byName || 'unknown')}</div>
    <div class="row wrap"></div></div>`);
  $('h4 span:last-child', el).textContent = t?.name || m.type;
  if (m.label) $('.lbl', el).textContent = m.label;
  if (m.notes) $('.notes', el).textContent = m.notes;
  const row = $('.row', el);
  const btn = (label, fn, cls = '') => { const b = h(`<button class="btn sm ${cls}">${label}</button>`); b.onclick = fn; row.append(b); };
  if (S.role && S.role !== 'view') btn('Pin to drawing', () => { map.closePopup(); emit('marker:pin', m); });
  if (canChange(m)) {
    btn('Edit', () => { map.closePopup(); editMarker(m.id); });
    btn('Delete', () => { map.closePopup(); removeMarker(m.id); }, 'danger');
  }
  L.popup({ offset: [0, -8], autoPanPadding: [40, 40] }).setLatLng(ll(m.x, m.y)).setContent(el).openOn(map);
}

async function editMarker(id) {
  const m = S.markers.get(id);
  const body = h(`<div>
    <label class="field"><span>Type</span><select name="type">${S.catalog.types.map(t => `<option value="${t.id}" ${t.id === m.type ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
    <label class="field"><span>Label</span><input type="text" name="label" maxlength="60" value="${esc(m.label)}" placeholder="optional"></label>
    <label class="field"><span>Notes</span><textarea name="notes" maxlength="300" placeholder="e.g. Spawns ~60% of games, on the roof">${esc(m.notes)}</textarea></label>
    <div class="error"></div></div>`);
  await modal({
    title: 'Edit marker', body,
    buttons: [{ label: 'Cancel' }, { label: 'Save', class: 'primary', default: true, run: async () => {
      await api(`/markers/${id}`, { method: 'PATCH', body: { type: $('[name=type]', body).value, label: $('[name=label]', body).value, notes: $('[name=notes]', body).value } });
    } }],
  });
}

async function removeMarker(id) {
  try { await api(`/markers/${id}`, { method: 'DELETE' }); }
  catch (e) { toastError(e); }
}

// ---------- data edit mode ----------
export function setEditMode(on) {
  if (on && !S.user) { toast('Sign in to add spawn data.'); on = false; }
  worldView.editMode = on;
  map.getContainer().classList.toggle('data-edit', on);
  if (on) {
    emit('tool:request', 'select');
    if (!worldView.enabled.has(worldView.placeType)) setTypeEnabled(worldView.placeType, true);
  }
  rebuildMarkers();
  emit('dataedit:changed', on);
}

export function setPlaceType(t) {
  worldView.placeType = t;
  if (!worldView.enabled.has(t)) setTypeEnabled(t, true);
  emit('dataedit:changed', worldView.editMode);
}

export async function placeMarker([x, y]) {
  if (x < 0 || y < 0 || x > 2048 || y > 2048) return;
  try {
    const { markers } = await api('/markers', { method: 'POST', body: { type: worldView.placeType, x, y } });
    for (const m of markers) { myRecent.push(m.id); if (!S.markers.has(m.id)) onRemoteMarkers('add', [m]); }
  } catch (e) { toastError(e); }
}
export async function undoLastMarker() {
  const id = myRecent.pop();
  if (!id) return toast('Nothing to undo');
  await removeMarker(id);
}

// ---------- heatmaps ----------
function heatPoints(kind) {
  const pts = [];
  for (const m of S.markers.values()) {
    const t = S.typeById.get(m.type);
    if (!t || !t.heat?.includes(kind)) continue;
    const w = kind === 'loot' ? (t.loot || 1) : 1;
    pts.push([-m.y, m.x, w]);
  }
  return pts;
}
let heatTimer = null;
const refreshHeatSoon = () => { clearTimeout(heatTimer); heatTimer = setTimeout(refreshHeat, 300); };
export function refreshHeat() {
  if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
  if (!worldView.heat) return;
  const z = map.getZoom();
  // keep heat blobs a constant size on the map (radius is in screen px in leaflet.heat)
  const sc = map.getZoomScale(z, -1);
  heatLayer = L.heatLayer(heatPoints(worldView.heat), {
    radius: Math.max(4, worldView.heatRadius * sc), blur: Math.max(3, worldView.heatBlur * sc), max: worldView.heatMax, maxZoom: z, minOpacity: 0.15,
  }).addTo(map);
}
export function setHeat(patch) {
  Object.assign(worldView, patch);
  saveView();
  refreshHeat();
  emit('heat:changed');
}

// ---------- analysis ----------
export function countsIn(predicate) {
  const counts = {};
  let loot = 0, mats = 0;
  for (const m of S.markers.values()) {
    if (!predicate([m.x, m.y])) continue;
    counts[m.type] = (counts[m.type] || 0) + 1;
    const t = S.typeById.get(m.type);
    loot += t?.loot || 0;
    mats += t?.mats || 0;
  }
  return { counts, loot, mats };
}

export function analysePois(radiusM) {
  const rPx = radiusM / metersPerPx();
  const out = [];
  for (const p of S.meta?.pois || []) {
    const { counts, loot, mats } = countsIn(([x, y]) => Math.hypot(x - p.x, y - p.y) <= rPx);
    const g = k => counts[k] || 0;
    out.push({
      poi: p, loot, mats,
      chests: g('chest') + g('rare_chest'),
      floor: g('floor_loot'), ammo: g('ammo_box'),
      mobility: g('launch_pad') + g('rift') + g('zipline') + g('vehicle'),
      healing: g('cooler') + g('forage') + g('fishing') + g('campfire'),
      services: g('vending') + g('upgrade') + g('reboot') + g('npc'),
    });
  }
  return out;
}

export function exportMarkers() {
  const data = { format: 'vibenite-markers', season: S.meta?.season?.key, markers: [...S.markers.values()].map(({ type, x, y, label, notes }) => ({ type, x, y, label, notes })) };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = `spawns-${S.meta?.season?.key || 'season'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function importMarkers() {
  const inp = h('<input type="file" accept=".json,.csv,application/json,text/csv">');
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const text = await f.text();
      let markers;
      if (/\.csv$/i.test(f.name)) {
        // CSV: type,x,y[,label[,notes]] with x/y in map pixels (0-2048).
        // A header row of "type,wx,wy,..." means in-game world coordinates (cm) instead.
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        const world = /^\s*type\s*,\s*wx\s*,\s*wy/i.test(lines[0] || '');
        markers = lines.map(l => l.split(',')).filter(c => c.length >= 3 && !isNaN(+c[1]) && c[1].trim() !== '').map(c => ({
          type: c[0].trim(), ...(world ? { wx: +c[1], wy: +c[2] } : { x: +c[1], y: +c[2] }), label: (c[3] || '').trim(), notes: (c[4] || '').trim(),
        }));
      } else markers = JSON.parse(text).markers || [];
      if (!markers.length) throw new Error('No markers found in file.');
      if (!await confirmBox('Import spawn data', `Add ${markers.length} markers to the shared ${S.meta?.season?.name || ''} data?`, { okLabel: 'Import' })) return;
      const r = await api('/markers', { method: 'POST', body: { markers } });
      toast(`Imported ${r.count} markers`, 'ok');
    } catch (e) { toastError(e); }
  };
  inp.click();
}

export async function bulkDeleteInSelection(shape, containsPoint) {
  const ids = [...S.markers.values()].filter(m => containsPoint(shape, [m.x, m.y]) && canChange(m)).map(m => m.id);
  if (!ids.length) return toast('No markers you can delete inside that shape.');
  if (!await confirmBox('Delete spawn markers', `Delete ${ids.length} markers inside the selected shape? This affects everyone's maps.`, { danger: true, okLabel: 'Delete' })) return;
  try { const r = await api('/markers/bulk-delete', { method: 'POST', body: { ids } }); toast(`Deleted ${r.deleted}`); } catch (e) { toastError(e); }
}

export const initWorldEvents = () => map.on('zoomend', refreshHeatSoon);
