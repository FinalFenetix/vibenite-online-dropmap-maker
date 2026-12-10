// Map documents: access control, shape validation, in-memory doc cache with debounced persistence.
const crypto = require('crypto');
const { get, all, run } = require('./db');
const { SEASON_KEY } = require('./config');

const SHAPE_TYPES = new Set(['freehand', 'line', 'arrow', 'path', 'polygon', 'rect', 'circle', 'text', 'pin', 'measure', 'bus', 'zone']);
const MAX_SHAPES = 3000;
const MAX_POINTS = 4000;

function newId(len = 10) {
  return crypto.randomBytes(16).toString('base64url').replace(/[-_]/g, '').slice(0, len);
}

const clampNum = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const color = (v, d) => (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : d);

function sanitizeShape(s, userId) {
  if (!s || typeof s !== 'object') return null;
  if (!SHAPE_TYPES.has(s.type)) return null;
  if (!Array.isArray(s.points) || !s.points.length) return null;
  const points = [];
  for (const p of s.points.slice(0, MAX_POINTS)) {
    if (!Array.isArray(p)) return null;
    points.push([clampNum(p[0], -4096, 8192, 0), clampNum(p[1], -4096, 8192, 0)].map(n => Math.round(n * 10) / 10));
  }
  const st = s.style || {};
  return {
    id: str(s.id, 40) || newId(12),
    type: s.type,
    points,
    name: str(s.name, 80),
    text: str(s.text, 600),
    group: str(s.group, 40),
    hidden: !!s.hidden,
    locked: !!s.locked,
    style: {
      color: color(st.color, '#ffeb3b'),
      fill: color(st.fill, st.color && color(st.color, null) ? st.color : '#ffeb3b'),
      fillOpacity: clampNum(st.fillOpacity, 0, 1, 0.3),
      opacity: clampNum(st.opacity, 0.05, 1, 0.9),
      weight: clampNum(st.weight, 1, 40, 4),
      dash: ['', 'dash', 'dot'].includes(st.dash) ? st.dash : '',
      fontSize: clampNum(st.fontSize, 8, 96, 18),
      icon: str(st.icon, 24),
      arrow: !!st.arrow,
    },
    createdBy: s.createdBy ?? userId ?? null,
    updatedAt: Date.now(),
  };
}

// ---- access ----
function getMapRow(id) { return get('SELECT * FROM maps WHERE id = ?', id); }

function roleFor(map, user, shareToken) {
  if (!map) return null;
  if (user && map.owner_id === user.id) return 'owner';
  let role = null;
  if (user) {
    const m = get('SELECT role FROM map_members WHERE map_id = ? AND user_id = ?', map.id, user.id);
    if (m) role = m.role;
  }
  const linkOk = map.visibility === 'public' || (map.visibility === 'link' && shareToken && shareToken === map.share_token);
  if (linkOk) {
    // anonymous link users may only view; editing needs an account
    const linkRole = user ? map.link_role : 'view';
    if (!role || (role === 'view' && linkRole === 'edit')) role = linkRole;
  }
  if (!role && user?.is_admin && map.visibility !== 'private') role = 'view';
  return role;
}
const canEdit = r => r === 'owner' || r === 'edit';

function mapSummary(row, extra = {}) {
  return {
    id: row.id, title: row.title, description: row.description, visibility: row.visibility,
    linkRole: row.link_role, season: row.season, thumbnail: row.thumbnail || null,
    createdAt: row.created_at, updatedAt: row.updated_at, ownerId: row.owner_id,
    ownerName: row.owner_name, shapeCount: row.shape_count ?? undefined, ...extra,
  };
}

// ---- documents (in-memory cache) ----
const docs = new Map(); // id -> { shapes: [], dirty, timer, version }

function loadDoc(id) {
  let d = docs.get(id);
  if (d) return d;
  const row = getMapRow(id);
  if (!row) return null;
  let parsed;
  try { parsed = JSON.parse(row.data); } catch { parsed = { shapes: [] }; }
  d = { id, shapes: Array.isArray(parsed.shapes) ? parsed.shapes : [], version: 0, dirty: false, timer: null, lastAccess: Date.now() };
  docs.set(id, d);
  return d;
}

function persist(d) {
  if (!d.dirty) return;
  d.dirty = false;
  clearTimeout(d.timer); d.timer = null;
  run('UPDATE maps SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify({ shapes: d.shapes }), Date.now(), d.id);
}
function touch(d) {
  d.dirty = true; d.version++; d.lastAccess = Date.now();
  if (!d.timer) d.timer = setTimeout(() => persist(d), 1500);
}
function flushAll() { for (const d of docs.values()) persist(d); }
function dropDoc(id) { const d = docs.get(id); if (d) { clearTimeout(d.timer); docs.delete(id); } }
function replaceDoc(id, shapes) { const d = loadDoc(id); if (!d) return null; d.shapes = shapes; touch(d); persist(d); return d; }

// evict idle docs every 10 minutes
setInterval(() => {
  const cutoff = Date.now() - 30 * 60e3;
  for (const [id, d] of docs) if (d.lastAccess < cutoff && !d.dirty) docs.delete(id);
}, 10 * 60e3).unref();

/**
 * Apply an operation to a doc. Returns the normalized op to broadcast, or throws.
 * op: {kind:'add', shapes:[..]} | {kind:'update', shapes:[..]} | {kind:'delete', ids:[..]} | {kind:'clear'} | {kind:'order', ids:[..]}
 */
function applyOp(d, op, userId) {
  switch (op?.kind) {
    case 'add':
    case 'update': {
      const list = (Array.isArray(op.shapes) ? op.shapes : []).slice(0, 500).map(s => sanitizeShape(s, userId)).filter(Boolean);
      if (!list.length) throw new Error('No valid shapes.');
      for (const s of list) {
        const i = d.shapes.findIndex(x => x.id === s.id);
        if (i >= 0) { s.createdBy = d.shapes[i].createdBy; d.shapes[i] = s; }
        else {
          if (d.shapes.length >= MAX_SHAPES) throw new Error(`Map is full (${MAX_SHAPES} shapes max).`);
          if (op.index != null && op.index >= 0 && op.index < d.shapes.length) d.shapes.splice(op.index, 0, s);
          else d.shapes.push(s);
        }
      }
      touch(d);
      return { kind: op.kind, shapes: list };
    }
    case 'delete': {
      const ids = new Set((op.ids || []).map(String));
      d.shapes = d.shapes.filter(s => !ids.has(s.id));
      touch(d);
      return { kind: 'delete', ids: [...ids] };
    }
    case 'clear':
      d.shapes = []; touch(d);
      return { kind: 'clear' };
    case 'order': {
      const ids = (op.ids || []).map(String);
      const byId = new Map(d.shapes.map(s => [s.id, s]));
      const ordered = ids.map(i => byId.get(i)).filter(Boolean);
      const rest = d.shapes.filter(s => !ids.includes(s.id));
      d.shapes = [...ordered, ...rest];
      touch(d);
      return { kind: 'order', ids: d.shapes.map(s => s.id) };
    }
    default:
      throw new Error('Unknown op.');
  }
}

function createMap(ownerId, { title, description, shapes, visibility } = {}) {
  const id = newId(10);
  const now = Date.now();
  const clean = (Array.isArray(shapes) ? shapes : []).slice(0, MAX_SHAPES).map(s => sanitizeShape(s, ownerId)).filter(Boolean);
  run(`INSERT INTO maps (id, owner_id, title, description, visibility, link_role, share_token, data, season, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'view', ?, ?, ?, ?, ?)`,
    id, ownerId, str(title, 80) || 'Untitled drop map', str(description, 500),
    ['private', 'link', 'public'].includes(visibility) ? visibility : 'private',
    newId(16), JSON.stringify({ shapes: clean }), SEASON_KEY, now, now);
  return id;
}

module.exports = {
  SHAPE_TYPES, newId, sanitizeShape, getMapRow, roleFor, canEdit, mapSummary,
  loadDoc, persist, flushAll, dropDoc, replaceDoc, applyOp, createMap, str, all, get, run,
};
