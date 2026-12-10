// Editor bootstrap: loads data, wires modules, keyboard shortcuts, top bar.
import { S, emit, on, canEdit } from './state.js';
import { initMap, initViewToggles, map, ll, px, fitMap, toggleView } from './mapview.js';
import { renderShape, renderAll, renderHandles, onZoom, setLocalDraft } from './shapes.js';
import { initTools, setTool, onKeyDown, onKeyUp, selectIds, cancelDraft, TOOLS, newShape, pointer } from './tools.js';
import { applyLocal, setSender, commit, undo, redo, deleteShapes, addShapes, clearHistory } from './ops.js';
import { loadMarkers, initWorldEvents, worldView, placeMarker, undoLastMarker, setEditMode } from './world.js';
import { connect, sendCursor, sendDraft, sendView, sendPing, resync, leaveCursor } from './collab.js';
import { initSidebar, toggleSidebar } from './sidebar.js';
import { renderToolrail, renderStylebar, renderSelinfo, renderPresence, initChat, focusChat, duplicate, copySelection, paste, nudge, pickColor, bumpWeight } from './ui.js';
import { shareDialog, historyDialog, exportDialog, exportJson, importJson, helpDialog } from './dialogs.js';
import { thumbnail } from './export.js';
import { $, $$, h, esc, api, toast, toastError, menu, modal, prompt, confirmBox, auth, loadMe, authDialog, accountDialog, logout, avatarHtml, ICON, installTooltips, debounce } from '../common.js';

const SCRATCH_KEY = 'vn.scratch';

boot().catch(e => { console.error(e); toastError(e); });

async function boot() {
  installTooltips();
  const m = location.pathname.match(/^\/m\/([\w-]+)/);
  S.mapId = m ? m[1] : null;
  S.shareToken = new URLSearchParams(location.search).get('s');
  try { Object.assign(S.style, JSON.parse(localStorage.getItem('vn.style') || '{}')); } catch { /* ignore */ }

  const [catalog, meta, user] = await Promise.all([fetch('/data/catalog.json').then(r => r.json()), api('/world'), loadMe()]);
  S.catalog = catalog; S.meta = meta; S.user = user;
  S.typeById = new Map(catalog.types.map(t => [t.id, t]));
  if (!meta.available) toast('The map image is still downloading from fortnite-api.com. Refresh in a moment.', 'error', { ms: 10000 });

  let initialShapes = [];
  if (S.mapId) {
    try {
      const r = await api(`/maps/${S.mapId}`, { query: { s: S.shareToken } });
      S.map = r.map; S.role = r.role; S.members = r.members; initialShapes = r.shapes;
      if (r.map.shareToken) S.shareToken = r.map.shareToken;
    } catch (e) {
      return noAccess(e);
    }
  } else {
    S.role = 'local';
    S.map = { title: 'Scratch pad', visibility: 'private' };
    try { initialShapes = JSON.parse(localStorage.getItem(SCRATCH_KEY) || '[]'); } catch { initialShapes = []; }
    setSender(async () => { localStorage.setItem(SCRATCH_KEY, JSON.stringify(S.order.map(id => S.shapes.get(id)))); });
  }
  document.title = `${S.map.title} · Vibenite`;

  initMap();
  $('#zoomFit').innerHTML = ICON.fit;
  initViewToggles();
  initWorldEvents();
  applyLocal({ kind: 'reset', shapes: initialShapes }, { silent: true });
  renderAll();
  initTools();
  initSidebar();
  renderToolrail();
  renderStylebar();
  initChat();
  renderTopbar();
  wire();
  connect();
  loadMarkers();
  if (!localStorage.getItem('vn.seenHelp') && matchMedia('(pointer: fine)').matches) {
    localStorage.setItem('vn.seenHelp', '1');
    toast('Tip: press ? for keyboard shortcuts', '', { ms: 6000 });
  }
}

function noAccess(e) {
  document.querySelector('.workspace').innerHTML = `<div class="page" style="max-width:520px;margin-top:60px"><div class="empty">
    <h3>${e.status === 404 ? 'Map not found' : e.status === 401 ? 'Sign in to open this map' : 'No access'}</h3><p>${esc(e.message)}</p>
    <div class="row" style="justify-content:center">${e.status === 401 ? '<button class="btn primary" data-in>Sign in</button>' : ''}<a class="btn" href="/">Back to maps</a></div></div></div>`;
  $('[data-in]')?.addEventListener('click', async () => { if (await authDialog()) location.reload(); });
}

// ---------------- wiring ----------------
function wire() {
  on('shapes:changed', op => {
    if (op.kind === 'add' || op.kind === 'update') op.shapes.forEach(s => renderShape(s.id));
    else if (op.kind === 'delete') op.ids.forEach(id => renderShape(id));
    else renderAll();
    if (op.kind === 'order') renderAll();
    renderHandles();
    renderSelinfo();
    if (op.kind !== 'update' || op.shapes.some(s => S.selection.has(s.id))) renderStylebar();
    if (canEdit() && S.mapId) scheduleThumb();
  });
  let prevSel = new Set();
  on('selection:changed', () => {
    for (const id of new Set([...prevSel, ...S.selection])) renderShape(id);
    prevSel = new Set(S.selection);
    renderHandles();
  });
  on('drawings:toggle', hide => { S.hideDrawings = hide; renderAll(); emit('view:toggled'); });
  on('clear:request', async () => {
    if (!S.order.length) return;
    if (await confirmBox('Clear all drawings?', `Removes all ${S.order.length} shapes for everyone. You can undo with Ctrl+Z${S.mapId ? ', and a snapshot is saved first' : ''}.`, { danger: true, okLabel: 'Clear' })) {
      if (S.mapId) await api(`/maps/${S.mapId}/snapshots`, { method: 'POST', body: { name: 'Before clearing' } }).catch(() => {});
      commit({ kind: 'clear' });
    }
  });
  on('tool:request', t => setTool(t));
  on('help', helpDialog);
  on('draft', d => sendDraft(d));
  on('pointer:move', p => sendCursor(p));
  on('pointer:leave', leaveCursor);
  on('view:moved', sendView);
  on('ping', p => sendPing(p));
  on('resync', resync);
  on('presence', renderPresence);
  on('conn', ok => setSaveState(ok ? 'saved' : 'offline'));
  on('save:state', setSaveState);
  on('map:meta', renderTopbar);
  on('role:changed', () => { renderTopbar(); renderAll(); if (!canEdit()) setTool('select'); });
  on('access:lost', () => { S.role = 'view'; emit('role:changed'); });
  on('marker:pin', m => {
    const t = S.typeById.get(m.type);
    const s = newShape('pin', [[m.x, m.y]], { text: m.label || t?.name || '' });
    s.style.icon = m.type.includes('chest') ? 'chest' : 'target';
    addShapes([s]);
    selectIds([s.id]);
  });

  map.on('zoomend', onZoom);
  map.on('dragstart', () => emit('user:panned'));
  on('map:tap', p => { if (worldView.editMode && S.tool === 'select') placeMarker(p); });

  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => onKeyUp({ code: 'Space' }));
  window.addEventListener('beforeunload', e => {
    if ($('#saveState')?.classList.contains('saving')) { e.preventDefault(); e.returnValue = ''; }
  });
}

// ---------------- keyboard ----------------
function onKey(e) {
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('.modal-back')) return;
  if (onKeyDown(e)) { e.preventDefault(); return; }
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl) {
    if (worldView.editMode && k === 'z' && !e.shiftKey && !canUndoDrawingsFirst()) { e.preventDefault(); undoLastMarker(); return; }
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); if (canEdit()) undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); if (canEdit()) redo(); }
    else if (k === 'c') copySelection();
    else if (k === 'v') { e.preventDefault(); paste(); }
    else if (k === 'd') { e.preventDefault(); if (canEdit()) duplicate([...S.selection]); }
    else if (k === 'a') { e.preventDefault(); selectIds(S.order.filter(id => !S.shapes.get(id)?.hidden)); }
    else if (k === 's') { e.preventDefault(); toast(S.mapId ? 'Changes save automatically ✓' : 'Use “Save as map” to keep this'); }
    return;
  }
  if (e.altKey) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.selection.size && canEdit()) {
    e.preventDefault();
    deleteShapes([...S.selection].filter(id => !S.shapes.get(id)?.locked));
    return;
  }
  if (e.key.startsWith('Arrow') && S.selection.size) {
    e.preventDefault();
    const d = e.shiftKey ? 10 : 2;
    nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
    return;
  }
  if (e.key === '?' ) return helpDialog();
  if (e.key === 'Enter') { focusChat(); e.preventDefault(); return; }
  if (e.key === '\\') return toggleSidebar();
  if (e.key === '+' || e.key === '=') return map.zoomIn();
  if (e.key === '-' || e.key === '_') return map.zoomOut();
  if (e.key === '[') return bumpWeight(-1);
  if (e.key === ']') return bumpWeight(1);
  if (/^[1-9]$/.test(e.key)) return pickColor(+e.key - 1);
  if (e.shiftKey && k === 'g') return toggleView('grid');
  if (k === 'h' && !e.shiftKey) { emit('drawings:toggle', !S.hideDrawings); toast(S.hideDrawings ? 'Drawings hidden (H)' : 'Drawings shown'); return; }
  if (k === 'f' && !e.shiftKey) return fitMap();
  const tool = TOOLS.find(x => x !== '-' && x.key.toLowerCase() === k);
  if (tool && !e.shiftKey) setTool(tool.id);
}
function canUndoDrawingsFirst() { return false; }

// ---------------- top bar ----------------
function setSaveState(st) {
  const el = $('#saveState');
  if (!el) return;
  el.className = 'save-state ' + st;
  el.textContent = !S.mapId ? 'Scratch pad: saved in this browser only'
    : st === 'saving' ? 'Saving…' : st === 'error' ? 'Couldn’t save, retrying' : st === 'offline' ? '⚠ Offline: reconnecting…' : `All changes saved${S.connected ? ' · live' : ''}`;
}

function renderTopbar() {
  const title = $('#title');
  title.value = S.map.title;
  title.disabled = !S.mapId || !canEdit();
  title.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') title.value = S.map.title; title.blur(); } };
  title.onchange = async () => {
    const v = title.value.trim() || 'Untitled drop map';
    try { const { map: m } = await api(`/maps/${S.mapId}`, { method: 'PATCH', body: { title: v } }); S.map = { ...S.map, ...m }; document.title = `${v} · Vibenite`; }
    catch (e) { toastError(e); title.value = S.map.title; }
  };
  $('#roleBadge').innerHTML = S.mapId ? `<span class="badge ${S.map.visibility}">${S.map.visibility}</span> ${S.role === 'view' ? '<span class="badge">view only</span>' : ''}` : '';
  setSaveState(S.connected ? 'saved' : 'saved');

  const act = $('#topActions');
  act.innerHTML = '';
  if (S.mapId) {
    if (S.role === 'view' && S.user) {
      const dup = h(`<button class="btn" data-tip="Make your own editable copy">${ICON.dup}<span class="label">Make a copy</span></button>`);
      dup.onclick = duplicateMap; act.append(dup);
    }
    const share = h(`<button class="btn primary">${ICON.share}<span class="label">Share</span></button>`);
    share.onclick = () => S.user ? shareDialog() : copyLink();
    act.append(share);
  } else {
    const save = h(`<button class="btn primary">${ICON.save}<span class="label">Save as map</span></button>`);
    save.onclick = saveScratch;
    act.append(save);
  }
  const more = h(`<button class="btn icon" aria-label="More">${ICON.more}</button>`);
  more.onclick = () => menu(more, [
    { label: 'Export PNG…', icon: 'image', run: exportDialog },
    { label: 'Export drawings (JSON)', icon: 'download', run: exportJson },
    canEdit() && { label: 'Import drawings (JSON)…', icon: 'upload', run: () => importJson(importShapes) },
    S.mapId && S.user && { label: 'Version history', icon: 'history', run: historyDialog },
    S.mapId && S.user && { label: 'Duplicate map', icon: 'dup', run: duplicateMap },
    S.mapId && { label: 'Copy link', icon: 'link', run: copyLink },
    S.mapId && S.user && { label: S.map.favorite ? 'Remove favourite' : 'Add to favourites', icon: 'star', run: toggleFav },
    S.mapId && canEdit() && { label: 'Map description…', icon: 'edit', run: editDescription },
    '-',
    { label: 'Keyboard shortcuts', icon: 'help', kb: '?', run: helpDialog },
    S.role === 'owner' && '-',
    S.role === 'owner' && { label: 'Delete map', icon: 'trash', danger: true, run: deleteMap },
  ].filter(Boolean));
  act.append(more);

  const acc = $('#account');
  if (S.user) {
    acc.innerHTML = `<div class="user-chip" data-tip="${esc(S.user.displayName)}">${avatarHtml(S.user)}</div>`;
    acc.firstChild.onclick = e => menu(e.currentTarget, [
      { label: 'My maps', icon: 'home', run: () => location.href = '/' },
      { label: 'Account settings', icon: 'user', run: async () => { await accountDialog(); S.user = auth.user; renderTopbar(); } },
      { label: 'Sign out', icon: 'logout', run: async () => { await logout(); location.reload(); } },
    ]);
  } else {
    acc.innerHTML = `<button class="btn">Sign in</button>`;
    acc.firstChild.onclick = async () => { if (await authDialog()) location.reload(); };
  }
}

function copyLink() {
  navigator.clipboard.writeText(location.origin + location.pathname + (S.map.visibility === 'link' && S.shareToken ? `?s=${S.shareToken}` : ''));
  toast('Link copied', 'ok');
}
async function duplicateMap() {
  try { const { id } = await api(`/maps/${S.mapId}/duplicate`, { method: 'POST', body: { s: S.shareToken } }); location.href = `/m/${id}`; }
  catch (e) { toastError(e); }
}
async function toggleFav() {
  S.map.favorite = !S.map.favorite;
  await api(`/maps/${S.mapId}/favorite`, { method: 'POST', body: { on: S.map.favorite } }).catch(toastError);
  toast(S.map.favorite ? 'Added to favourites' : 'Removed from favourites');
}
async function editDescription() {
  const d = await prompt('Map description', { value: S.map.description || '', multiline: true, okLabel: 'Save', placeholder: 'Notes for your squad: strategy, rotations, who lands where…' });
  if (d == null) return;
  try { const { map: m } = await api(`/maps/${S.mapId}`, { method: 'PATCH', body: { description: d } }); S.map = { ...S.map, ...m }; toast('Saved', 'ok'); } catch (e) { toastError(e); }
}
async function deleteMap() {
  if (!await confirmBox('Delete map?', `"${S.map.title}" will be deleted for everyone. This can't be undone.`, { danger: true, okLabel: 'Delete' })) return;
  await api(`/maps/${S.mapId}`, { method: 'DELETE' }).catch(toastError);
  location.href = '/';
}
async function importShapes(shapes, mode) {
  if (!S.mapId) {
    if (mode === 'replace') commit({ kind: 'clear' });
    addShapes(shapes.map(s => ({ ...s, id: Math.random().toString(36).slice(2, 12) })));
    return;
  }
  await api(`/maps/${S.mapId}/shapes`, { method: 'PUT', body: { shapes, mode } });
  clearHistory();
  resync();
  toast(`Imported ${shapes.length} shapes`, 'ok');
}
async function saveScratch() {
  if (!S.user) { if (!await authDialog('register')) return; S.user = auth.user; }
  const title = await prompt('Save as a new map', { value: 'My drop map', okLabel: 'Save' });
  if (title == null) return;
  try {
    const { id } = await api('/maps', { method: 'POST', body: { title, shapes: S.order.map(i => S.shapes.get(i)) } });
    localStorage.removeItem(SCRATCH_KEY);
    location.href = `/m/${id}`;
  } catch (e) { toastError(e); }
}

// ---------------- thumbnails ----------------
const scheduleThumb = debounce(async () => {
  try {
    const dataUrl = await thumbnail();
    await api(`/maps/${S.mapId}/thumbnail`, { method: 'POST', body: { dataUrl } });
  } catch { /* non-critical */ }
}, 8000);
