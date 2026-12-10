// Leaflet map setup: image, coordinate helpers, grid, POI labels, coordinate HUD.
import { S, emit } from './state.js';
import { $ } from '../common.js';

export let map;
const SIZE = 2048;
export const ll = (x, y) => L.latLng(-y, x);
export const px = latlng => [latlng.lng, -latlng.lat];
export const toPx = p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

const layers = {};
export const view = { grid: false, pois: true, landmarks: true, labelsImage: false };

export function metersPerPx() { return S.meta?.metersPerPx || 1.51; }
export function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
export function polyLength(pts) { let d = 0; for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]); return d; }
export function fmtMeters(pxLen) {
  const m = pxLen * metersPerPx();
  return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m';
}
export function gridCell([x, y]) {
  if (x < 0 || y < 0 || x > SIZE || y > SIZE) return '';
  return 'ABCDEFGHIJ'[Math.min(9, Math.floor(x / (SIZE / 10)))] + (Math.min(9, Math.floor(y / (SIZE / 10))) + 1);
}
export function nearestPoi([x, y]) {
  let best = null, bd = Infinity;
  for (const p of S.meta?.pois || []) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
  return best ? { poi: best, d: bd } : null;
}

export function initMap() {
  map = L.map('map', {
    crs: L.CRS.Simple, minZoom: -3, maxZoom: 2, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 90,
    attributionControl: true, zoomControl: false, boxZoom: false, doubleClickZoom: false, keyboard: false,
    maxBounds: L.latLngBounds(ll(-700, -700), ll(SIZE + 700, SIZE + 700)), maxBoundsViscosity: 0.7,
    renderer: L.svg({ padding: 0.5 }),
  });
  map.attributionControl.setPrefix(false).addAttribution('Map & POIs: <a href="https://fortnite-api.com" target="_blank" rel="noopener">fortnite-api.com</a> · Fortnite © Epic Games');
  const bounds = [ll(0, 0), ll(SIZE, SIZE)];
  const v = S.meta?.imageVersion || 0;
  layers.base = L.imageOverlay(`/map/blank.png?v=${v}`, bounds, { interactive: false }).addTo(map);
  layers.labelsImg = L.imageOverlay(`/map/labels.png?v=${v}`, bounds, { interactive: false });

  // panes (z-order): heat (overlayPane 400) < drawings 450 < world markers 600 < draw icons 640 < handles 700 < cursors 720
  map.createPane('grid').style.zIndex = 380;
  map.createPane('drawings').style.zIndex = 450;
  map.createPane('poi').style.zIndex = 500;
  map.createPane('dicons').style.zIndex = 640;
  map.createPane('handles').style.zIndex = 700;
  map.createPane('cursors').style.zIndex = 720;
  map.getPane('poi').style.pointerEvents = 'none';
  map.getPane('cursors').style.pointerEvents = 'none';

  const saved = JSON.parse(sessionStorage.getItem('vn.view.' + (S.mapId || 'explore')) || 'null');
  if (saved) map.setView([saved.lat, saved.lng], saved.zoom, { animate: false });
  else map.fitBounds(bounds, { padding: [10, 10] });

  buildGrid();
  buildPois();
  zoomClasses();
  map.on('zoomend', zoomClasses);
  map.on('moveend', () => {
    const c = map.getCenter();
    sessionStorage.setItem('vn.view.' + (S.mapId || 'explore'), JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
    emit('view:moved');
  });

  const hud = $('#coords');
  map.on('mousemove', e => {
    const p = px(e.latlng);
    const near = nearestPoi(p);
    hud.textContent = `${gridCell(p) || '—'} · ${Math.round(p[0])}, ${Math.round(p[1])}${near ? ` · ${fmtMeters(near.d)} from ${near.poi.name}` : ''}`;
  });

  $('#zoomIn').onclick = () => map.zoomIn();
  $('#zoomOut').onclick = () => map.zoomOut();
  $('#zoomFit').onclick = fitMap;
  return map;
}

export function fitMap() { map.flyToBounds([ll(0, 0), ll(SIZE, SIZE)], { padding: [10, 10], duration: 0.5 }); }

function zoomClasses() {
  const z = map.getZoom();
  const c = map.getContainer();
  c.classList.toggle('map-z-lo', z < -1.25);
  c.classList.toggle('map-z-mid', z >= -1.25 && z < 0);
}

function buildGrid() {
  const g = L.layerGroup();
  const step = SIZE / 10;
  for (let i = 0; i <= 10; i++) {
    const style = { color: '#ffffff', weight: 1, opacity: 0.35, interactive: false, pane: 'grid', dashArray: i % 10 ? '4 6' : null };
    L.polyline([ll(i * step, 0), ll(i * step, SIZE)], style).addTo(g);
    L.polyline([ll(0, i * step), ll(SIZE, i * step)], style).addTo(g);
  }
  for (let i = 0; i < 10; i++) {
    const mk = (x, y, t) => L.marker(ll(x, y), { interactive: false, pane: 'poi', icon: L.divIcon({ className: '', html: `<div class="grid-label">${t}</div>`, iconSize: [0, 0] }) }).addTo(g);
    mk(i * step + step / 2, 14, 'ABCDEFGHIJ'[i]);
    mk(14, i * step + step / 2, i + 1);
  }
  layers.grid = g;
}

function buildPois() {
  layers.pois = L.layerGroup();
  layers.landmarks = L.layerGroup();
  for (const p of S.meta?.pois || []) {
    const m = L.marker(ll(p.x, p.y), {
      interactive: false, pane: 'poi', keyboard: false,
      icon: L.divIcon({ className: '', html: `<div class="poi-label ${p.kind}"></div>`, iconSize: [0, 0] }),
    });
    m.once('add', () => { m.getElement().firstChild.textContent = p.name; });
    m.addTo(p.kind === 'major' ? layers.pois : layers.landmarks);
  }
}

export function setView(key, on) {
  view[key] = on;
  const L_ = { grid: layers.grid, pois: layers.pois, landmarks: layers.landmarks, labelsImage: layers.labelsImg }[key];
  if (key === 'labelsImage') {
    if (on) { layers.labelsImg.addTo(map); map.removeLayer(layers.base); }
    else { layers.base.addTo(map); map.removeLayer(layers.labelsImg); }
    return;
  }
  if (on) L_.addTo(map); else map.removeLayer(L_);
}

export function initViewToggles() {
  const savedV = JSON.parse(localStorage.getItem('vn.viewToggles') || 'null');
  Object.assign(view, savedV || {});
  for (const k of Object.keys(view)) setView(k, view[k]);
}
export function toggleView(key, on = !view[key]) {
  setView(key, on);
  localStorage.setItem('vn.viewToggles', JSON.stringify(view));
  emit('view:toggled', key, on);
}
