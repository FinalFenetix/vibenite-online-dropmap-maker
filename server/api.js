const express = require('express');
const path = require('path');
const { get, all, run, tx } = require('./db');
const A = require('./auth');
const M = require('./maps');
const mapdata = require('./mapdata');
const { SEASON_KEY } = require('./config');

const catalog = require(path.join(__dirname, '..', 'public', 'data', 'catalog.json'));
const MARKER_TYPES = new Set(catalog.types.map(t => t.id));

module.exports = function buildApi(getIo) {
  const r = express.Router();
  r.use(express.json({ limit: '4mb' }));
  r.use(A.attachUser);

  const wrap = fn => (req, res) => {
    try {
      const out = fn(req, res);
      if (out instanceof Promise) out.catch(e => fail(res, e));
    } catch (e) { fail(res, e); }
  };
  function fail(res, e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong.' });
  }
  const httpErr = (status, message) => Object.assign(new Error(message), { status });
  const ip = req => req.ip || req.socket.remoteAddress;

  // ---------------- auth ----------------
  const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;

  r.post('/auth/register', wrap((req, res) => {
    if (!A.rateLimit('reg:' + ip(req), 10, 60 * 60e3)) throw httpErr(429, 'Too many accounts created. Try again later.');
    const { username, password, displayName } = req.body || {};
    if (!USERNAME_RE.test(username || '')) throw httpErr(400, 'Username must be 3-20 characters: letters, numbers, _ . -');
    if (typeof password !== 'string' || password.length < 6 || password.length > 200) throw httpErr(400, 'Password must be at least 6 characters.');
    if (get('SELECT 1 FROM users WHERE username = ?', username)) throw httpErr(409, 'That username is taken.');
    const isFirst = !get('SELECT 1 FROM users LIMIT 1');
    const info = run(`INSERT INTO users (username, display_name, password_hash, color, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      username, M.str(displayName, 32).trim() || username, A.hashPassword(password), A.randomColor(), A.isAdminName(username, isFirst) ? 1 : 0, Date.now());
    A.createSession(res, Number(info.lastInsertRowid));
    res.json({ user: A.publicUser(get('SELECT * FROM users WHERE id = ?', info.lastInsertRowid)) });
  }));

  r.post('/auth/login', wrap((req, res) => {
    const { username, password } = req.body || {};
    if (!A.rateLimit('login:' + ip(req), 20, 15 * 60e3)) throw httpErr(429, 'Too many attempts. Wait a few minutes.');
    const u = get('SELECT * FROM users WHERE username = ?', String(username || ''));
    if (!u || !A.verifyPassword(String(password || ''), u.password_hash)) throw httpErr(401, 'Wrong username or password.');
    A.createSession(res, u.id);
    res.json({ user: A.publicUser(u) });
  }));

  r.post('/auth/logout', wrap((req, res) => { A.destroySession(req, res); res.json({ ok: true }); }));

  r.get('/auth/me', (req, res) => res.json({ user: A.publicUser(req.user) }));

  r.patch('/auth/me', A.requireUser, wrap((req, res) => {
    const { displayName, color } = req.body || {};
    const dn = displayName != null ? M.str(displayName, 32).trim() : req.user.display_name;
    const c = typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : req.user.color;
    run('UPDATE users SET display_name = ?, color = ? WHERE id = ?', dn || req.user.username, c, req.user.id);
    res.json({ user: A.publicUser(get('SELECT * FROM users WHERE id = ?', req.user.id)) });
  }));

  r.post('/auth/password', A.requireUser, wrap((req, res) => {
    const { current, next } = req.body || {};
    if (!A.verifyPassword(String(current || ''), req.user.password_hash)) throw httpErr(401, 'Current password is wrong.');
    if (typeof next !== 'string' || next.length < 6) throw httpErr(400, 'New password must be at least 6 characters.');
    run('UPDATE users SET password_hash = ? WHERE id = ?', A.hashPassword(next), req.user.id);
    // sign out other sessions
    const token = A.parseCookies(req.headers.cookie)[A.COOKIE];
    run('DELETE FROM sessions WHERE user_id = ? AND token != ?', req.user.id, token);
    res.json({ ok: true });
  }));

  r.delete('/auth/me', A.requireUser, wrap((req, res) => {
    if (!A.verifyPassword(String(req.body?.password || ''), req.user.password_hash)) throw httpErr(401, 'Password is wrong.');
    for (const m of all('SELECT id FROM maps WHERE owner_id = ?', req.user.id)) M.dropDoc(m.id);
    run('DELETE FROM users WHERE id = ?', req.user.id);
    A.destroySession(req, res);
    res.json({ ok: true });
  }));

  r.get('/users/search', A.requireUser, wrap((req, res) => {
    const q = M.str(req.query.q, 20).replace(/[%_]/g, '');
    if (q.length < 2) return res.json({ users: [] });
    const users = all(`SELECT id, username, display_name, color FROM users WHERE username LIKE ? OR display_name LIKE ? LIMIT 8`, q + '%', q + '%');
    res.json({ users: users.map(u => ({ id: u.id, username: u.username, displayName: u.display_name, color: u.color })) });
  }));

  // ---------------- world / map meta ----------------
  r.get('/world', (req, res) => res.json(mapdata.getMeta()));
  r.post('/world/refresh', A.requireUser, wrap(async (req, res) => {
    if (!req.user.is_admin) throw httpErr(403, 'Admins only.');
    await mapdata.refresh();
    res.json(mapdata.getMeta());
  }));

  // ---------------- maps ----------------
  const LIST_SQL = `SELECT m.id, m.owner_id, m.title, m.description, m.visibility, m.link_role, m.season, m.thumbnail,
      m.created_at, m.updated_at, u.display_name AS owner_name, json_array_length(m.data, '$.shapes') AS shape_count
    FROM maps m JOIN users u ON u.id = m.owner_id`;

  r.get('/maps', wrap((req, res) => {
    const scope = req.query.scope || 'mine';
    let rows;
    if (scope === 'public') {
      rows = all(`${LIST_SQL} WHERE m.visibility = 'public' ORDER BY m.updated_at DESC LIMIT 100`);
    } else {
      if (!req.user) throw httpErr(401, 'Please sign in first.');
      if (scope === 'shared') rows = all(`${LIST_SQL} JOIN map_members mm ON mm.map_id = m.id WHERE mm.user_id = ? ORDER BY m.updated_at DESC`, req.user.id);
      else if (scope === 'favorites') rows = all(`${LIST_SQL} JOIN favorites f ON f.map_id = m.id WHERE f.user_id = ? ORDER BY m.updated_at DESC`, req.user.id);
      else rows = all(`${LIST_SQL} WHERE m.owner_id = ? ORDER BY m.updated_at DESC`, req.user.id);
    }
    const favs = req.user ? new Set(all('SELECT map_id FROM favorites WHERE user_id = ?', req.user.id).map(f => f.map_id)) : new Set();
    const roles = req.user ? new Map(all('SELECT map_id, role FROM map_members WHERE user_id = ?', req.user.id).map(x => [x.map_id, x.role])) : new Map();
    res.json({
      maps: rows.map(row => M.mapSummary(row, {
        favorite: favs.has(row.id),
        role: req.user && row.owner_id === req.user.id ? 'owner' : roles.get(row.id) || 'view',
      })),
    });
  }));

  r.post('/maps', A.requireUser, wrap((req, res) => {
    const count = get('SELECT COUNT(*) AS n FROM maps WHERE owner_id = ?', req.user.id).n;
    if (count >= 300) throw httpErr(400, 'You have reached the limit of 300 maps.');
    const id = M.createMap(req.user.id, req.body || {});
    res.json({ id });
  }));

  function loadAccess(req, needEdit) {
    const map = M.getMapRow(req.params.id);
    if (!map) throw httpErr(404, 'Map not found.');
    const role = M.roleFor(map, req.user, req.query.s || req.body?.s);
    if (!role) throw httpErr(req.user ? 403 : 401, req.user ? 'You do not have access to this map.' : 'Sign in to open this map.');
    if (needEdit === 'owner' && role !== 'owner') throw httpErr(403, 'Only the owner can do that.');
    if (needEdit === true && !M.canEdit(role)) throw httpErr(403, 'You only have view access.');
    return { map, role };
  }

  function members(mapId) {
    return all(`SELECT u.id, u.username, u.display_name, u.color, mm.role FROM map_members mm JOIN users u ON u.id = mm.user_id WHERE mm.map_id = ? ORDER BY mm.added_at`, mapId)
      .map(u => ({ id: u.id, username: u.username, displayName: u.display_name, color: u.color, role: u.role }));
  }

  r.get('/maps/:id', wrap((req, res) => {
    const { map, role } = loadAccess(req);
    const doc = M.loadDoc(map.id);
    const owner = get('SELECT id, username, display_name, color FROM users WHERE id = ?', map.owner_id);
    const fav = req.user ? !!get('SELECT 1 FROM favorites WHERE map_id = ? AND user_id = ?', map.id, req.user.id) : false;
    res.json({
      map: {
        ...M.mapSummary(map), favorite: fav,
        shareToken: role === 'owner' ? map.share_token : (req.query.s === map.share_token ? map.share_token : undefined),
        owner: { id: owner.id, username: owner.username, displayName: owner.display_name, color: owner.color },
      },
      role,
      shapes: doc.shapes,
      members: role === 'owner' || M.canEdit(role) ? members(map.id) : [],
    });
  }));

  r.patch('/maps/:id', A.requireUser, wrap((req, res) => {
    const b = req.body || {};
    const ownerOnly = b.visibility != null || b.linkRole != null;
    const { map } = loadAccess(req, ownerOnly ? 'owner' : true);
    const title = b.title != null ? M.str(b.title, 80).trim() || 'Untitled drop map' : map.title;
    const description = b.description != null ? M.str(b.description, 500) : map.description;
    const visibility = ['private', 'link', 'public'].includes(b.visibility) ? b.visibility : map.visibility;
    const linkRole = ['view', 'edit'].includes(b.linkRole) ? b.linkRole : map.link_role;
    run('UPDATE maps SET title = ?, description = ?, visibility = ?, link_role = ?, updated_at = ? WHERE id = ?',
      title, description, visibility, linkRole, Date.now(), map.id);
    const updated = M.mapSummary(M.getMapRow(map.id));
    getIo()?.to('map:' + map.id).emit('map:meta', updated);
    res.json({ map: updated });
  }));

  r.delete('/maps/:id', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, 'owner');
    M.dropDoc(map.id);
    run('DELETE FROM maps WHERE id = ?', map.id);
    getIo()?.to('map:' + map.id).emit('map:deleted');
    res.json({ ok: true });
  }));

  r.post('/maps/:id/duplicate', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req);
    const doc = M.loadDoc(map.id);
    M.persist(doc);
    const id = M.createMap(req.user.id, { title: M.str(req.body?.title, 80) || `${map.title} (copy)`, description: map.description, shapes: doc.shapes });
    if (map.thumbnail) run('UPDATE maps SET thumbnail = ? WHERE id = ?', map.thumbnail, id);
    res.json({ id });
  }));

  r.post('/maps/:id/thumbnail', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, true);
    const url = String(req.body?.dataUrl || '');
    if (!/^data:image\/(jpeg|webp|png);base64,/.test(url) || url.length > 300_000) throw httpErr(400, 'Bad thumbnail.');
    run('UPDATE maps SET thumbnail = ? WHERE id = ?', url, map.id);
    res.json({ ok: true });
  }));

  r.put('/maps/:id/shapes', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, true);
    const shapes = (Array.isArray(req.body?.shapes) ? req.body.shapes : []).slice(0, 3000).map(s => M.sanitizeShape(s, req.user.id)).filter(Boolean);
    const mode = req.body?.mode === 'append' ? 'append' : 'replace';
    const doc = M.loadDoc(map.id);
    const ids = new Set(doc.shapes.map(s => s.id));
    if (mode === 'append') for (const s of shapes) if (ids.has(s.id)) s.id = M.newId(12);
    M.replaceDoc(map.id, mode === 'append' ? [...doc.shapes, ...shapes] : shapes);
    getIo()?.to('map:' + map.id).emit('doc:reset', { shapes: M.loadDoc(map.id).shapes, by: req.user.display_name });
    res.json({ ok: true, count: shapes.length });
  }));

  r.post('/maps/:id/share/reset', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, 'owner');
    const token = M.newId(16);
    run('UPDATE maps SET share_token = ? WHERE id = ?', token, map.id);
    res.json({ shareToken: token });
  }));

  r.get('/maps/:id/members', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req);
    res.json({ members: members(map.id) });
  }));

  r.post('/maps/:id/members', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, 'owner');
    const u = get('SELECT * FROM users WHERE username = ?', String(req.body?.username || ''));
    if (!u) throw httpErr(404, 'No user with that username.');
    if (u.id === map.owner_id) throw httpErr(400, 'That is the owner.');
    const role = req.body?.role === 'edit' ? 'edit' : 'view';
    run(`INSERT INTO map_members (map_id, user_id, role, added_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(map_id, user_id) DO UPDATE SET role = excluded.role`, map.id, u.id, role, Date.now());
    getIo()?.to('map:' + map.id).emit('map:members', members(map.id));
    getIo()?.to('user:' + u.id).emit('notify', { text: `${req.user.display_name} shared "${map.title}" with you`, mapId: map.id });
    res.json({ members: members(map.id) });
  }));

  r.delete('/maps/:id/members/:uid', A.requireUser, wrap((req, res) => {
    const map = M.getMapRow(req.params.id);
    if (!map) throw httpErr(404, 'Map not found.');
    const uid = Number(req.params.uid);
    if (map.owner_id !== req.user.id && uid !== req.user.id) throw httpErr(403, 'Only the owner can remove people.');
    run('DELETE FROM map_members WHERE map_id = ? AND user_id = ?', map.id, uid);
    getIo()?.to('map:' + map.id).emit('map:members', members(map.id));
    getIo()?.to('user:' + uid).emit('access:changed', { mapId: map.id });
    res.json({ members: members(map.id) });
  }));

  r.post('/maps/:id/favorite', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req);
    if (req.body?.on === false) run('DELETE FROM favorites WHERE map_id = ? AND user_id = ?', map.id, req.user.id);
    else run('INSERT OR IGNORE INTO favorites (map_id, user_id) VALUES (?, ?)', map.id, req.user.id);
    res.json({ favorite: req.body?.on !== false });
  }));

  // snapshots / version history
  r.get('/maps/:id/snapshots', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req);
    const rows = all(`SELECT s.id, s.name, s.created_at, json_array_length(s.data, '$.shapes') AS n, u.display_name AS by_name
      FROM snapshots s LEFT JOIN users u ON u.id = s.created_by WHERE s.map_id = ? ORDER BY s.created_at DESC LIMIT 100`, map.id);
    res.json({ snapshots: rows.map(s => ({ id: s.id, name: s.name, createdAt: s.created_at, shapeCount: s.n, by: s.by_name })) });
  }));
  r.post('/maps/:id/snapshots', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, true);
    const doc = M.loadDoc(map.id);
    const name = M.str(req.body?.name, 60).trim() || new Date().toLocaleString('en-GB');
    run('INSERT INTO snapshots (map_id, name, data, created_by, created_at) VALUES (?, ?, ?, ?, ?)', map.id, name, JSON.stringify({ shapes: doc.shapes }), req.user.id, Date.now());
    run(`DELETE FROM snapshots WHERE map_id = ? AND id NOT IN (SELECT id FROM snapshots WHERE map_id = ? ORDER BY created_at DESC LIMIT 100)`, map.id, map.id);
    res.json({ ok: true });
  }));
  r.post('/maps/:id/snapshots/:sid/restore', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, true);
    const snap = get('SELECT * FROM snapshots WHERE id = ? AND map_id = ?', Number(req.params.sid), map.id);
    if (!snap) throw httpErr(404, 'Snapshot not found.');
    const doc = M.loadDoc(map.id);
    // keep a backup of the current state first
    run('INSERT INTO snapshots (map_id, name, data, created_by, created_at) VALUES (?, ?, ?, ?, ?)', map.id, `Before restoring "${snap.name}"`, JSON.stringify({ shapes: doc.shapes }), req.user.id, Date.now());
    const shapes = JSON.parse(snap.data).shapes || [];
    M.replaceDoc(map.id, shapes);
    getIo()?.to('map:' + map.id).emit('doc:reset', { shapes, by: req.user.display_name });
    res.json({ ok: true });
  }));
  r.delete('/maps/:id/snapshots/:sid', A.requireUser, wrap((req, res) => {
    const { map } = loadAccess(req, true);
    run('DELETE FROM snapshots WHERE id = ? AND map_id = ?', Number(req.params.sid), map.id);
    res.json({ ok: true });
  }));

  // ---------------- world markers (chests, loot, launch pads, ...) ----------------
  const markerOut = m => ({ id: m.id, type: m.type, x: m.x, y: m.y, label: m.label, notes: m.notes, by: m.created_by, byName: m.by_name, updatedAt: m.updated_at });
  const MARKER_SQL = `SELECT k.*, u.display_name AS by_name FROM markers k LEFT JOIN users u ON u.id = k.created_by`;

  r.get('/markers', (req, res) => {
    const season = M.str(req.query.season, 40) || SEASON_KEY;
    res.json({ season, markers: all(`${MARKER_SQL} WHERE k.season = ?`, season).map(markerOut) });
  });

  function cleanMarker(m) {
    if (!m || !MARKER_TYPES.has(m.type)) return null;
    // accept in-game world coordinates (cm, as shown by datamining tools) via wx/wy
    if (m.wx != null && m.wy != null && Number.isFinite(+m.wx) && Number.isFinite(+m.wy)) [m.x, m.y] = mapdata.worldToPx(+m.wx, +m.wy);
    const x = Number(m.x), y = Number(m.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 2048 || y > 2048) return null;
    return { type: m.type, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, label: M.str(m.label, 60), notes: M.str(m.notes, 300) };
  }

  r.post('/markers', A.requireUser, wrap((req, res) => {
    const list = Array.isArray(req.body?.markers) ? req.body.markers : [req.body];
    if (list.length > 50 && !req.user.is_admin) throw httpErr(403, 'Only admins can import more than 50 markers at once.');
    if (!A.rateLimit('mk:' + req.user.id, 2000, 60 * 60e3)) throw httpErr(429, 'Slow down a little.');
    const clean = list.slice(0, 20000).map(cleanMarker).filter(Boolean);
    if (!clean.length) throw httpErr(400, 'No valid markers.');
    const now = Date.now();
    const ids = tx(() => clean.map(m => Number(run(`INSERT INTO markers (season, type, x, y, label, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      SEASON_KEY, m.type, m.x, m.y, m.label, m.notes, req.user.id, now, now).lastInsertRowid)));
    const rows = ids.length > 500 ? null : ids.map(id => markerOut(get(`${MARKER_SQL} WHERE k.id = ?`, id)));
    if (rows) getIo()?.emit('markers:add', rows); else getIo()?.emit('markers:reload');
    res.json({ markers: rows || [], count: ids.length });
  }));

  function ownMarker(req) {
    const m = get('SELECT * FROM markers WHERE id = ?', Number(req.params.mid));
    if (!m) throw httpErr(404, 'Marker not found.');
    if (m.created_by !== req.user.id && !req.user.is_admin) throw httpErr(403, 'You can only change markers you placed (admins can change any).');
    return m;
  }

  r.patch('/markers/:mid', A.requireUser, wrap((req, res) => {
    const m = ownMarker(req);
    const c = cleanMarker({ ...m, ...req.body, type: req.body?.type || m.type });
    if (!c) throw httpErr(400, 'Invalid marker.');
    run('UPDATE markers SET type = ?, x = ?, y = ?, label = ?, notes = ?, updated_at = ? WHERE id = ?', c.type, c.x, c.y, c.label, c.notes, Date.now(), m.id);
    const out = markerOut(get(`${MARKER_SQL} WHERE k.id = ?`, m.id));
    getIo()?.emit('markers:update', [out]);
    res.json({ marker: out });
  }));

  r.delete('/markers/:mid', A.requireUser, wrap((req, res) => {
    const m = ownMarker(req);
    run('DELETE FROM markers WHERE id = ?', m.id);
    getIo()?.emit('markers:delete', [m.id]);
    res.json({ ok: true });
  }));

  r.post('/markers/bulk-delete', A.requireUser, wrap((req, res) => {
    const ids = (req.body?.ids || []).map(Number).filter(Number.isFinite).slice(0, 20000);
    const deleted = tx(() => ids.filter(id => {
      const m = get('SELECT created_by FROM markers WHERE id = ?', id);
      if (!m || (m.created_by !== req.user.id && !req.user.is_admin)) return false;
      run('DELETE FROM markers WHERE id = ?', id);
      return true;
    }));
    getIo()?.emit('markers:delete', deleted);
    res.json({ deleted: deleted.length });
  }));

  r.get('/stats', (req, res) => {
    res.json({
      users: get('SELECT COUNT(*) n FROM users').n,
      maps: get('SELECT COUNT(*) n FROM maps').n,
      markers: get('SELECT COUNT(*) n FROM markers WHERE season = ?', SEASON_KEY).n,
    });
  });

  r.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  return r;
};
