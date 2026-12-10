// Shared editor state + a tiny event bus.
export const S = {
  meta: null,          // /api/world
  catalog: null,       // /data/catalog.json
  typeById: new Map(),
  user: null,
  mapId: null,         // null in explore mode
  map: null,           // summary
  role: null,          // owner | edit | view | local
  shareToken: null,
  shapes: new Map(),   // id -> shape
  order: [],           // ids bottom -> top
  selection: new Set(),
  tool: 'select',
  style: {
    color: '#ffd23f', fillOpacity: 0.3, opacity: 0.9, weight: 4, dash: '', fontSize: 18, icon: 'drop', arrow: false,
  },
  markers: new Map(),  // world markers id -> marker
  me: null,            // presence identity
  connected: false,
  hideDrawings: false,
};

export const canEdit = () => S.role === 'owner' || S.role === 'edit' || S.role === 'local';

const handlers = new Map();
export function on(ev, fn) { (handlers.get(ev) || handlers.set(ev, []).get(ev)).push(fn); }
export function emit(ev, ...a) { for (const fn of handlers.get(ev) || []) { try { fn(...a); } catch (e) { console.error(ev, e); } } }

export function uid() {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export const SHAPE_NAMES = {
  freehand: 'Drawing', line: 'Line', arrow: 'Arrow', path: 'Loot path', polygon: 'Area', rect: 'Rectangle',
  circle: 'Circle', text: 'Text', pin: 'Pin', measure: 'Measurement', bus: 'Bus route', zone: 'Zone',
};
export const shapeLabel = s => s.name || (s.type === 'text' ? (s.text || 'Text').split('\n')[0] : s.type === 'pin' && s.text ? s.text : SHAPE_NAMES[s.type] || s.type);
