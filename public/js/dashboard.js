import { $, $$, h, esc, api, toast, toastError, modal, prompt, confirmBox, menu, auth, loadMe, authDialog, accountDialog, logout, avatarHtml, timeAgo, ICON, installTooltips } from './common.js';

const state = { tab: localStorage.getItem('vn.tab') || 'mine', maps: [], q: '', sort: 'updated', world: null };

installTooltips();
init();

async function init() {
  const [user, world, stats] = await Promise.all([loadMe(), api('/world').catch(() => null), api('/stats').catch(() => null)]);
  state.world = world; state.stats = stats;
  $('#season').textContent = world?.season?.name || 'Current season';
  renderAccount();
  render();
}

function renderAccount() {
  const box = $('#account');
  if (!auth.user) {
    box.innerHTML = `<button class="btn primary">Sign in</button>`;
    box.firstChild.onclick = async () => { if (await authDialog('login')) { renderAccount(); render(); } };
    return;
  }
  box.innerHTML = `<div class="user-chip">${avatarHtml(auth.user)}<b>${esc(auth.user.displayName)}</b></div>`;
  box.firstChild.onclick = e => menu(e.currentTarget, [
    { label: 'Account settings', icon: 'user', run: async () => { await accountDialog(); renderAccount(); } },
    { label: 'Sign out', icon: 'logout', run: async () => { await logout(); renderAccount(); render(); } },
  ]);
}

function hero() {
  const s = state.stats;
  return `<section class="hero">
    <div class="bgmap" style="background-image:url(/map/blank.png)"></div>
    <h1>Plan the perfect <b>drop</b> with your squad</h1>
    <p>Draw drop spots, loot paths and rotations on the live ${esc(state.world?.season?.name || 'Fortnite')} map. Edit together in real time, see where the chests, floor loot and launch pads are, and compare spots with heatmaps.</p>
    <div class="row wrap">
      ${auth.user ? `<button class="btn primary" data-new>${ICON.plus} New drop map</button>` : `<button class="btn primary" data-signup>Create free account</button>`}
      <a class="btn" href="/explore">${ICON.globe} Explore the map</a>
    </div>
    ${s ? `<div class="stats-strip"><div><b>${s.maps}</b>maps made</div><div><b>${s.markers}</b>spawns mapped</div><div><b>${state.world?.pois?.length || 0}</b>POIs & landmarks</div></div>` : ''}
  </section>`;
}

const FEATURES = [
  ['✏️', 'Draw anything', 'Pens, arrows, loot paths, zones, circles, text and pins. Every shape is see-through so the map stays readable.'],
  ['👥', 'Live collaboration', 'Share a link and plan together: live cursors, in-map chat, pings and follow mode.'],
  ['📦', 'Spawn data', 'Chests, rare chests, floor loot, ammo boxes, launch pads, rifts, vending machines and more, added by your group.'],
  ['🔥', 'Heatmaps', 'Loot, materials, mobility and healing heatmaps, plus a drop-spot analyser that ranks every POI.'],
  ['🕓', 'Versions', 'Save snapshots and roll back. Export to PNG or JSON, import, duplicate.'],
  ['⌨️', 'Fast to use', 'Keyboard shortcuts for every tool, undo/redo, copy/paste, angle snapping and measuring in metres.'],
];

async function render() {
  const page = $('#page');
  if (!auth.user) {
    page.innerHTML = hero() + `<div class="features">${FEATURES.map(f => `<div class="feature"><div class="fi">${f[0]}</div><h3>${f[1]}</h3><p>${f[2]}</p></div>`).join('')}</div>
      <h2>Community maps</h2><div class="cards" id="cards"></div>`;
    $('[data-signup]', page).onclick = async () => { if (await authDialog('register')) { renderAccount(); render(); } };
    state.tab = 'public';
    await loadMaps();
    return;
  }
  page.innerHTML = hero() + `
    <div class="tabs" id="tabs">
      <button data-t="mine">My maps</button><button data-t="shared">Shared with me</button>
      <button data-t="favorites">Favourites</button><button data-t="public">Community</button>
    </div>
    <div class="toolbar-row">
      <input type="search" id="q" placeholder="Search maps…" style="max-width:280px" value="${esc(state.q)}">
      <select id="sort" style="width:auto"><option value="updated">Recently edited</option><option value="created">Newest</option><option value="title">A → Z</option></select>
      <span class="spacer"></span>
      <button class="btn" id="importBtn">${ICON.upload} Import</button>
      <button class="btn primary" data-new>${ICON.plus} New map</button>
    </div>
    <div class="cards" id="cards"></div>`;
  $$('[data-new]', page).forEach(b => b.onclick = newMapDialog);
  $('#importBtn').onclick = importFile;
  $('#sort').value = state.sort;
  $('#sort').onchange = e => { state.sort = e.target.value; renderCards(); };
  $('#q').oninput = e => { state.q = e.target.value; renderCards(); };
  $$('#tabs button').forEach(b => b.onclick = () => { state.tab = b.dataset.t; localStorage.setItem('vn.tab', state.tab); loadMaps(); });
  await loadMaps();
}

async function loadMaps() {
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === state.tab));
  try { state.maps = (await api('/maps', { query: { scope: state.tab } })).maps; }
  catch (e) { state.maps = []; toastError(e); }
  renderCards();
}

function renderCards() {
  const box = $('#cards');
  if (!box) return;
  let maps = state.maps.filter(m => !state.q || (m.title + ' ' + m.description + ' ' + m.ownerName).toLowerCase().includes(state.q.toLowerCase()));
  maps.sort(state.sort === 'title' ? (a, b) => a.title.localeCompare(b.title) : state.sort === 'created' ? (a, b) => b.createdAt - a.createdAt : (a, b) => b.updatedAt - a.updatedAt);
  box.innerHTML = '';
  if (state.tab === 'mine' && auth.user && !state.q) {
    const n = h(`<button class="new-card">${ICON.plus.replace('<svg', '<svg style="width:34px;height:34px;display:block;margin:0 auto 6px"')}New drop map</button>`);
    n.onclick = newMapDialog;
    box.append(n);
  }
  if (!maps.length && !(state.tab === 'mine' && !state.q)) {
    box.append(h(`<div class="empty" style="grid-column:1/-1"><h3>${state.q ? 'No matches' : { shared: 'Nothing shared with you yet', favorites: 'No favourites yet', public: 'No community maps yet' }[state.tab] || 'No maps'}</h3>
      <p>${state.tab === 'shared' ? 'When a friend invites you to a map, it shows up here.' : state.tab === 'favorites' ? 'Star a map to pin it here.' : ''}</p></div>`));
    return;
  }
  for (const m of maps) box.append(card(m));
}

function card(m) {
  const mine = auth.user && m.ownerId === auth.user.id;
  const el = h(`<div class="card">
    <a class="thumb" href="/m/${esc(m.id)}" style="background-image:url('${m.thumbnail ? esc(m.thumbnail) : '/map/blank.png'}')">
      <span class="vis badge ${esc(m.visibility)}">${{ private: 'Private', link: 'Link', public: 'Public' }[m.visibility]}</span>
    </a>
    ${auth.user ? `<button class="fav ${m.favorite ? 'on' : ''}" data-tip="${m.favorite ? 'Remove from favourites' : 'Add to favourites'}">${m.favorite ? ICON.starFill : ICON.star}</button>` : ''}
    <div class="info">
      <div class="grow" style="min-width:0">
        <h3><a href="/m/${esc(m.id)}" style="color:inherit"></a></h3>
        <div class="meta">${mine ? '' : `by ${esc(m.ownerName)} · `}${timeAgo(m.updatedAt)} · ${m.shapeCount ?? 0} shapes ${!mine && m.role === 'edit' ? '<span class="badge edit">can edit</span>' : ''}</div>
      </div>
      <button class="btn ghost icon sm" data-more aria-label="More">${ICON.more}</button>
    </div></div>`);
  $('h3 a', el).textContent = m.title;
  const fav = $('.fav', el);
  if (fav) fav.onclick = async () => {
    m.favorite = !m.favorite;
    try { await api(`/maps/${m.id}/favorite`, { method: 'POST', body: { on: m.favorite } }); } catch (e) { toastError(e); }
    el.replaceWith(card(m));
    if (state.tab === 'favorites') loadMaps();
  };
  $('[data-more]', el).onclick = e => menu(e.currentTarget, [
    { label: 'Open', icon: 'edit', run: () => location.href = `/m/${m.id}` },
    mine && { label: 'Rename', icon: 'text', run: async () => {
      const t = await prompt('Rename map', { value: m.title });
      if (t == null) return;
      try { await api(`/maps/${m.id}`, { method: 'PATCH', body: { title: t } }); loadMaps(); } catch (e) { toastError(e); }
    } },
    auth.user && { label: 'Duplicate', icon: 'dup', run: async () => {
      try { const { id } = await api(`/maps/${m.id}/duplicate`, { method: 'POST', body: {} }); toast('Duplicated', 'ok'); if (state.tab === 'mine') loadMaps(); else location.href = `/m/${id}`; } catch (e) { toastError(e); }
    } },
    { label: 'Copy link', icon: 'link', run: () => { navigator.clipboard.writeText(`${location.origin}/m/${m.id}`); toast('Link copied'); } },
    !mine && m.role !== 'owner' && state.tab === 'shared' && { label: 'Leave map', icon: 'logout', danger: true, run: async () => {
      if (!await confirmBox('Leave map?', `You'll lose access to "${m.title}" unless it's shared with you again.`, { danger: true, okLabel: 'Leave' })) return;
      await api(`/maps/${m.id}/members/${auth.user.id}`, { method: 'DELETE' }); loadMaps();
    } },
    mine && '-',
    mine && { label: 'Delete', icon: 'trash', danger: true, run: async () => {
      if (!await confirmBox('Delete map?', `"${m.title}" will be gone for everyone. This can't be undone.`, { danger: true, okLabel: 'Delete' })) return;
      try { await api(`/maps/${m.id}`, { method: 'DELETE' }); toast('Deleted'); loadMaps(); } catch (e) { toastError(e); }
    } },
  ].filter(Boolean));
  return el;
}

async function newMapDialog() {
  const body = h(`<div>
    <label class="field"><span>Title</span><input type="text" name="title" maxlength="80" placeholder="e.g. Duos drop – Burdies → Pitcher's Pit"></label>
    <label class="field"><span>Description</span><textarea name="description" maxlength="500" placeholder="Optional notes for your squad"></textarea></label>
    <label class="field"><span>Who can see it</span>
      <select name="visibility"><option value="private">Private: only me and people I invite</option><option value="link">Anyone with the link can view</option><option value="public">Public: listed in Community</option></select></label>
    <div class="error"></div></div>`);
  const id = await modal({
    title: 'New drop map', body,
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Create map', class: 'primary', default: true,
      run: async () => (await api('/maps', { method: 'POST', body: {
        title: $('[name=title]', body).value, description: $('[name=description]', body).value, visibility: $('[name=visibility]', body).value,
      } })).id,
    }],
  });
  if (id) location.href = `/m/${id}`;
}

function importFile() {
  const inp = h('<input type="file" accept=".json,application/json">');
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.shapes)) throw new Error('That file has no shapes in it.');
      const { id } = await api('/maps', { method: 'POST', body: { title: data.title || f.name.replace(/\.json$/i, ''), description: data.description || '', shapes: data.shapes } });
      location.href = `/m/${id}`;
    } catch (e) { toastError(e); }
  };
  inp.click();
}
