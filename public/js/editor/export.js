// Renders the map + drawings to a canvas (PNG export, thumbnails). Independent of Leaflet.
import { S } from './state.js';
import { dist, polyLength, fmtMeters } from './mapview.js';
import { worldView } from './world.js';
import { view } from './mapview.js';

let imgCache = {};
function loadImg(src) {
  if (imgCache[src]) return imgCache[src];
  imgCache[src] = new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  return imgCache[src];
}

function dash(ctx, st, k) {
  if (st.dash === 'dash') ctx.setLineDash([st.weight * 2.5 * k, st.weight * 2 * k]);
  else if (st.dash === 'dot') ctx.setLineDash([1, st.weight * 2 * k]);
  else ctx.setLineDash([]);
}
function rgba(hex, a) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
}
function label(ctx, text, x, y, k, { bg = 'rgba(0,0,0,.65)', color = '#fff', size = 12 } = {}) {
  ctx.save();
  ctx.font = `800 ${size * k}px Inter, Segoe UI, Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 10 * k, hgt = (size + 6) * k;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect?.(x - w / 2, y - hgt / 2, w, hgt, 4 * k); ctx.fill();
  ctx.fillStyle = color; ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * @param {number} outSize output px (square)
 * @param {object} opts { markers, grid, pois, region:[x0,y0,x1,y1] }
 */
export async function renderCanvas(outSize = 2048, opts = {}) {
  const region = opts.region || [0, 0, 2048, 2048];
  const rw = region[2] - region[0], rh = region[3] - region[1];
  const sc = outSize / Math.max(rw, rh);
  const W = Math.round(rw * sc), H = Math.round(rh * sc);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const k = Math.max(0.35, sc * (opts.uiScale || 1.4)); // size multiplier for strokes/labels
  const T = ([x, y]) => [(x - region[0]) * sc, (y - region[1]) * sc];

  const img = await loadImg(`/map/${view.labelsImage ? 'labels' : 'blank'}.png?v=${S.meta?.imageVersion || 0}`);
  ctx.fillStyle = '#0a2a55'; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, region[0], region[1], rw, rh, 0, 0, W, H);

  if (opts.grid) {
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = Math.max(1, k * 0.7);
    for (let i = 0; i <= 10; i++) {
      const a = T([i * 204.8, 0]), b = T([i * 204.8, 2048]); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
      const c1 = T([0, i * 204.8]), d = T([2048, i * 204.8]); ctx.beginPath(); ctx.moveTo(...c1); ctx.lineTo(...d); ctx.stroke();
    }
    for (let i = 0; i < 10; i++) {
      label(ctx, 'ABCDEFGHIJ'[i], ...T([i * 204.8 + 102.4, 14]), k, { bg: 'transparent' });
      label(ctx, String(i + 1), ...T([14, i * 204.8 + 102.4]), k, { bg: 'transparent' });
    }
  }

  if (opts.markers) {
    for (const m of S.markers.values()) {
      if (!worldView.enabled.has(m.type)) continue;
      const t = S.typeById.get(m.type);
      const [x, y] = T([m.x, m.y]);
      ctx.beginPath(); ctx.arc(x, y, Math.max(2, 5 * k), 0, Math.PI * 2);
      ctx.fillStyle = t?.color || '#ccc'; ctx.fill();
      ctx.lineWidth = Math.max(1, 1.2 * k); ctx.strokeStyle = '#0b0f1e'; ctx.stroke();
    }
  }

  if (opts.pois && !view.labelsImage) {
    for (const p of S.meta?.pois || []) {
      if (p.kind !== 'major' && !opts.landmarks) continue;
      const [x, y] = T([p.x, p.y]);
      ctx.save();
      ctx.font = `italic 900 ${(p.kind === 'major' ? 17 : 11) * k}px Impact, Arial Narrow, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3 * k; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(p.name.toUpperCase(), x, y);
      ctx.fillStyle = '#fff'; ctx.fillText(p.name.toUpperCase(), x, y);
      ctx.restore();
    }
  }

  if (!S.hideDrawings) for (const id of S.order) {
    const s = S.shapes.get(id);
    if (!s || s.hidden) continue;
    drawShape(ctx, s, T, sc, k);
  }

  if (opts.watermark) {
    ctx.save();
    ctx.font = `800 ${12 * k}px Inter, Arial`;
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.textAlign = 'right';
    ctx.fillText(`${S.map?.title || 'Vibenite'} · ${S.meta?.season?.name || ''}`, W - 10 * k, H - 10 * k);
    ctx.restore();
  }
  return c;
}

function drawShape(ctx, s, T, sc, k) {
  const st = s.style;
  const pts = s.points.map(T);
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.lineWidth = st.weight * k;
  ctx.strokeStyle = rgba(st.color, st.opacity);
  ctx.fillStyle = rgba(st.fill || st.color, st.fillOpacity);
  dash(ctx, st, k);
  const path = (closed) => { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); if (closed) ctx.closePath(); };
  switch (s.type) {
    case 'freehand': case 'line': case 'arrow': case 'bus': case 'path': case 'measure': {
      if (s.type === 'measure') ctx.setLineDash([st.weight * 2 * k, st.weight * 1.5 * k]);
      path(false); ctx.stroke();
      if ((s.type === 'arrow' || s.type === 'bus' || (st.arrow && s.type === 'path')) && pts.length > 1) {
        const a = pts[pts.length - 2], b = pts[pts.length - 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
        const size = Math.max((s.type === 'bus' ? 22 : 16), st.weight * 3.2) * k;
        const bx = b[0] - ux * size, by = b[1] - uy * size, w = size * 0.55;
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(b[0] + ux * st.weight * 0.6 * k, b[1] + uy * st.weight * 0.6 * k); ctx.lineTo(bx - uy * w, by + ux * w); ctx.lineTo(bx + uy * w, by - ux * w); ctx.closePath();
        ctx.fillStyle = rgba(st.color, st.opacity); ctx.fill();
      }
      if (s.type === 'path') {
        pts.forEach((p, i) => {
          ctx.setLineDash([]);
          ctx.beginPath(); ctx.arc(p[0], p[1], 10 * k, 0, Math.PI * 2); ctx.fillStyle = st.color; ctx.fill();
          ctx.lineWidth = 2 * k; ctx.strokeStyle = '#fff'; ctx.stroke();
          ctx.fillStyle = '#111'; ctx.font = `900 ${11 * k}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), p[0], p[1] + 0.5);
        });
        const e = pts[pts.length - 1];
        label(ctx, fmtMeters(polyLength(s.points)) + (s.text ? ' · ' + s.text : ''), e[0], e[1] + 22 * k, k);
      }
      if (s.type === 'measure') { const a = pts[0], b = pts[pts.length - 1]; label(ctx, fmtMeters(polyLength(s.points)), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, k); }
      if (s.type === 'bus') label(ctx, '🚌 ' + (s.text || 'BUS'), pts[0][0], pts[0][1], k, { bg: st.color });
      break;
    }
    case 'polygon': case 'zone': path(true); ctx.fill(); ctx.stroke(); textCenter(); break;
    case 'rect': {
      const [a, b] = [pts[0], pts[1] || pts[0]];
      ctx.beginPath(); ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      ctx.fill(); ctx.stroke(); textCenter(); break;
    }
    case 'circle': {
      const r = s.points[1] ? dist(s.points[0], s.points[1]) * sc : 1;
      ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); textCenter(); break;
    }
    case 'text': {
      ctx.font = `800 ${st.fontSize * k}px Inter, Segoe UI, Arial, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lines = (s.text || '').split('\n');
      const lh = st.fontSize * k * 1.1;
      lines.forEach((ln, i) => {
        const y = pts[0][1] + (i - (lines.length - 1) / 2) * lh;
        ctx.lineWidth = 3 * k; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.setLineDash([]); ctx.strokeText(ln, pts[0][0], y);
        ctx.fillStyle = rgba(st.color, st.opacity); ctx.fillText(ln, pts[0][0], y);
      });
      break;
    }
    case 'pin': {
      const [x, y] = pts[0];
      const r = 13 * k;
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - r * 1.6, r, Math.PI * 0.75, Math.PI * 2.25); ctx.closePath();
      ctx.fillStyle = st.color; ctx.fill(); ctx.lineWidth = 2 * k; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y - r * 1.6, r * 0.38, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      if (s.text) label(ctx, s.text, x, y + 12 * k, k);
      break;
    }
  }
  function textCenter() {
    if (!s.text) return;
    let cx = 0, cy = 0;
    if (s.type === 'circle') [cx, cy] = pts[0];
    else { for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= pts.length; cy /= pts.length; }
    label(ctx, s.text, cx, cy, k);
  }
  ctx.restore();
}

export async function downloadPng(opts) {
  const c = await renderCanvas(opts.size || 2048, opts);
  const a = document.createElement('a');
  a.download = `${(S.map?.title || 'drop-map').replace(/[^\w\- ]+/g, '').trim() || 'drop-map'}.png`;
  a.href = c.toDataURL('image/png');
  a.click();
}

export async function thumbnail() {
  // crop to the area containing drawings (with padding) so thumbnails show the plan
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of S.shapes.values()) for (const [x, y] of s.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  let region = [0, 0, 2048, 2048];
  if (isFinite(x0)) {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const half = Math.min(1024, Math.max(260, Math.max(x1 - x0, (y1 - y0) * 1.6) / 2 + 120));
    const hx = half, hy = half / 1.6;
    const ox = Math.min(2048 - hx * 2, Math.max(0, cx - hx)), oy = Math.min(2048 - hy * 2, Math.max(0, cy - hy));
    region = [ox, oy, ox + hx * 2, oy + hy * 2];
  } else region = [0, 384, 2048, 384 + 1280];
  const c = await renderCanvas(480, { region, uiScale: 3, pois: true });
  return c.toDataURL('image/jpeg', 0.72);
}
