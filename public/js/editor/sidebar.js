// Sidebar: map data layers & heatmaps, drawings list, drop-spot analyser.
import { S, emit, on, canEdit, shapeLabel, SHAPE_NAMES } from './state.js';
import { map, ll, view, toggleView, metersPerPx, gridCell } from './mapview.js';
import { markerSvg } from './icons.js';
import { worldView, setTypeEnabled, setHeat, setEditMode, setPlaceType, undoLastMarker, analysePois, exportMarkers, importMarkers } from './world.js';
import { patchShapes, deleteShapes, commit } from './ops.js';
import { selectOnly, editLabel } from './tools.js';
import { shapeBounds } from './shapes.js';
import { $, $$, h, esc, ICON, menu } from '../common.js';

export function initSidebar() {
  $$('.side-tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  showTab(localStorage.getItem('vn.sidetab') || 'layers');
  $('#sidebarToggle').onclick = toggleSidebar;
  if (innerWidth < 860 || localStorage.getItem('vn.sidebar') === 'closed') $('#sidebar').classList.add('closed');
  renderLayers();
  renderDrawings();
  on('markers:changed', renderCountsSoon);
  on('dataedit:changed', renderLayers);
  on('heat:changed', renderLayers);
  on('view:toggled', renderLayers);
  on('shapes:changed', renderDrawingsSoon);
  on('selection:changed', renderDrawingsSoon);
  on('role:changed', () => { renderLayers(); renderDrawings(); });
}

export function toggleSidebar() {
  const sb = $('#sidebar');
  sb.classList.toggle('closed');
  localStorage.setItem('vn.sidebar', sb.classList.contains('closed') ? 'closed' : 'open');
  setTimeout(() => map.invalidateSize(), 200);
}

function showTab(t) {
  localStorage.setItem('vn.sidetab', t);
  $$('.side-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  for (const id of ['layers', 'drawings', 'drops']) $('#tab-' + id).classList.toggle('hidden', id !== t);
  if (t === 'drops') renderDrops();
}

// ---------------- layers ----------------
function counts() {
  const c = {};
  for (const m of S.markers.values()) c[m.type] = (c[m.type] || 0) + 1;
  return c;
}

let countsTimer = null;
function renderCountsSoon() {
  clearTimeout(countsTimer);
  countsTimer = setTimeout(() => {
    if ((S.markers.size === 0) !== !!$('#tab-layers .callout.warn')) return renderLayers();
    const c = counts();
    $$('#tab-layers [data-type]').forEach(el => { const n = $('.n', el); if (n) n.textContent = c[el.dataset.type] || 0; });
    const total = $('#tab-layers [data-total]'); if (total) total.textContent = S.markers.size;
    if (!$('#tab-drops').classList.contains('hidden')) renderDrops();
  }, 150);
}

function renderLayers() {
  const box = $('#tab-layers');
  const c = counts();
  const cat = S.catalog;
  const empty = S.markers.size === 0;
  box.innerHTML = `
    <div class="sec">
      <div class="sec-h">Map</div>
      <div class="toggles">
        ${[['pois', 'POI names'], ['landmarks', 'Landmark names'], ['grid', 'Grid (A1–J10)'], ['labelsImage', 'Official labelled map']].map(([k, n]) =>
          `<label class="layer"><input type="checkbox" data-view="${k}" ${view[k] ? 'checked' : ''}><span>${n}</span></label>`).join('')}
        <label class="layer"><input type="checkbox" data-hide ${S.hideDrawings ? '' : 'checked'}><span>Show drawings</span><span class="n"><kbd>H</kbd></span></label>
      </div>
    </div>

    <div class="sec">
      <div class="sec-h">Heatmap</div>
      <select id="heatSel"><option value="">Off</option>${cat.heatmaps.map(hm => `<option value="${hm.id}" ${worldView.heat === hm.id ? 'selected' : ''}>${esc(hm.name)}</option>`).join('')}</select>
      <div class="${worldView.heat ? '' : 'hidden'}">
        <div class="legend-bar"></div><div class="row small muted"><span>fewer</span><span class="spacer"></span><span>more</span></div>
        <div class="mini" style="margin-top:6px">
          <span>Radius</span><input type="range" min="8" max="70" value="${worldView.heatRadius}" data-heat="heatRadius"><output>${worldView.heatRadius}</output>
          <span>Blur</span><input type="range" min="5" max="60" value="${worldView.heatBlur}" data-heat="heatBlur"><output>${worldView.heatBlur}</output>
          <span>Saturate</span><input type="range" min="1" max="20" value="${worldView.heatMax}" data-heat="heatMax"><output>${worldView.heatMax}</output>
        </div>
      </div>
    </div>

    <div class="sec">
      <div class="sec-h">Spawns <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:600">· <span data-total>${S.markers.size}</span> mapped</span><span class="spacer"></span>
        <button class="btn ghost sm" data-all="1">All</button><button class="btn ghost sm" data-all="0">None</button></div>
      ${empty ? `<div class="callout warn">No spawn data for this season yet. Turn on <b>Edit spawn data</b> below and click the map to add chests, floor loot, launch pads and more. Everyone's maps share the same data.</div>` : ''}
      ${cat.groups.map(g => `
        <div class="sec-h" style="margin-top:10px;font-size:10px">${esc(g.name)}</div>
        ${cat.types.filter(t => t.group === g.id).map(t => `
          <div class="layer ${worldView.enabled.has(t.id) ? '' : 'off'}" data-type="${t.id}">
            <span class="ico">${markerSvg(t.id)}</span><span>${esc(t.name)}</span><span class="n">${c[t.id] || 0}</span>
          </div>`).join('')}`).join('')}
    </div>

    <div class="sec">
      <div class="sec-h">Contribute</div>
      <label class="layer"><input type="checkbox" id="editData" ${worldView.editMode ? 'checked' : ''}><b>Edit spawn data</b></label>
      ${worldView.editMode ? `
        <div class="callout">Click the map to place a <b>${esc(S.typeById.get(worldView.placeType)?.name)}</b>. Drag your markers to move them, right-click to delete. <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes the last one.</div>
        <div class="palette-grid">${cat.types.map(t => `<button data-place="${t.id}" class="${worldView.placeType === t.id ? 'on' : ''}"><span class="ico">${markerSvg(t.id)}</span>${esc(t.name)}</button>`).join('')}</div>
        <div class="row wrap" style="margin-top:8px"><button class="btn sm" data-undo>${ICON.undo} Undo last</button></div>` : ''}
      <div class="row wrap" style="margin-top:8px">
        <button class="btn sm" data-export>${ICON.download} Export data</button>
        ${S.user ? `<button class="btn sm" data-import>${ICON.upload} Import</button>` : ''}
      </div>
      <p class="small muted">Spawn data is shared by everyone on this site and kept per season (${esc(S.meta?.season?.name || '')}). Imports over 50 markers need an admin.</p>
    </div>`;

  $$('[data-view]', box).forEach(i => i.onchange = () => toggleView(i.dataset.view, i.checked));
  $('[data-hide]', box).onchange = e => emit('drawings:toggle', !e.target.checked);
  $('#heatSel', box).onchange = e => setHeat({ heat: e.target.value });
  $$('[data-heat]', box).forEach(r => r.oninput = () => { r.nextElementSibling.textContent = r.value; setHeat({ [r.dataset.heat]: +r.value }); });
  $$('[data-type]', box).forEach(el => el.onclick = () => {
    const on = !worldView.enabled.has(el.dataset.type);
    setTypeEnabled(el.dataset.type, on);
    el.classList.toggle('off', !on);
  });
  $$('[data-all]', box).forEach(b => b.onclick = () => {
    for (const t of S.catalog.types) setTypeEnabled(t.id, b.dataset.all === '1');
    renderLayers();
  });
  $('#editData', box).onchange = e => setEditMode(e.target.checked);
  $$('[data-place]', box).forEach(b => b.onclick = () => setPlaceType(b.dataset.place));
  $('[data-undo]', box)?.addEventListener('click', undoLastMarker);
  $('[data-export]', box).onclick = exportMarkers;
  $('[data-import]', box)?.addEventListener('click', importMarkers);
}

// ---------------- drawings ----------------
let drawTimer = null;
function renderDrawingsSoon() { clearTimeout(drawTimer); drawTimer = setTimeout(renderDrawings, 60); }

function typeIcon(t) {
  return ICON[{ freehand: 'pen', line: 'line', arrow: 'arrow', path: 'path', polygon: 'polygon', zone: 'zone', rect: 'rect', circle: 'circle', text: 'text', pin: 'pin', measure: 'measure', bus: 'bus' }[t]] || '';
}

function renderDrawings() {
  const box = $('#tab-drawings');
  $('#shapeCount').textContent = S.order.length;
  const editable = canEdit();
  const q = box.querySelector('#shapeFilter')?.value || '';
  const ids = [...S.order].reverse().filter(id => {
    const s = S.shapes.get(id);
    return s && (!q || (shapeLabel(s) + ' ' + (s.text || '') + ' ' + SHAPE_NAMES[s.type]).toLowerCase().includes(q.toLowerCase()));
  });
  const hadFocus = document.activeElement?.id === 'shapeFilter';
  box.innerHTML = `
    <div class="row" style="margin-bottom:8px"><input type="search" id="shapeFilter" placeholder="Filter drawings…" value="${esc(q)}"></div>
    ${!S.order.length ? `<div class="callout">Nothing drawn yet. Pick a tool on the left of the map${editable ? '' : ' (you need edit access)'}. Press <kbd>?</kbd> to see the keyboard shortcuts.</div>` : ''}
    <div class="shape-list"></div>
    ${S.order.length ? `<div class="row wrap" style="margin-top:10px">
      <button class="btn sm" data-showall>${ICON.eye} Show all</button>
      ${editable ? `<button class="btn sm danger" data-clear>${ICON.trash} Clear all</button>` : ''}
    </div>` : ''}`;
  const list = $('.shape-list', box);
  for (const id of ids) {
    const s = S.shapes.get(id);
    const row = h(`<div class="shape-row ${S.selection.has(id) ? 'sel' : ''} ${s.hidden ? 'hid' : ''}" data-id="${esc(id)}" draggable="${editable}">
      <span class="sw" style="background:${esc(s.style.color)}"></span><span class="ti">${typeIcon(s.type)}</span>
      <span class="nm"></span>
      <span class="acts">
        <button data-a="hide" class="${s.hidden ? 'on' : ''}" title="${s.hidden ? 'Show' : 'Hide'}">${s.hidden ? ICON.eyeOff : ICON.eye}</button>
        ${editable ? `<button data-a="lock" class="${s.locked ? 'on' : ''}" title="${s.locked ? 'Unlock' : 'Lock'}">${s.locked ? ICON.lock : ICON.unlock}</button>
        <button data-a="del" title="Delete">${ICON.trash}</button>` : ''}
      </span></div>`);
    $('.nm', row).textContent = shapeLabel(s);
    row.onclick = e => {
      if (e.target.closest('[data-a]')) return;
      selectOnly(id, e.shiftKey || e.ctrlKey || e.metaKey);
      zoomTo(s);
    };
    row.ondblclick = () => renameShape(id);
    row.oncontextmenu = e => { e.preventDefault(); emit('shape:context', id, { originalEvent: e }); };
    $$('[data-a]', row).forEach(b => b.onclick = () => {
      const a = b.dataset.a;
      if (a === 'hide') { if (editable) patchShapes([id], x => { x.hidden = !x.hidden; }); else { s.hidden = !s.hidden; emit('shapes:changed', { kind: 'update', shapes: [s] }); } }
      if (a === 'lock') patchShapes([id], x => { x.locked = !x.locked; });
      if (a === 'del') deleteShapes([id]);
    });
    // drag to reorder (top of list = drawn on top)
    row.ondragstart = e => { e.dataTransfer.setData('text/plain', id); row.style.opacity = .5; };
    row.ondragend = () => { row.style.opacity = ''; };
    row.ondragover = e => { e.preventDefault(); };
    row.ondrop = e => {
      e.preventDefault();
      const from = e.dataTransfer.getData('text/plain');
      if (!from || from === id) return;
      const order = S.order.filter(x => x !== from);
      const idx = order.indexOf(id);
      order.splice(idx + 1, 0, from);
      commit({ kind: 'order', ids: order });
    };
    list.append(row);
  }
  const f = $('#shapeFilter', box);
  f.oninput = renderDrawingsSoon;
  if (hadFocus) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  $('[data-showall]', box)?.addEventListener('click', () => {
    const hidden = S.order.filter(id => S.shapes.get(id)?.hidden);
    if (hidden.length && editable) patchShapes(hidden, x => { x.hidden = false; });
    emit('drawings:toggle', false);
  });
  $('[data-clear]', box)?.addEventListener('click', () => emit('clear:request'));
}

export async function renameShape(id) {
  const s = S.shapes.get(id);
  if (!s || !canEdit()) return;
  const { prompt } = await import('../common.js');
  const n = await prompt('Name in list', { value: s.name, placeholder: shapeLabel(s), okLabel: 'Save' });
  if (n == null) return;
  patchShapes([id], x => { x.name = n.slice(0, 80); });
}

export function zoomTo(s) {
  const [[x0, y0], [x1, y1]] = shapeBounds(s);
  const b = L.latLngBounds(ll(x0, y0), ll(x1, y1)).pad(0.4);
  if (x1 - x0 < 30 && y1 - y0 < 30) map.flyTo(b.getCenter(), Math.max(map.getZoom(), 0.5), { duration: 0.4 });
  else map.flyToBounds(b, { maxZoom: 1.5, duration: 0.4 });
}

// ---------------- drop spot analyser ----------------
const dropState = { radius: +localStorage.getItem('vn.dropRadius') || 150, sort: 'loot', majorOnly: false };
function renderDrops() {
  const box = $('#tab-drops');
  const cols = [['loot', 'Loot'], ['chests', 'Chest'], ['floor', 'Floor'], ['ammo', 'Ammo'], ['mats', 'Mats'], ['mobility', 'Move'], ['healing', 'Heal']];
  let rows = analysePois(dropState.radius);
  // several landmarks share a name (e.g. Infinite Ruins): add the grid square to tell them apart
  const nameCount = {};
  for (const r of rows) nameCount[r.poi.name] = (nameCount[r.poi.name] || 0) + 1;
  for (const r of rows) r.label = nameCount[r.poi.name] > 1 ? `${r.poi.name} (${gridCell([r.poi.x, r.poi.y])})` : r.poi.name;
  if (dropState.majorOnly) rows = rows.filter(r => r.poi.kind === 'major');
  rows.sort((a, b) => b[dropState.sort] - a[dropState.sort] || a.poi.name.localeCompare(b.poi.name));
  const max = Math.max(1, ...rows.map(r => r[dropState.sort]));
  box.innerHTML = `
    <div class="callout">Ranks each POI by the spawns mapped within the radius. Loot score weights rare chests and vaults above regular chests and floor loot. Click a row to fly there.</div>
    <div class="mini"><span>Radius</span><input type="range" min="50" max="400" step="10" value="${dropState.radius}" id="dropR"><output>${dropState.radius} m</output></div>
    <label class="layer" style="margin:6px 0"><input type="checkbox" id="majorOnly" ${dropState.majorOnly ? 'checked' : ''}> Named POIs only</label>
    ${S.markers.size === 0 ? '<div class="callout warn">No spawn data yet, so every count is 0. Add some under Map data → Edit spawn data.</div>' : ''}
    <div style="overflow-x:auto"><table class="rank"><thead><tr><th>POI</th>${cols.map(([k, n]) => `<th data-k="${k}" class="${dropState.sort === k ? 'on' : ''}">${n}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr data-i="${i}"><td class="nm" title="${esc(r.label)}">${r.poi.kind === 'major' ? '<b>' : ''}${esc(r.label)}${r.poi.kind === 'major' ? '</b>' : ''}<div class="bar" style="width:${(r[dropState.sort] / max) * 100}%"></div></td>${cols.map(([k]) => `<td>${r[k]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  $('#dropR', box).oninput = e => { dropState.radius = +e.target.value; localStorage.setItem('vn.dropRadius', dropState.radius); e.target.nextElementSibling.textContent = dropState.radius + ' m'; renderDropsSoon(); showRadius(); };
  $('#majorOnly', box).onchange = e => { dropState.majorOnly = e.target.checked; renderDrops(); };
  $$('th[data-k]', box).forEach(th => th.onclick = () => { dropState.sort = th.dataset.k; renderDrops(); });
  $$('tr[data-i]', box).forEach(tr => {
    const r = rows[+tr.dataset.i];
    tr.onclick = () => { map.flyTo(ll(r.poi.x, r.poi.y), 1, { duration: 0.5 }); showRadius(r.poi); };
    tr.onmouseenter = () => showRadius(r.poi);
  });
}
let dropsTimer = null;
function renderDropsSoon() { clearTimeout(dropsTimer); dropsTimer = setTimeout(renderDrops, 120); }
let radiusLayer = null, radiusPoi = null, radiusTimer = null;
function showRadius(poi = radiusPoi) {
  if (!poi) return;
  radiusPoi = poi;
  if (radiusLayer) map.removeLayer(radiusLayer);
  radiusLayer = L.circle(ll(poi.x, poi.y), { radius: dropState.radius / metersPerPx(), color: '#ffd23f', weight: 2, dashArray: '6 6', fillOpacity: 0.08, interactive: false, pane: 'handles' }).addTo(map);
  clearTimeout(radiusTimer);
  radiusTimer = setTimeout(() => { if (radiusLayer) { map.removeLayer(radiusLayer); radiusLayer = null; } }, 4000);
}
