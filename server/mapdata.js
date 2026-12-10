// Fetches & caches the live Fortnite map (image + POIs) from fortnite-api.com.
const fs = require('fs');
const path = require('path');
const { CACHE_DIR, MAP_API, MAP_REFRESH_HOURS, CAL, MAP_SIZE, SEASON_NAME, SEASON_KEY } = require('./config');

fs.mkdirSync(CACHE_DIR, { recursive: true });
const META_FILE = path.join(CACHE_DIR, 'map.json');
const BLANK_FILE = path.join(CACHE_DIR, 'map-blank.png');
const LABELS_FILE = path.join(CACHE_DIR, 'map-labels.png');

let meta = null;
try { meta = JSON.parse(fs.readFileSync(META_FILE, 'utf8')); } catch { /* no cache yet */ }

function worldToPx(x, y) {
  return [CAL.offsetX + x * CAL.scale, CAL.offsetY + y * CAL.scale];
}

function poiKind(id) {
  if (/\.POI\./.test(id)) return 'major';
  return 'landmark';
}

async function download(url, file) {
  const res = await fetch(url, { headers: { 'User-Agent': 'vibenite-dropmap-maker' } });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file + '.tmp', buf);
  fs.renameSync(file + '.tmp', file);
  return buf.length;
}

async function refresh() {
  try {
    const res = await fetch(MAP_API, { headers: { 'User-Agent': 'vibenite-dropmap-maker' } });
    if (!res.ok) throw new Error(`map api ${res.status}`);
    const json = await res.json();
    const d = json.data;
    const pois = (d.pois || []).map(p => {
      const [px, py] = worldToPx(p.location.x, p.location.y);
      return { id: p.id, name: p.name, kind: poiKind(p.id), world: p.location, x: +px.toFixed(1), y: +py.toFixed(1) };
    });
    await download(d.images.blank, BLANK_FILE);
    await download(d.images.pois, LABELS_FILE);
    meta = { fetchedAt: Date.now(), source: MAP_API, pois, imageVersion: Date.now() };
    fs.writeFileSync(META_FILE, JSON.stringify(meta));
    console.log(`[map] refreshed: ${pois.length} POIs`);
  } catch (e) {
    console.warn('[map] refresh failed:', e.message, meta ? '(using cache)' : '(no cache!)');
  }
}

function getMeta() {
  return {
    season: { key: SEASON_KEY, name: SEASON_NAME },
    size: MAP_SIZE,
    metersPerPx: 1 / CAL.scale / 100, // world units are cm
    available: !!meta && fs.existsSync(BLANK_FILE),
    fetchedAt: meta?.fetchedAt || null,
    imageVersion: meta?.imageVersion || 0,
    pois: meta?.pois || [],
  };
}

function start() {
  const stale = !meta || Date.now() - meta.fetchedAt > MAP_REFRESH_HOURS * 36e5 || !fs.existsSync(BLANK_FILE);
  const p = stale ? refresh() : Promise.resolve();
  setInterval(refresh, MAP_REFRESH_HOURS * 36e5).unref();
  return p;
}

module.exports = { start, refresh, getMeta, BLANK_FILE, LABELS_FILE, worldToPx };
