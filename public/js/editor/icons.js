// SVG glyphs for world-data markers and drawing pins.
import { S } from './state.js';

const G = {
  chest: '<rect x="6" y="9" width="12" height="8" rx="1" fill="#1b1300"/><path d="M6 11.5h12" stroke="currentColor" stroke-width="1.4"/><rect x="11" y="10.5" width="2" height="3" fill="currentColor"/>',
  star: '<path d="M12 5.5l1.9 3.9 4.3.6-3.1 3 .7 4.3-3.8-2-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="#1b1300"/>',
  dot: '<circle cx="12" cy="12" r="3.2" fill="#1b1300"/>',
  ammo: '<path d="M8 17v-6l1-2 1 2v6zM11 17v-6l1-2 1 2v6zM14 17v-6l1-2 1 2v6z" fill="#1b1300"/>',
  drop: '<path d="M6 11a6 5 0 0112 0zM7 11l5 6 5-6M12 11v6" stroke="#1b1300" stroke-width="1.4" fill="none"/><path d="M6 11a6 5 0 0112 0z" fill="#1b1300"/>',
  up: '<path d="M12 6l5 6h-3v5h-4v-5H7z" fill="#1b1300"/>',
  up2: '<path d="M7 12l5-5 5 5M7 17l5-5 5 5" stroke="#1b1300" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
  ring: '<circle cx="12" cy="12" r="4.5" stroke="#1b1300" stroke-width="2.2" fill="none"/><circle cx="12" cy="12" r="1.5" fill="#1b1300"/>',
  line: '<path d="M6 8l12 6" stroke="#1b1300" stroke-width="1.6"/><path d="M11 10.5v5" stroke="#1b1300" stroke-width="1.6"/><circle cx="11" cy="16.5" r="1.4" fill="#1b1300"/>',
  car: '<path d="M6 14l1.5-4h9L18 14v3H6z" fill="#1b1300"/><circle cx="8.5" cy="17" r="1.4" fill="currentColor"/><circle cx="15.5" cy="17" r="1.4" fill="currentColor"/>',
  plus: '<path d="M10 6h4v4h4v4h-4v4h-4v-4H6v-4h4z" fill="#1b1300"/>',
  leaf: '<path d="M7 17c0-7 4-10 10-10 0 6-3 10-10 10zM7 17l6-6" stroke="#1b1300" stroke-width="1.4" fill="#1b1300"/>',
  fish: '<path d="M5 12c3-4 8-4 11 0-3 4-8 4-11 0zM16 12l3-3v6z" fill="#1b1300"/>',
  fire: '<path d="M12 18c3 0 5-2 5-5 0-3-3-5-3-8-2 1-3 3-3 5-1-1-1-2-1-3-2 2-3 4-3 6 0 3 2 5 5 5z" fill="#1b1300"/>',
  npc: '<circle cx="12" cy="9" r="2.6" fill="#1b1300"/><path d="M7 18c0-3 2.2-5 5-5s5 2 5 5z" fill="#1b1300"/>',
};

function letter(ch) {
  return `<text x="12" y="16.2" text-anchor="middle" font-size="11" font-weight="900" font-family="Arial, sans-serif" fill="#1b1300">${ch}</text>`;
}

const cache = new Map();
export function markerSvg(typeId) {
  if (cache.has(typeId)) return cache.get(typeId);
  const t = S.typeById.get(typeId) || { color: '#ccc', glyph: '?' };
  const inner = G[t.glyph] || letter(t.glyph.length <= 2 ? t.glyph : '?');
  const svg = `<svg viewBox="0 0 24 24" style="color:${t.color}"><circle cx="12" cy="12" r="10.5" fill="${t.color}" stroke="#0b0f1e" stroke-width="1.6"/>${inner}</svg>`;
  cache.set(typeId, svg);
  return svg;
}

// Pin glyphs (white strokes)
const p = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const PIN_ICONS = {
  drop: { name: 'Drop', svg: p('<path d="M4 11a8 6 0 0116 0zM5 11l7 9 7-9M12 11v9"/>') },
  target: { name: 'Target', svg: p('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>') },
  flag: { name: 'Flag', svg: p('<path d="M5 21V4M5 4h12l-3 4 3 4H5"/>') },
  star: { name: 'Star', svg: p('<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.3L12 17.5 6.5 20.4l1-6.3L3 9.7l6.2-.9z"/>') },
  skull: { name: 'Danger', svg: p('<path d="M12 3a7 7 0 00-7 7c0 2.5 1.3 4 3 5v3h8v-3c1.7-1 3-2.5 3-5a7 7 0 00-7-7z"/><circle cx="9" cy="10.5" r="1.2"/><circle cx="15" cy="10.5" r="1.2"/>') },
  house: { name: 'Build', svg: p('<path d="M3 11l9-7 9 7M6 9v11h12V9"/>') },
  sword: { name: 'Fight', svg: p('<path d="M14 4h6v6L9 21l-6-6zM6 13l5 5"/>') },
  heal: { name: 'Heal', svg: p('<path d="M12 5v14M5 12h14"/>') },
  eye: { name: 'Watch', svg: p('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') },
  chest: { name: 'Loot', svg: p('<rect x="4" y="8" width="16" height="11" rx="1"/><path d="M4 12h16M12 11v3"/>') },
  car: { name: 'Vehicle', svg: p('<path d="M4 16l2-6h12l2 6v3H4zM7 19v2M17 19v2"/>') },
  warn: { name: 'Warning', svg: p('<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>') },
};
