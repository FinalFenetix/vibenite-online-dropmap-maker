// Share, version history, export, import and help dialogs.
import { S, emit } from './state.js';
import { api, modal, toast, toastError, esc, $, $$, h, ICON, avatarHtml, timeAgo, confirmBox } from '../common.js';
import { downloadPng } from './export.js';
import { view } from './mapview.js';
import { TOOLS } from './tools.js';

export function shareLink() {
  const base = `${location.origin}/m/${S.mapId}`;
  return S.map.visibility === 'link' && S.shareToken ? `${base}?s=${S.shareToken}` : base;
}

export async function shareDialog() {
  const owner = S.role === 'owner';
  const body = h('<div></div>');
  const render = async () => {
    const members = owner || S.role === 'edit' ? (await api(`/maps/${S.mapId}/members`).catch(() => ({ members: [] }))).members : [];
    const m = S.map;
    body.innerHTML = `
      ${owner ? `
      <label class="field"><span>Who can open this map</span>
        <select name="visibility">
          <option value="private" ${m.visibility === 'private' ? 'selected' : ''}>🔒 Private: only you and the people below</option>
          <option value="link" ${m.visibility === 'link' ? 'selected' : ''}>🔗 Anyone with the link</option>
          <option value="public" ${m.visibility === 'public' ? 'selected' : ''}>🌍 Public: listed in Community</option>
        </select></label>
      <label class="field ${m.visibility === 'private' ? 'hidden' : ''}"><span>People with the link can</span>
        <select name="linkRole"><option value="view" ${m.linkRole === 'view' ? 'selected' : ''}>View only</option><option value="edit" ${m.linkRole === 'edit' ? 'selected' : ''}>Edit (needs an account)</option></select></label>` :
      `<p class="muted">Only the owner can change sharing settings.</p>`}
      ${m.visibility !== 'private' || owner ? `
      <label class="field"><span>Link</span>
        <div class="row"><input type="text" readonly value="${esc(shareLink())}" id="lnk"><button class="btn" data-copy>${ICON.copy} Copy</button></div></label>
        ${owner && m.visibility === 'private' ? '<p class="small muted">The map is private, so this link only works for you and the people invited below.</p>' : ''}
        ${owner && m.visibility === 'link' ? '<p class="small muted">Leaked the link? <a href="#" data-reset>Make a new one</a> (the old link stops working).</p>' : ''}` : ''}
      ${owner ? `
      <div class="sec-h" style="margin-top:14px">Invite friends by username</div>
      <div class="row"><input type="text" name="invite" placeholder="username" autocomplete="off" list="userSuggest"><datalist id="userSuggest"></datalist>
        <select name="inviteRole" style="width:auto"><option value="edit">Can edit</option><option value="view">Can view</option></select>
        <button class="btn primary" data-invite>Invite</button></div>
      <div class="error"></div>` : ''}
      <div class="sec-h" style="margin-top:14px">People with access</div>
      <div class="row" style="padding:4px 0">${avatarHtml(m.owner, 'sm')}<span class="grow">${esc(m.owner?.displayName)} <span class="muted">@${esc(m.owner?.username)}</span></span><span class="badge">owner</span></div>
      ${members.map(u => `<div class="row" style="padding:4px 0">${avatarHtml(u, 'sm')}<span class="grow">${esc(u.displayName)} <span class="muted">@${esc(u.username)}</span></span>
        ${owner ? `<select data-role="${u.username}" style="width:auto;padding:3px 6px"><option value="edit" ${u.role === 'edit' ? 'selected' : ''}>Can edit</option><option value="view" ${u.role === 'view' ? 'selected' : ''}>Can view</option></select>
        <button class="btn ghost icon sm" data-remove="${u.id}" title="Remove">${ICON.x}</button>` : `<span class="badge">${u.role}</span>`}</div>`).join('')}
      ${!owner && S.user && members.some(u => u.id === S.user.id) ? `<button class="btn sm danger" data-leave style="margin-top:8px">Leave this map</button>` : ''}`;

    const patch = async b => { try { const { map } = await api(`/maps/${S.mapId}`, { method: 'PATCH', body: b }); S.map = { ...S.map, ...map }; emit('map:meta'); render(); } catch (e) { toastError(e); } };
    $('[name=visibility]', body)?.addEventListener('change', e => patch({ visibility: e.target.value }));
    $('[name=linkRole]', body)?.addEventListener('change', e => patch({ linkRole: e.target.value }));
    $('[data-copy]', body)?.addEventListener('click', () => { navigator.clipboard.writeText($('#lnk', body).value); toast('Link copied', 'ok'); });
    $('[data-reset]', body)?.addEventListener('click', async e => {
      e.preventDefault();
      if (!await confirmBox('New share link?', 'The current link will stop working for anyone who hasn\'t been invited.')) return;
      S.shareToken = (await api(`/maps/${S.mapId}/share/reset`, { method: 'POST' })).shareToken; render();
    });
    const inv = $('[name=invite]', body);
    if (inv) {
      let t;
      inv.oninput = () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const { users } = await api('/users/search', { query: { q: inv.value } }).catch(() => ({ users: [] }));
          $('#userSuggest', body).innerHTML = users.filter(u => u.id !== S.user.id).map(u => `<option value="${esc(u.username)}">${esc(u.displayName)}</option>`).join('');
        }, 200);
      };
      inv.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); $('[data-invite]', body).click(); } };
    }
    $('[data-invite]', body)?.addEventListener('click', async () => {
      try {
        await api(`/maps/${S.mapId}/members`, { method: 'POST', body: { username: inv.value.trim(), role: $('[name=inviteRole]', body).value } });
        toast(`Invited ${inv.value.trim()}`, 'ok'); render();
      } catch (e) { $('.error', body).textContent = e.message; }
    });
    $$('[data-role]', body).forEach(sel => sel.onchange = () => api(`/maps/${S.mapId}/members`, { method: 'POST', body: { username: sel.dataset.role, role: sel.value } }).then(render, toastError));
    $$('[data-remove]', body).forEach(b => b.onclick = () => api(`/maps/${S.mapId}/members/${b.dataset.remove}`, { method: 'DELETE' }).then(render, toastError));
    $('[data-leave]', body)?.addEventListener('click', async () => {
      if (!await confirmBox('Leave map?', 'You will lose access unless invited again.', { danger: true, okLabel: 'Leave' })) return;
      await api(`/maps/${S.mapId}/members/${S.user.id}`, { method: 'DELETE' }); location.href = '/';
    });
  };
  await render();
  return modal({ title: `Share “${S.map.title}”`, body, buttons: [{ label: 'Done', class: 'primary', default: true }] });
}

export async function historyDialog() {
  const body = h('<div></div>');
  const editable = S.role === 'owner' || S.role === 'edit';
  const render = async () => {
    const { snapshots } = await api(`/maps/${S.mapId}/snapshots`);
    body.innerHTML = `
      <p class="small muted">Snapshots save the whole map so you can roll back. Restoring keeps a backup of the current version first.</p>
      ${editable ? `<div class="row"><input type="text" name="snapName" maxlength="60" placeholder="Snapshot name, e.g. Before scrim"><button class="btn primary" data-snap>${ICON.save} Save snapshot</button></div>` : ''}
      <div style="margin-top:12px">${snapshots.length ? snapshots.map(s => `
        <div class="row" style="padding:6px 0;border-top:1px solid var(--line)">
          <div class="grow"><b>${esc(s.name)}</b><div class="small muted">${timeAgo(s.createdAt)} · ${s.shapeCount} shapes${s.by ? ' · ' + esc(s.by) : ''}</div></div>
          ${editable ? `<button class="btn sm" data-restore="${s.id}">Restore</button><button class="btn ghost icon sm" data-del="${s.id}" title="Delete">${ICON.trash}</button>` : ''}
        </div>`).join('') : '<p class="muted">No snapshots yet.</p>'}</div>`;
    $('[data-snap]', body)?.addEventListener('click', async () => {
      await api(`/maps/${S.mapId}/snapshots`, { method: 'POST', body: { name: $('[name=snapName]', body).value } }).catch(toastError);
      toast('Snapshot saved', 'ok'); render();
    });
    $$('[data-restore]', body).forEach(b => b.onclick = async () => {
      if (!await confirmBox('Restore snapshot?', 'The map will be replaced for everyone. A backup of the current version is saved first.')) return;
      await api(`/maps/${S.mapId}/snapshots/${b.dataset.restore}/restore`, { method: 'POST' }).catch(toastError);
      toast('Restored', 'ok'); render();
    });
    $$('[data-del]', body).forEach(b => b.onclick = async () => { await api(`/maps/${S.mapId}/snapshots/${b.dataset.del}`, { method: 'DELETE' }); render(); });
  };
  await render();
  return modal({ title: 'Version history', body, wide: true, buttons: [{ label: 'Close' }] });
}

export function exportDialog() {
  const body = h(`<div>
    <label class="field"><span>Size</span><select name="size"><option value="1024">1024 × 1024</option><option value="2048" selected>2048 × 2048</option><option value="4096">4096 × 4096 (big)</option></select></label>
    <label class="layer"><input type="checkbox" name="pois" ${view.pois ? 'checked' : ''}> POI names</label>
    <label class="layer"><input type="checkbox" name="landmarks" ${view.landmarks ? 'checked' : ''}> Landmark names</label>
    <label class="layer"><input type="checkbox" name="grid" ${view.grid ? 'checked' : ''}> Grid</label>
    <label class="layer"><input type="checkbox" name="markers"> Visible spawn markers</label>
    <label class="layer"><input type="checkbox" name="watermark" checked> Title in the corner</label>
  </div>`);
  return modal({
    title: 'Export image', body,
    buttons: [{ label: 'Cancel' }, { label: 'Download PNG', class: 'primary', default: true, run: async () => {
      const g = n => $(`[name=${n}]`, body).checked;
      await downloadPng({ size: +$('[name=size]', body).value, pois: g('pois'), landmarks: g('landmarks'), grid: g('grid'), markers: g('markers'), watermark: g('watermark') });
    } }],
  });
}

export function exportJson() {
  const data = { format: 'vibenite-map', version: 1, title: S.map?.title || 'Drop map', description: S.map?.description || '', season: S.meta?.season?.key, shapes: S.order.map(id => S.shapes.get(id)) };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `${(data.title).replace(/[^\w\- ]+/g, '').trim() || 'drop-map'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function importJson(onShapes) {
  const inp = h('<input type="file" accept=".json,application/json">');
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.shapes)) throw new Error('No shapes in that file.');
      const mode = await modal({
        title: 'Import drawings', body: `<p>${data.shapes.length} shapes found in <b>${esc(f.name)}</b>.</p>`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Replace current', value: 'replace' }, { label: 'Add to map', class: 'primary', value: 'append', default: true }],
      });
      if (mode) await onShapes(data.shapes, mode);
    } catch (e) { toastError(e); }
  };
  inp.click();
}

export function helpDialog() {
  const tools = TOOLS.filter(t => t !== '-');
  const rows = [
    ...tools.map(t => [t.key, t.name]),
    ['Space + drag', 'Pan while drawing'], ['Shift', 'Snap lines to 15°, make squares'], ['Alt + click', 'Ping the map for your squad'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+C / Ctrl+V', 'Copy / paste shapes (pastes at the cursor)'], ['Ctrl+D', 'Duplicate selection'],
    ['Ctrl+A', 'Select all'], ['Delete', 'Delete selection'], ['Arrow keys', 'Nudge selection (Shift = more)'], ['Shift + drag', 'Box-select (select tool)'],
    ['Enter / Dbl-click', 'Finish a path or area'], ['Esc', 'Cancel / deselect'], ['H', 'Hide / show drawings'], ['Shift+G', 'Toggle grid'],
    ['F', 'Fit map'], ['+ / −', 'Zoom'], ['[ / ]', 'Thinner / thicker stroke'], ['1 – 9', 'Pick colour'], ['\\', 'Toggle sidebar'], ['Enter (chat)', 'Focus chat'],
  ];
  return modal({
    title: 'Keyboard shortcuts', wide: true,
    body: `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:4px 18px">${rows.map(([k, d]) => `<div class="row" style="padding:3px 0"><span style="min-width:120px">${k.split(' / ').map(x => `<kbd>${esc(x)}</kbd>`).join(' / ')}</span><span class="muted">${esc(d)}</span></div>`).join('')}</div>
      <p class="small muted" style="margin-top:14px">Double-click a shape to label it. Right-click for more options. Drag the points of a selected shape to reshape it; drag a small midpoint to add a point; right-click a point to remove it.</p>`,
    buttons: [{ label: 'Got it', class: 'primary', default: true }],
  });
}
