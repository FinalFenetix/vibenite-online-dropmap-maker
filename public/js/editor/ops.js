// Applies operations locally, sends them to the server and keeps undo/redo history.
import { S, emit } from './state.js';
import { toast } from '../common.js';

let sendFn = null;          // set by collab (socket) or local mode
export function setSender(fn) { sendFn = fn; }

const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 200;
let pending = 0;

const clone = o => JSON.parse(JSON.stringify(o));

// ---- local application ----
export function applyLocal(op, { silent } = {}) {
  switch (op.kind) {
    case 'add':
    case 'update':
      for (const s of op.shapes) {
        const exists = S.shapes.has(s.id);
        S.shapes.set(s.id, s);
        if (!exists) {
          if (op.index != null && op.index >= 0 && op.index < S.order.length) S.order.splice(op.index, 0, s.id);
          else S.order.push(s.id);
        }
      }
      break;
    case 'delete':
      for (const id of op.ids) { S.shapes.delete(id); S.selection.delete(id); }
      S.order = S.order.filter(id => S.shapes.has(id));
      break;
    case 'clear':
      S.shapes.clear(); S.order = []; S.selection.clear();
      break;
    case 'order':
      S.order = [...op.ids.filter(id => S.shapes.has(id)), ...S.order.filter(id => !op.ids.includes(id))];
      break;
    case 'reset':
      S.shapes = new Map(op.shapes.map(s => [s.id, s]));
      S.order = op.shapes.map(s => s.id);
      for (const id of [...S.selection]) if (!S.shapes.has(id)) S.selection.delete(id);
      break;
  }
  if (!silent) emit('shapes:changed', op);
}

function inverseOf(op) {
  switch (op.kind) {
    case 'add':
      return { kind: 'delete', ids: op.shapes.map(s => s.id) };
    case 'update':
      return { kind: 'update', shapes: op.shapes.map(s => clone(S.shapes.get(s.id))).filter(Boolean) };
    case 'delete':
      return {
        kind: 'restore',
        items: op.ids.map(id => ({ shape: clone(S.shapes.get(id)), index: S.order.indexOf(id) })).filter(x => x.shape).sort((a, b) => a.index - b.index),
      };
    case 'clear':
      return { kind: 'restore', items: S.order.map((id, index) => ({ shape: clone(S.shapes.get(id)), index })) };
    case 'order':
      return { kind: 'order', ids: [...S.order] };
  }
}

// "restore" is a client-side composite: re-add shapes at their old indices
function expand(op) {
  if (op.kind !== 'restore') return [op];
  return op.items.map(it => ({ kind: 'add', shapes: [it.shape], index: it.index }));
}

function send(op) {
  if (!sendFn) return;
  pending++;
  emit('save:state', 'saving');
  sendFn(op).then(() => {
    pending--;
    if (!pending) emit('save:state', 'saved');
  }).catch(err => {
    pending--;
    toast(err.message || 'Could not save change', 'error');
    emit('save:state', 'error');
    emit('resync');
  });
}

/** Run one or more ops as a single undoable step. */
export function commit(ops, { label } = {}) {
  ops = (Array.isArray(ops) ? ops : [ops]).filter(Boolean);
  if (!ops.length) return;
  const inverses = [];
  for (const op of ops) {
    inverses.unshift(inverseOf(op));
    applyLocal(op);
    send(op);
  }
  undoStack.push({ forward: ops, backward: inverses, label });
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
  emit('history:changed');
}

function replay(list) {
  const inverses = [];
  for (const op of list) {
    for (const o of expand(op)) {
      // skip updates to shapes deleted remotely meanwhile
      if (o.kind === 'update') o.shapes = o.shapes.filter(s => S.shapes.has(s.id));
      if (o.kind === 'update' && !o.shapes.length) continue;
      if (o.kind === 'delete') o.ids = o.ids.filter(id => S.shapes.has(id));
      if (o.kind === 'delete' && !o.ids.length) continue;
      inverses.unshift(inverseOf(o));
      applyLocal(o);
      send(o);
    }
  }
  return inverses;
}

export function undo() {
  const e = undoStack.pop();
  if (!e) return toast('Nothing to undo');
  const inv = replay(e.backward);
  redoStack.push({ forward: e.forward, backward: e.backward, inv });
  emit('history:changed');
}
export function redo() {
  const e = redoStack.pop();
  if (!e) return toast('Nothing to redo');
  replay(e.forward);
  undoStack.push(e);
  emit('history:changed');
}
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export function clearHistory() { undoStack.length = 0; redoStack.length = 0; emit('history:changed'); }

// ---- convenience ----
export const addShapes = shapes => commit({ kind: 'add', shapes });
export const updateShapes = shapes => commit({ kind: 'update', shapes });
export const deleteShapes = ids => ids.length && commit({ kind: 'delete', ids: [...ids] });
export function patchShapes(ids, fn) {
  const shapes = [...ids].map(id => S.shapes.get(id)).filter(Boolean).map(s => { const c = clone(s); fn(c); return c; });
  if (shapes.length) updateShapes(shapes);
}

/** For live dragging: change locally without history; call commitFrom(before) at the end. */
export function previewUpdate(shapes, { live } = {}) {
  applyLocal({ kind: 'update', shapes });
  if (live && sendFn) sendFn({ kind: 'update', shapes }).catch(() => {});
}
export function commitFrom(beforeShapes) {
  const after = beforeShapes.map(b => clone(S.shapes.get(b.id))).filter(Boolean);
  // restore "before" silently so inverse is computed correctly, then commit "after"
  applyLocal({ kind: 'update', shapes: beforeShapes }, { silent: true });
  commit({ kind: 'update', shapes: after });
}
