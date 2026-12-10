const { Server } = require('socket.io');
const A = require('./auth');
const M = require('./maps');

const chats = new Map(); // mapId -> last 100 messages

module.exports = function attachRealtime(httpServer) {
  const io = new Server(httpServer, { maxHttpBufferSize: 4e6, pingInterval: 20000 });

  io.on('connection', socket => {
    const user = A.userFromCookieHeader(socket.handshake.headers.cookie);
    socket.data.user = user;
    socket.data.ident = user
      ? { id: user.id, name: user.display_name, color: user.color, guest: false }
      : { id: 'g' + socket.id.slice(0, 6), name: 'Guest ' + socket.id.slice(0, 4), color: '#9e9e9e', guest: true };
    if (user) socket.join('user:' + user.id);

    const room = () => socket.data.mapId && 'map:' + socket.data.mapId;

    function presence(mapId) {
      const sockets = io.sockets.adapter.rooms.get('map:' + mapId) || new Set();
      const seen = new Map();
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        const key = String(s.data.ident.id);
        if (!seen.has(key)) seen.set(key, { ...s.data.ident, sid, role: s.data.role });
      }
      io.to('map:' + mapId).emit('presence', [...seen.values()]);
    }

    function currentRole() {
      const map = M.getMapRow(socket.data.mapId);
      return M.roleFor(map, socket.data.user, socket.data.shareToken);
    }

    socket.on('map:join', ({ mapId, s } = {}, ack = () => {}) => {
      const map = M.getMapRow(String(mapId || ''));
      const role = M.roleFor(map, user, s);
      if (!role) return ack({ error: 'No access.' });
      if (socket.data.mapId) { socket.leave(room()); presence(socket.data.mapId); }
      socket.data.mapId = map.id;
      socket.data.shareToken = s;
      socket.data.role = role;
      socket.join('map:' + map.id);
      const doc = M.loadDoc(map.id);
      ack({ ok: true, role, me: socket.data.ident, shapes: doc.shapes, chat: chats.get(map.id) || [] });
      presence(map.id);
    });

    socket.on('op', (msg = {}, ack = () => {}) => {
      if (!socket.data.mapId) return ack({ error: 'Not in a map.' });
      if (!user) return ack({ error: 'Sign in to edit.' });
      const role = currentRole();
      socket.data.role = role;
      if (!M.canEdit(role)) return ack({ error: 'You only have view access.' });
      const doc = M.loadDoc(socket.data.mapId);
      if (!doc) return ack({ error: 'Map was deleted.' });
      try {
        const out = M.applyOp(doc, msg.op, user.id);
        socket.to(room()).emit('op', { op: out, by: socket.data.ident });
        ack({ ok: true, op: out });
      } catch (e) {
        ack({ error: e.message });
      }
    });

    // live transient things
    socket.on('cursor', p => {
      if (!socket.data.mapId || !p) return;
      socket.volatile.to(room()).emit('cursor', { id: socket.data.ident.id, name: socket.data.ident.name, color: socket.data.ident.color, x: +p.x || 0, y: +p.y || 0, tool: M.str(p.tool, 16) });
    });
    socket.on('cursor:leave', () => {
      if (socket.data.mapId) socket.to(room()).emit('cursor:leave', { id: socket.data.ident.id });
    });
    socket.on('drafting', d => {
      // in-progress shape preview so others see strokes as they're drawn
      if (!socket.data.mapId || !user) return;
      const shape = d && d.shape ? M.sanitizeShape(d.shape, user.id) : null;
      socket.volatile.to(room()).emit('drafting', { id: socket.data.ident.id, shape });
    });
    socket.on('view', v => {
      if (!socket.data.mapId || !v) return;
      socket.volatile.to(room()).emit('view', { id: socket.data.ident.id, x: +v.x || 0, y: +v.y || 0, zoom: +v.zoom || 0 });
    });
    socket.on('ping:map', p => {
      if (!socket.data.mapId || !p) return;
      io.to(room()).emit('ping:map', { x: +p.x || 0, y: +p.y || 0, color: socket.data.ident.color, name: socket.data.ident.name, kind: M.str(p.kind, 12) });
    });
    socket.on('chat', (text, ack = () => {}) => {
      if (!socket.data.mapId) return;
      text = M.str(text, 400).trim();
      if (!text) return;
      const msg = { name: socket.data.ident.name, color: socket.data.ident.color, text, at: Date.now() };
      const list = chats.get(socket.data.mapId) || [];
      list.push(msg); if (list.length > 100) list.shift();
      chats.set(socket.data.mapId, list);
      io.to(room()).emit('chat', msg);
      ack({ ok: true });
    });

    socket.on('disconnect', () => {
      if (socket.data.mapId) {
        socket.to(room()).emit('cursor:leave', { id: socket.data.ident.id });
        presence(socket.data.mapId);
      }
    });
  });

  return io;
};
