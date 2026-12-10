// Real-time collaboration via socket.io: ops, presence, cursors, pings, chat, follow mode.
import { S, emit, on } from './state.js';
import { map, ll, px } from './mapview.js';
import { applyLocal, setSender } from './ops.js';
import { setRemoteDraft } from './shapes.js';
import { onRemoteMarkers } from './world.js';
import { toast, throttle, esc } from '../common.js';

export let socket = null;
const cursors = new Map();   // user id -> L.marker
let followId = null;
let joinedOnce = false;

export function connect() {
  socket = io({ transports: ['websocket', 'polling'] });

  // world markers are global
  socket.on('markers:add', m => onRemoteMarkers('add', m));
  socket.on('markers:update', m => onRemoteMarkers('update', m));
  socket.on('markers:delete', ids => onRemoteMarkers('delete', ids));
  socket.on('markers:reload', () => onRemoteMarkers('reload'));
  socket.on('notify', n => toast(n.text, '', n.mapId ? { action: { label: 'Open', run: () => location.href = '/m/' + n.mapId }, ms: 8000 } : {}));

  if (!S.mapId) return;

  socket.on('connect', join);
  socket.on('disconnect', () => { S.connected = false; emit('conn', false); });

  socket.on('op', ({ op, by }) => {
    applyLocal(op);
    setRemoteDraft(by.id, null);
  });
  socket.on('doc:reset', ({ shapes, by }) => {
    applyLocal({ kind: 'reset', shapes });
    toast(`${by} replaced the map contents`);
  });
  socket.on('presence', list => { S.presence = list; emit('presence', list); });
  socket.on('cursor', c => showCursor(c));
  socket.on('cursor:leave', ({ id }) => removeCursor(id));
  socket.on('drafting', ({ id, shape }) => setRemoteDraft(id, shape));
  socket.on('ping:map', p => showPing(p));
  socket.on('chat', m => emit('chat', m));
  socket.on('view', v => { if (followId != null && String(v.id) === String(followId)) map.setView(ll(v.x, v.y), v.zoom, { animate: true, duration: 0.3 }); });
  socket.on('map:meta', m => { S.map = { ...S.map, ...m }; emit('map:meta'); });
  socket.on('map:members', list => { S.members = list; emit('members'); });
  socket.on('map:deleted', () => { toast('This map was deleted by its owner.', 'error'); setTimeout(() => location.href = '/', 2500); });
  socket.on('access:changed', () => join());

  setSender(op => new Promise((resolve, reject) => {
    if (!socket.connected) return reject(new Error('Offline: reconnecting…'));
    socket.timeout(10000).emit('op', { op }, (err, res) => {
      if (err) return reject(new Error('Server did not respond'));
      if (res?.error) return reject(new Error(res.error));
      resolve(res);
    });
  }));
}

function join() {
  socket.emit('map:join', { mapId: S.mapId, s: S.shareToken }, res => {
    if (res?.error) { toast(res.error, 'error'); emit('access:lost'); return; }
    S.connected = true;
    S.me = res.me;
    if (res.role !== S.role) { S.role = res.role; emit('role:changed'); }
    applyLocal({ kind: 'reset', shapes: res.shapes });
    if (!joinedOnce) emit('chat:history', res.chat);
    joinedOnce = true;
    emit('conn', true);
  });
}
export function resync() { if (socket?.connected && S.mapId) join(); }

// ---------- outgoing transient events ----------
export const sendCursor = throttle(p => socket?.connected && S.mapId && socket.emit('cursor', { x: p[0], y: p[1], tool: S.tool }), 50);
export const sendDraft = throttle(shape => socket?.connected && S.mapId && socket.emit('drafting', { shape }), 80);
export const sendView = throttle(() => {
  if (!socket?.connected || !S.mapId) return;
  const c = px(map.getCenter());
  socket.emit('view', { x: c[0], y: c[1], zoom: map.getZoom() });
}, 150);
export function sendPing(p) {
  if (socket?.connected && S.mapId) socket.emit('ping:map', { x: p[0], y: p[1] });
  else showPing({ x: p[0], y: p[1], color: S.user?.color || '#ffd23f', name: S.user?.displayName || 'You' });
}
export function sendChat(text) { socket?.emit('chat', text); }
export function leaveCursor() { socket?.connected && S.mapId && socket.emit('cursor:leave'); }

// ---------- cursors / pings ----------
const CURSOR_SVG = c => `<svg viewBox="0 0 24 24"><path d="M4 2l16 10-7 1.5L9.5 21z" fill="${esc(c)}" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
function showCursor(c) {
  if (S.me && String(c.id) === String(S.me.id)) return;
  let m = cursors.get(c.id);
  if (!m) {
    m = L.marker(ll(c.x, c.y), {
      pane: 'cursors', interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'cursor-icon', iconSize: [0, 0], html: `<div class="cursor" style="left:-3px;top:-2px">${CURSOR_SVG(c.color)}<span class="name" style="background:${esc(c.color)}">${esc(c.name)}</span></div>` }),
    }).addTo(map);
    cursors.set(c.id, m);
  } else m.setLatLng(ll(c.x, c.y));
  clearTimeout(m._idle);
  m._idle = setTimeout(() => removeCursor(c.id), 30000);
}
function removeCursor(id) {
  const m = cursors.get(id);
  if (m) { map.removeLayer(m); cursors.delete(id); }
  setRemoteDraft(id, null);
}

export function showPing(p) {
  const m = L.marker(ll(p.x, p.y), {
    pane: 'cursors', interactive: false, keyboard: false,
    icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="ping" style="--c:${esc(p.color)}"><span class="dot"></span><span class="pn">${esc(p.name)}</span></div>` }),
  }).addTo(map);
  setTimeout(() => map.removeLayer(m), 4300);
  emit('pinged', p);
}

// ---------- follow ----------
export function setFollow(id) {
  followId = followId === id ? null : id;
  emit('follow', followId);
  if (followId != null) toast('Following. Drag the map to stop.');
}
export const getFollow = () => followId;
on('user:panned', () => { if (followId != null) { followId = null; emit('follow', null); } });
