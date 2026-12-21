/* ---------- folder views: the desktop and Files windows ---------- */
const views = new Set();
const refreshAll = () => views.forEach(v => v.load());
const NAME_ORDER = new Intl.Collator(undefined, { numeric: true }).compare; // one collator: localeCompare with options builds a new one per call (slow on big folders)
const byName = (a, b) => NAME_ORDER(a.name, b.name);
const kindName = it => (it.dir ? 'Folder' : KIND_NAME[kind(it)] !== 'Document' ? KIND_NAME[kind(it)] : ext(it.name) ? `${ext(it.name).toUpperCase()} document` : 'Document');
const SORTS = { name: ['Name', byName], date: ['Date Modified', (a, b) => b.mtime - a.mtime], size: ['Size', (a, b) => (b.dir ? 0 : b.size) - (a.dir ? 0 : a.size)], kind: ['Kind', (a, b) => kindName(a).localeCompare(kindName(b)) || byName(a, b)] };
const itemPath = (it, v) => it.path || join(v.dir, it.name);

function folderView(container, dir, { inWindow = false, desktop = false, onLoad, onSelect } = {}) {
  const v = { dir, hist: [], fwd: [], showHidden: false, inWindow, desktop, sort: 'name', desc: false, view: 'icons', filter: '', container, onSelect };
  container.tabIndex = -1;
  v.load = async () => {
    let items;
    try { items = await api('fs/readdir', { path: v.dir }); }
    catch (e) { container.replaceChildren(mk('div', 'msg', e.message)); onLoad?.(v, []); return; }
    const sorted = items.filter(i => v.showHidden || (!i.name.startsWith('.') && !i.locked)).filter(i => !v.filter || i.name.toLowerCase().includes(v.filter.toLowerCase()));
    sorted.sort((a, b) => (v.view === 'list' ? 0 : b.dir - a.dir) || SORTS[v.sort][1](a, b) * (v.desc ? -1 : 1));
    container.classList.toggle('listview', v.view === 'list');
    const lost = container.contains(document.activeElement) || document.activeElement === document.body;
    container.replaceChildren(...sorted.slice(0, 300).map(it => itemEl(it, v))); // the first screenful now, the rest in batches between frames
    const run = v.run = {}; // a newer load stops this one's batches
    (async () => { for (let i = 300; i < sorted.length; i += 1000) { await new Promise(r => setTimeout(r)); if (v.run !== run) return; container.append(...sorted.slice(i, i + 1000).map(it => itemEl(it, v))); } })();
    v.items = sorted;
    v.anchor = null;
    if (lost && (inWindow ? container.closest('.window')?.classList.contains('active') : !front)) container.focus({ preventScroll: true });
    onLoad?.(v, sorted);
  };
  v.go = d => { if (d !== v.dir) { v.hist.push(v.dir); v.fwd = []; v.dir = d; v.filter = ''; v.load(); } };
  v.back = () => { if (v.hist.length) { v.fwd.push(v.dir); v.dir = v.hist.pop(); v.load(); } };
  v.forward = () => { if (v.fwd.length) { v.hist.push(v.dir); v.dir = v.fwd.pop(); v.load(); } };
  v.selected = () => [...container.querySelectorAll('.item.selected[data-path]')].map(e => e.dataset.path);
  v.selItems = () => [...container.querySelectorAll('.item.selected[data-path]')].map(e => e._it);
  container.oncontextmenu = e => {
    if (e.target !== container) return;
    e.preventDefault();
    container.querySelectorAll('.item.selected').forEach(x => x.classList.remove('selected'));
    showMenu(bgMenu(v), e);
  };
  container.addEventListener('keydown', e => viewKeys(v, e));
  container.addEventListener('pointerdown', e => { if (e.target === container && v.desktop) focusDesktop(); rubberBand(v, e); });
  dropTarget(container, () => v.dir);
  views.add(v);
  v.load();
  return v;
}

// click selects (⌘ adds, ⇧ extends); a tap on a touch screen opens
function selectItem(v, e, ev) {
  const items = [...v.container.querySelectorAll('.item')], add = ev.ctrlKey || ev.metaKey;
  if (ev.shiftKey && items.includes(v.anchor)) {
    const [a, b] = [items.indexOf(v.anchor), items.indexOf(e)].sort((x, y) => x - y);
    items.forEach((x, i) => x.classList.toggle('selected', (i >= a && i <= b) || (add && x.classList.contains('selected'))));
  } else if (add) { e.classList.toggle('selected'); v.anchor = e; }
  else { items.forEach(x => x.classList.toggle('selected', x === e)); v.anchor = e; }
  v.onSelect?.(v);
  if (!$('#ql').hidden) quickLook(v); // Peek follows the selection
}
function itemBehaviour(e, v, openIt, showItemMenu) {
  e.tabIndex = 0;
  e.onclick = ev => { if (e.querySelector('.rename')) return; tapped() ? openIt() : selectItem(v, e, ev); };
  e.ondblclick = () => !tapped() && !e.querySelector('.rename') && openIt();
  e.oncontextmenu = ev => {
    ev.preventDefault(); ev.stopPropagation();
    if (!e.classList.contains('selected')) selectItem(v, e, {});
    e.focus();
    showItemMenu(ev);
  };
}
function rubberBand(v, e) { // drag on empty space: a selection box (mouse and pen; a finger scrolls instead)
  const box = v.container;
  if (e.target !== box || e.button !== 0 || e.pointerType === 'touch') return;
  e.preventDefault();
  box.focus({ preventScroll: true });
  const items = [...box.querySelectorAll('.item')], keep = new Set(e.ctrlKey || e.metaKey ? items.filter(x => x.classList.contains('selected')) : []);
  items.forEach(x => x.classList.toggle('selected', keep.has(x)));
  const sx = e.clientX, sy = e.clientY, band = document.body.appendChild(mk('div', 'band'));
  box.setPointerCapture(e.pointerId);
  box.onpointermove = m => {
    const x1 = Math.min(sx, m.clientX), y1 = Math.min(sy, m.clientY), x2 = Math.max(sx, m.clientX), y2 = Math.max(sy, m.clientY);
    Object.assign(band.style, { left: x1 + 'px', top: y1 + 'px', width: x2 - x1 + 'px', height: y2 - y1 + 'px' });
    for (const it of items) { const r = it.getBoundingClientRect(); it.classList.toggle('selected', keep.has(it) || (r.left < x2 && r.right > x1 && r.top < y2 && r.bottom > y1)); }
  };
  box.onpointerup = box.onpointercancel = () => { band.remove(); box.onpointermove = box.onpointerup = box.onpointercancel = null; v.onSelect?.(v); };
  v.onSelect?.(v);
}
function moveFocus(v, key, extend) { // arrows: the nearest icon that way
  const items = [...v.container.querySelectorAll('.item')], cur = document.activeElement.closest?.('.item');
  let next = items[0];
  if (cur && items.includes(cur)) {
    const c = cur.getBoundingClientRect(), dx = { ArrowLeft: -1, ArrowRight: 1 }[key] || 0, dy = { ArrowUp: -1, ArrowDown: 1 }[key] || 0;
    let best = Infinity;
    next = null;
    for (const it of items) {
      const r = it.getBoundingClientRect(), ex = r.left - c.left, ey = r.top - c.top, along = ex * dx + ey * dy;
      if (it === cur || along <= 0) continue;
      const score = along + Math.abs(dx ? ey : ex) * 3;
      if (score < best) { best = score; next = it; }
    }
  }
  if (!next) return;
  next.focus();
  if (extend) next.classList.add('selected'); else items.forEach(x => x.classList.toggle('selected', x === next));
  v.anchor = next;
  v.onSelect?.(v);
  if (!$('#ql').hidden) quickLook(v);
}
let typeBuf = '', typeT;
// Files's keys (⌘ or Ctrl)
function viewKeys(v, e) {
  if (typing(e)) return;
  const k = e.key, mod = e.ctrlKey || e.metaKey, focused = document.activeElement.closest?.('.item[data-path]');
  const sel = v.selected().length ? v.selected() : focused ? [focused.dataset.path] : [];
  const one = sel.length === 1 && (v.container.querySelector(`.item[data-path="${CSS.escape(sel[0])}"]`));
  const hit = c => { e.preventDefault(); c(); };
  if (v.dir === '/Trash' && ((mod && 'dxv'.includes(k.toLowerCase())) || k === 'Enter')) return e.preventDefault(); // no renames, copies or pastes in the Trash
  if (mod && k.toLowerCase() === 'a') hit(() => { v.container.querySelectorAll('.item').forEach(x => x.classList.add('selected')); v.onSelect?.(v); });
  else if (mod && k.toLowerCase() === 'c' && sel.length) hit(() => clip('copy', sel));
  else if (mod && k.toLowerCase() === 'x' && sel.length) hit(() => clip('cut', sel));
  else if (mod && k.toLowerCase() === 'v') hit(() => paste(v.dir));
  else if (mod && k.toLowerCase() === 'd' && sel.length) hit(() => duplicate(sel));
  else if (mod && k.toLowerCase() === 'i' && sel.length) hit(() => sel.forEach(p => getInfo(p, v.container.querySelector(`.item[data-path="${CSS.escape(p)}"]`)?._it)));
  else if (mod && k.toLowerCase() === 'o' && one) hit(() => one.ondblclick());
  else if ((mod && k === 'Backspace') || k === 'Delete') { if (sel.length) hit(() => (sel.every(inTrash) ? deleteNow(sel) : trash(sel))); }
  else if (mod && k === 'ArrowDown' && one) hit(() => one.ondblclick());
  else if (mod && k === 'ArrowUp' && v.inWindow) hit(() => v.go(parent(v.dir)));
  else if (mod && k === '[' && v.inWindow) hit(v.back);
  else if (mod && k === ']' && v.inWindow) hit(v.forward);
  else if (mod && (k === '1' || k === '2') && v.setView) hit(() => v.setView(k === '1' ? 'icons' : 'list'));
  else if (k === 'Enter' && one) hit(() => renameInline(v, one));
  else if (k === ' ' && sel.length) hit(() => ($('#ql').hidden ? quickLook(v) : closeOverlays()));
  else if (k.startsWith('Arrow') && !mod && !e.altKey) hit(() => moveFocus(v, k, e.shiftKey));
  else if (k === 'Escape') { v.container.querySelectorAll('.item.selected').forEach(x => x.classList.remove('selected')); v.onSelect?.(v); }
  else if (k.length === 1 && !mod && !e.altKey) { // type a name to jump to it
    typeBuf += k.toLowerCase(); clearTimeout(typeT); typeT = setTimeout(() => (typeBuf = ''), 900);
    const m = [...v.container.querySelectorAll('.item')].find(x => x._it?.name.toLowerCase().startsWith(typeBuf));
    if (m) { m.focus(); [...v.container.querySelectorAll('.item')].forEach(x => x.classList.toggle('selected', x === m)); v.anchor = m; v.onSelect?.(v); }
  }
}

function driveIcon() { const d = mk('span', 'aicon drive-ico'); return d; }
function itemEl(it, v) {
  const p = it.drive ? '/' + it.name : itemPath(it, v), k = it.drive ? 'drive' : kind(it), e = mk('div', 'item');
  e._it = it;
  if (!it.drive) e.dataset.path = p;
  e.title = it.drive ? `${it.drive.label} (${it.name}:) — ${it.drive.ro ? 'read-only, ' : ''}${fmtSize(it.drive.free)} available of ${fmtSize(it.drive.total)}` : it.name;
  if (CLIP?.mode === 'cut' && CLIP.paths.includes(p)) e.classList.add('cut');
  const ic = mk('div', 'item-icon');
  if (it.drive) ic.append(driveIcon());
  else if (k === 'image') { const img = mk('img', 'thumb'); img.loading = 'lazy'; img.alt = ''; img.draggable = false; img.src = `/api/fs/thumb?${new URLSearchParams({ path: p })}`; ic.append(img); }
  else if (it.dir) ic.append(mk('span', 'folder-ico'));
  else ic.append(mk('span', 'doc-ico', k === 'link' ? '🌐' : ext(it.name).slice(0, 4).toUpperCase() || 'TXT'));
  if (k === 'link') readLink(p).then(l => { it.link = l; if (l) siteIcon(ic, l.url); }); // kept so a tap can open a tab straight away
  const name = mk('div', 'item-name', it.drive ? `${it.drive.label} (${it.name}:)` : k === 'link' ? it.name.replace(/\.url$/i, '') : it.name);
  e.append(ic, name);
  if (v.view === 'list') e.append(mk('div', 'col-date', it.drive || !it.mtime ? '--' : fmtDate(it.mtime)), mk('div', 'col-size', it.dir || it.drive ? '--' : fmtSize(it.size)), mk('div', 'col-kind', it.drive ? (it.drive.ro ? 'Read-only volume' : 'Volume') : kindName(it)));
  else if (it.drive) { const bar = e.appendChild(mk('div', 'meter')); bar.appendChild(mk('div')).style.width = (it.drive.total ? (1 - it.drive.free / it.drive.total) * 100 : 0) + '%'; e.append(mk('small', 'drive-free', `${it.drive.ro ? 'Read-only, ' : ''}${fmtSize(it.drive.free)} available`)); }
  const openIt = () => (it.drive || (it.dir && v.inWindow && v.dir !== '/Trash') ? (v.inWindow ? v.go(p) : finder(p)) : openItem(p, it));
  itemBehaviour(e, v, openIt, ev => showMenu(it.drive ? [{ label: 'Open', action: openIt }, { label: 'Open in New Window', action: () => finder(p) }, '-', { label: 'Get Info', shortcut: '⌘I', action: () => getInfo(p, it) }] : itemMenu(p, it, v, openIt), ev));
  if (!it.drive && v.dir !== '/Trash') {
    e.draggable = true; // drag onto a folder, another window, the desktop or the Trash
    e.ondragstart = ev => {
      if (!e.classList.contains('selected')) selectItem(v, e, {});
      ev.dataTransfer.setData('application/x-deskroom', JSON.stringify(v.selected()));
      ev.dataTransfer.effectAllowed = 'copyMove';
    };
  }
  if (it.dir || it.drive) dropTarget(e, () => p);
  return e;
}

function itemMenu(p, it, v, openIt) {
  const sel = v.selected(), n = sel.length;
  if (v.dir === '/Trash') return [
    { label: 'Put Back', action: () => putBack(sel) }, '-',
    { label: 'Delete Immediately…', action: () => deleteNow(sel) }, '-',
    { label: 'Get Info', action: () => getInfo(p, it) }, { label: 'Peek', action: () => quickLook(v) },
  ];
  if (n > 1) return [
    { label: `Move ${n} Items to Trash`, shortcut: '⌘⌫', action: () => trash(sel) }, '-',
    { label: `Duplicate`, shortcut: '⌘D', action: () => duplicate(sel) }, { label: 'Peek', action: () => quickLook(v) }, '-',
    { label: `Copy ${n} Items`, shortcut: '⌘C', action: () => clip('copy', sel) }, { label: `Cut ${n} Items`, shortcut: '⌘X', action: () => clip('cut', sel) },
  ];
  return [
    { label: 'Open', shortcut: '⌘O', action: openIt },
    !it.dir && kind(it) !== 'link' && { label: 'Open With', submenu: [
      { label: 'Text Editor', action: () => editor(p) }, { label: 'Viewer', disabled: !['image', 'video', 'audio', 'pdf'].includes(kind(it)), action: () => viewer(p, kind(it)) },
    ] },
    it.dir && v.inWindow && { label: 'Open in New Window', action: () => finder(p) },
    '-',
    { label: 'Move to Trash', shortcut: '⌘⌫', action: () => trash([p]) },
    '-',
    { label: 'Get Info', shortcut: '⌘I', action: () => getInfo(p, it) },
    { label: 'Rename', shortcut: '↩', action: () => renameInline(v, v.container.querySelector(`.item[data-path="${CSS.escape(p)}"]`)) },
    { label: 'Duplicate', shortcut: '⌘D', action: () => duplicate([p]) },
    { label: `Peek “${it.name}”`, shortcut: 'Space', action: () => quickLook(v) },
    '-',
    { label: `Copy “${it.name}”`, shortcut: '⌘C', action: () => clip('copy', [p]) },
    { label: `Cut “${it.name}”`, shortcut: '⌘X', action: () => clip('cut', [p]) },
    it.dir && { label: 'Paste Into Folder', disabled: !CLIP, action: () => paste(p) },
    '-',
    !it.dir && { label: 'Download to This Device', action: () => (location.href = fileUrl(p, 1)) },
    it.dir && SYSAPPS.terminal && { label: 'New Terminal at Folder', action: () => terminalApp(p) },
  ];
}
const bgMenu = v => (v.dir === '/' ? [{ label: 'Get Info', action: aboutServer }] : v.dir === '/Trash' ? [{ label: 'Empty Trash', action: emptyTrash }] : [
  { label: 'New Folder', action: () => newFolder(v) },
  { label: 'New Document', submenu: [{ label: 'Text File', action: () => newFolder(v, 'untitled.txt') }] },
  '-',
  { label: 'Get Info', action: () => api('fs/stat', { path: v.dir }).then(st => getInfo(v.dir, { name: base(v.dir), dir: true, mtime: st.mtime, size: 0 }), err) },
  { label: 'Upload Files…', action: () => pickUpload(v.dir) },
  SYSAPPS.terminal && { label: 'New Terminal at Folder', action: () => terminalApp(v.dir) },
  '-',
  { label: 'Paste Item', shortcut: '⌘V', disabled: !CLIP, action: () => paste(v.dir) },
  '-',
  !v.desktop && { label: 'View', submenu: [{ label: 'as Icons', checked: v.view === 'icons', action: () => v.setView('icons') }, { label: 'as List', checked: v.view === 'list', action: () => v.setView('list') }] },
  { label: 'Sort By', submenu: Object.entries(SORTS).map(([key, [label]]) => ({ label, checked: v.sort === key, action: () => { v.sort = key; v.desc = false; v.load(); } })) },
  { label: v.showHidden ? 'Hide Hidden Files' : 'Show Hidden Files', action: () => { v.showHidden = !v.showHidden; v.load(); } },
  v.desktop && '-', v.desktop && { label: 'Change Wallpaper…', action: () => settingsApp('wallpaper') },
]);

/* ---------- file actions ---------- */
function renameInline(v, e) { // Return (or Rename): edit the name in place; the extension stays unselected
  if (!e?.dataset.path || v.dir === '/Trash') return;
  const p = e.dataset.path, nameEl = e.querySelector('.item-name'), old = base(p);
  const input = Object.assign(mk('input', 'rename'), { value: old, spellcheck: false });
  nameEl.replaceChildren(input);
  input.focus();
  const dot = old.lastIndexOf('.');
  input.setSelectionRange(0, dot > 0 && !e._it?.dir ? dot : old.length);
  let done = false;
  const finish = async ok => {
    if (done) return; done = true;
    const name = input.value.trim();
    const reselect = async () => { await v.load(); const el = v.container.querySelector(`.item[data-path="${CSS.escape(p)}"]`); if (el) { selectItem(v, el, {}); el.focus({ preventScroll: true }); } };
    if (!ok || !name || name === old) return reselect();
    const bad = checkName(name);
    if (bad) { await dlg.alert(bad); return reselect(); }
    let now = p;
    try { await api('fs/rename', { from: p, to: (now = join(parent(p), name)) }, 'POST'); } catch (er) { now = p; await err(er); }
    views.forEach(o => o !== v && o.load());
    await v.load();
    const el = v.container.querySelector(`.item[data-path="${CSS.escape(now)}"]`);
    if (el) { selectItem(v, el, {}); el.focus({ preventScroll: true }); }
  };
  input.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
  input.onclick = ev => ev.stopPropagation();
  input.ondblclick = ev => ev.stopPropagation();
}
async function newFolder(v, file) { // like Files: "untitled folder", then type its name
  const name = await freeName(v.dir, file || 'untitled folder', true);
  try { file ? await api('fs/write', { path: join(v.dir, name) }, 'PUT', '') : await api('fs/mkdir', { path: join(v.dir, name) }, 'POST'); } catch (e) { return err(e); }
  views.forEach(o => o !== v && o.load()); // not this view: it's about to show the name field
  await v.load();
  const el = v.container.querySelector(`.item[data-path="${CSS.escape(join(v.dir, name))}"]`);
  if (el) { selectItem(v, el, {}); renameInline(v, el); }
}
// Move to Trash needs no question (it's undoable with Put Back); only deleting for good asks
async function trash(paths) {
  for (const p of paths) await api('fs/delete', { path: p }, 'POST').catch(err);
  refreshAll(); renderDock();
}
async function deleteNow(paths) {
  const what = paths.length === 1 ? `“${base(paths[0]).replace(/^\d{13}-/, '')}”` : `these ${paths.length} items`;
  if (!(await dlg.confirm(`Are you sure you want to delete ${what} immediately?`, 'You can’t undo this action.', { ok: 'Delete', danger: true }))) return;
  for (const p of paths) await api('fs/delete', { path: p }, 'POST').catch(err);
  refreshAll(); renderDock();
}
async function putBack(paths) {
  for (const p of paths) await api('fs/putback', { path: p }, 'POST').catch(err);
  refreshAll(); renderDock();
}
async function emptyTrash() {
  const n = (await api('fs/readdir', { path: '/Trash' }).catch(() => [])).length;
  if (!n) return;
  if (!(await dlg.confirm(`Are you sure you want to permanently erase the ${n} item${n > 1 ? 's' : ''} in the Trash?`, 'You can’t undo this action.', { ok: 'Empty Trash', danger: true }))) return;
  await api('fs/empty-trash', {}, 'POST').catch(err);
  refreshAll(); renderDock();
}

// clipboard: ⌘C / ⌘X / ⌘V
let CLIP = null; // { mode: 'copy' | 'cut', paths }
function clip(mode, paths) {
  CLIP = { mode, paths };
  document.querySelectorAll('.item[data-path]').forEach(x => x.classList.toggle('cut', mode === 'cut' && paths.includes(x.dataset.path)));
}
async function paste(dest) {
  if (!CLIP) return;
  const c = CLIP;
  if (c.mode === 'cut') CLIP = null; // a cut pastes once
  await transfer(c.paths, dest, c.mode === 'cut' ? 'move' : 'copy');
}
// "name copy.txt", "name copy 2.txt" (Files's names); new items: "untitled folder 2"
async function freeName(dir, name, fresh) {
  const taken = new Set((await api('fs/readdir', { path: dir }).catch(() => [])).map(i => i.name));
  if (fresh && !taken.has(name)) return name;
  const [, stem, dot = ''] = /^(.+?)(\.[^.]*)?$/.exec(name);
  for (let i = 1; ; i++) { const n = fresh ? `${stem} ${i + 1}${dot}` : `${stem} copy${i > 1 ? ' ' + i : ''}${dot}`; if (!taken.has(n)) return n; }
}
const duplicate = paths => transfer(paths, parent(paths[0]), 'copy');
// 'auto' is drag-and-drop: the same drive moves, another drive copies (⌥ copies, ⌘ moves) — Files's rule
async function transfer(paths, dest, mode) {
  if (dest === '/Trash') return trash(paths);
  if (dest === '/') return dlg.alert('Choose a drive first.', 'Files live on System (C:) or Data (D:).');
  for (const src of paths) {
    const op = mode === 'auto' ? (src[1] === dest[1] ? 'move' : 'copy') : mode;
    if (dest === src || dest.startsWith(src + '/')) { await dlg.alert(`“${base(src)}” can’t be put inside itself.`); continue; }
    if (op === 'move' && parent(src) === dest) continue;
    const endpoint = op === 'move' ? 'fs/rename' : 'fs/copy';
    let name = op === 'copy' && parent(src) === dest ? await freeName(dest, base(src)) : base(src);
    try { await api(endpoint, { from: src, to: join(dest, name) }, 'POST'); }
    catch (e) {
      if (e.status !== 409) { await err(e); continue; }
      const keep = await sheet({ title: `An item named “${name}” already exists in this location.`, message: 'Deskroom never replaces files; you can keep both.', buttons: [['Stop', false], ['Keep Both', true, 'default']] });
      if (!keep) continue;
      name = await freeName(dest, name);
      await api(endpoint, { from: src, to: join(dest, name) }, 'POST').catch(err);
    }
  }
  refreshAll();
}
// PUT with upload progress (fetch can't report it)
const putFile = (p, file, overwrite, onProgress) => new Promise((ok, no) => {
  const x = new XMLHttpRequest();
  x.open('PUT', `/api/fs/write?${new URLSearchParams({ path: p, ...(overwrite && { overwrite: 1 }) })}`);
  x.setRequestHeader('X-Deskroom', '1');
  x.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded);
  x.onload = () => (x.status < 300 ? ok() : no(Object.assign(new Error(x.responseText || x.statusText), { status: x.status })));
  x.onerror = () => no(new Error('The connection broke off; nothing was saved.'));
  x.send(file);
});
// items: Files, or { rel, file } / { rel, dir: true } from dropped folders
async function upload(dir, items) {
  if (dir === '/' || dir === '/Trash') return dlg.alert('Choose a folder first.');
  items = items.map(f => (f instanceof File ? { rel: f.name, file: f } : f));
  const total = items.reduce((t, i) => t + (i.file?.size || 0), 0) || 1;
  const bar = $('#banners').appendChild(mk('div', 'banner upl-progress')), label = mk('span'), meter = mk('progress');
  bar.append(appIconEl('⬆️'), Object.assign(mk('div', 'banner-text'), { innerHTML: '' }));
  bar.lastChild.append(mk('b', '', `Uploading to ${base(dir)}`), label, meter);
  meter.max = total;
  let done = 0, sent = 0;
  for (const it of items) {
    const p = join(dir, it.rel);
    if (it.dir) { await api('fs/mkdir', { path: p, exist_ok: 1 }, 'POST').catch(err); continue; }
    label.textContent = `${it.rel} — ${fmtSize(sent)} of ${fmtSize(total)}`;
    const show = n => { meter.value = sent + n; label.textContent = `${it.rel} — ${fmtSize(sent + n)} of ${fmtSize(total)}`; };
    try { await putFile(p, it.file, false, show); done++; }
    catch (e) {
      if (e.status !== 409) { await err(e); sent += it.file.size; continue; }
      if (await dlg.confirm(`“${it.rel}” already exists. Do you want to replace it?`, 'Replacing it will overwrite its current contents.', { ok: 'Replace', danger: true }))
        await putFile(p, it.file, true, show).then(() => done++, err);
    }
    sent += it.file.size;
  }
  bar.remove();
  refreshAll();
  if (done) notify('Upload complete', `${done} item${done > 1 ? 's' : ''} to ${base(dir)}`, '⬆️');
}
// a dropped folder arrives as entries: walk it, so its files and sub-folders upload in place
async function dropped(entries) {
  const out = [];
  const walk = async (en, prefix) => {
    if (en.isFile) return out.push({ rel: prefix + en.name, file: await new Promise((ok, no) => en.file(ok, no)) });
    out.push({ rel: prefix + en.name, dir: true });
    const r = en.createReader();
    for (let batch; (batch = await new Promise((ok, no) => r.readEntries(ok, no))).length; ) for (const c of batch) await walk(c, prefix + en.name + '/');
  };
  for (const en of entries) await walk(en, '');
  return out;
}
function pickUpload(dir) {
  const i = $('#upl');
  i.onchange = () => { upload(dir, [...i.files]); i.value = ''; };
  i.click();
}
// files from your computer upload; icons dragged inside Deskroom move or copy
function dropTarget(el, dirFn) {
  el.addEventListener('dragover', e => {
    e.preventDefault(); e.stopPropagation();
    el.classList.add('drop');
    if (e.dataTransfer.types.includes('application/x-deskroom')) e.dataTransfer.dropEffect = e.altKey || e.ctrlKey ? 'copy' : 'move';
  });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
  el.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation(); el.classList.remove('drop');
    const inner = e.dataTransfer.getData('application/x-deskroom');
    if (inner) transfer(JSON.parse(inner), dirFn(), e.altKey || e.ctrlKey ? 'copy' : e.metaKey ? 'move' : 'auto');
    else if (e.dataTransfer.files.length) {
      const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean); // only readable during the drop event
      entries.some(en => en.isDirectory) ? dropped(entries).then(list => upload(dirFn(), list), err) : upload(dirFn(), [...e.dataTransfer.files]);
    }
  });
}

/* ---------- Get Info and Peek ---------- */
const winPath = p => (p === '/' ? SYS.hostname : `${p[1]}:\\${p.slice(3).replaceAll('/', '\\')}`);
function getInfo(p, it) {
  if (!it) return;
  const w = openWindow(`${it.drive ? driveLabel(it.name) : it.name} Info`, 'ℹ️', { width: 300, height: 380, app: 'info', minW: 260 });
  w.body.classList.add('info');
  const head = w.body.appendChild(mk('div', 'info-head')), ic = head.appendChild(mk('div', 'info-icon'));
  ic.append(it.drive ? driveIcon() : it.dir ? mk('span', 'folder-ico') : mk('span', 'doc-ico', ext(it.name).slice(0, 4).toUpperCase() || 'TXT'));
  head.append(Object.assign(mk('div', 'info-name'), { textContent: it.drive ? driveLabel(it.name) : it.name }), mk('div', 'info-sub', it.drive ? `${fmtSize(it.drive.total - it.drive.free)} used` : it.dir ? 'Folder' : fmtSize(it.size)));
  const rows = it.drive
    ? [['Kind', 'Volume'], ['Capacity', fmtSize(it.drive.total)], ['Available', fmtSize(it.drive.free)], ['Used', fmtSize(it.drive.total - it.drive.free)]]
    : [['Kind', kindName(it)], !it.dir && ['Size', `${it.size.toLocaleString()} bytes (${fmtSize(it.size)} on disk)`], ['Where', winPath(it.from ? parent(it.from) : parent(p))], ['Modified', fmtDate(it.mtime)]].filter(Boolean);
  const t = w.body.appendChild(mk('div', 'info-rows'));
  for (const [k, val] of rows) t.append(mk('div', 'info-k', k + ':'), mk('div', 'info-v', val));
}
let qlFor = null;
async function quickLook(v) {
  const it = v.selItems()[0];
  if (!it || it.dir) return closeOverlays();
  qlFor = v;
  const p = it.path || join(v.dir, it.name), k = kind(it), ql = $('#ql');
  ql.hidden = false;
  const head = mk('div', 'ql-head'), body = mk('div', 'ql-body');
  head.append(btn('✕', closeOverlays, 'ql-x', 'Close'), mk('div', 'ql-title', it.name), btn('Open', () => { closeOverlays(); openItem(p, it); }, 'ql-open'));
  ql.replaceChildren(head, body);
  const src = fileUrl(p);
  if (k === 'image') body.append(Object.assign(mk('img'), { src, alt: it.name }));
  else if (k === 'video' || k === 'audio') body.append(Object.assign(mk(k), { src, controls: true, autoplay: true }));
  else if (k === 'pdf') body.append(Object.assign(mk('iframe'), { src, title: it.name }));
  else if (it.size < 2e6) { const pre = body.appendChild(mk('pre', 'ql-text', 'Loading…')); fetch(src, { headers: { Range: 'bytes=0-200000' } }).then(r => r.text()).then(t => (pre.textContent = t)).catch(() => (pre.textContent = '')); }
  else body.append(mk('div', 'ql-none', `${kindName(it)} — ${fmtSize(it.size)}`));
}

/* ---------- Files windows ---------- */
const PLACES = [['Desktop', '🖥️'], ['Documents', '📄'], ['Downloads', '⬇️'], ['Pictures', '🖼️'], ['Music', '🎵'], ['Videos', '🎬']];
async function finder(dir = DESKTOP) {
  const w = openWindow(base(dir), '📁', { width: 900, height: 560, app: 'finder', toolbar: true, minW: 480 });
  w.body.classList.add('finder');
  const side = mk('nav', 'sidebar'), main = mk('div', 'main'), head = mk('div', 'list-head'), grid = mk('div', 'grid'), status = mk('div', 'statusbar');
  const backB = btn('‹', null, 'tb nav', 'Back (⌘[)'), fwdB = btn('›', null, 'tb nav', 'Forward (⌘])');
  const viewIcons = btn('▦', null, 'tb seg', 'as Icons (⌘1)'), viewList = btn('☰', null, 'tb seg', 'as List (⌘2)'), emptyB = btn('Empty', emptyTrash, 'tb empty', 'Empty Trash');
  const search = Object.assign(mk('input', 'tb-search'), { type: 'search', placeholder: 'Search', ariaLabel: 'Search this folder' });
  w.toolsLeft.append(backB, fwdB);
  w.toolsRight.append(emptyB, mk('span', 'tb-group', ''), search);
  w.toolsRight.querySelector('.tb-group').append(viewIcons, viewList);
  main.append(head, grid, status);
  w.body.append(side, main);
  const showStatus = v => {
    const n = v.items?.length ?? grid.querySelectorAll('.item').length, sel = grid.querySelectorAll('.item.selected').length, d = SYS.drives?.find(x => x.id === v.dir[1]);
    status.textContent = `${sel ? `${sel} of ` : ''}${n} item${n === 1 ? '' : 's'}${d && v.dir.length > 1 && v.dir !== '/Trash' ? `, ${fmtSize(d.free)} available` : ''}`;
  };
  const renderHead = v => {
    head.hidden = v.view !== 'list';
    head.replaceChildren(...[['name', 'Name'], ['date', 'Date Modified'], ['size', 'Size'], ['kind', 'Kind']].map(([k, l]) => {
      const b = btn(l + (v.sort === k ? (v.desc ? ' ⌄' : ' ⌃') : ''), () => { v.desc = v.sort === k ? !v.desc : false; v.sort = k; v.load(); }, 'col col-' + k);
      return b;
    }));
  };
  const v = folderView(grid, dir, {
    inWindow: true,
    onSelect: showStatus,
    onLoad: v => {
      backB.disabled = !v.hist.length; fwdB.disabled = !v.fwd.length;
      viewIcons.classList.toggle('on', v.view === 'icons'); viewList.classList.toggle('on', v.view === 'list');
      emptyB.hidden = v.dir !== '/Trash';
      w.setTitle(base(v.dir));
      renderHead(v); showStatus(v);
      side.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.p === v.dir));
    },
  });
  v.setView = mode => { v.view = mode; v.load(); };
  w.finderView = v;
  w.el.addEventListener('keydown', e => { if (!grid.contains(e.target)) viewKeys(v, e); }); // e.g. after clicking a toolbar button
  backB.onclick = v.back; fwdB.onclick = v.forward;
  viewIcons.onclick = () => v.setView('icons'); viewList.onclick = () => v.setView('list');
  search.oninput = () => { v.filter = search.value.trim(); v.load(); };
  w.onclose = () => views.delete(v);
  const section = t => side.append(mk('div', 'side-h', t));
  const place = (icon, label, p) => { const b = side.appendChild(btn('', () => v.go(p))); b.append(mk('span', 'side-ico', icon), label); b.dataset.p = p; dropTarget(b, () => p); };
  section('Favorites');
  const home = parent(DESKTOP), top = await api('fs/readdir', { path: home }).catch(() => []);
  for (const [name, icon] of PLACES) if (top.some(i => i.dir && i.name === name)) place(icon, name, join(home, name));
  section('Locations');
  place('🖥️', SYS.hostname || 'Computer', '/');
  for (const d of SYS.drives || []) place('💽', `${d.label} (${d.id}:)`, '/' + d.id);
  place('🗑️', 'Trash', '/Trash');
  side.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.p === v.dir));
  return w;
}
// Files's own menu bar
APP_MENUS.finder = () => {
  const w = front?.finderView ? front : null, v = w?.finderView, sel = v?.selected() || [];
  const go = p => (w ? v.go(p) : finder(p)), home = parent(DESKTOP);
  return [
    ['File', [
      { label: 'New Files Window', shortcut: '⌘N', action: () => finder() }, { label: 'New Folder', shortcut: '⇧⌘N', disabled: !v, action: () => newFolder(v) },
      SYSAPPS.terminal && { label: 'New Terminal at Folder', disabled: !v, action: () => terminalApp(v.dir) }, '-',
      { label: 'Open', shortcut: '⌘O', disabled: sel.length !== 1, action: () => v.container.querySelector('.item.selected')?.ondblclick() },
      { label: 'Close Window', shortcut: '⌘W', disabled: !front, action: () => front?.tryClose() }, '-',
      { label: 'Get Info', shortcut: '⌘I', disabled: !sel.length, action: () => v.selItems().forEach(it => getInfo(itemPath(it, v), it)) },
      { label: 'Rename', disabled: sel.length !== 1, action: () => renameInline(v, v.container.querySelector('.item.selected')) },
      { label: 'Duplicate', shortcut: '⌘D', disabled: !sel.length, action: () => duplicate(sel) }, '-',
      { label: 'Move to Trash', shortcut: '⌘⌫', disabled: !sel.length || v.dir === '/Trash', action: () => trash(sel) },
      { label: 'Upload Files…', disabled: !v, action: () => pickUpload(v.dir) },
    ]],
    ['Edit', [
      { label: 'Undo', shortcut: '⌘Z', disabled: true }, '-',
      { label: 'Cut', shortcut: '⌘X', disabled: !sel.length, action: () => clip('cut', sel) }, { label: 'Copy', shortcut: '⌘C', disabled: !sel.length, action: () => clip('copy', sel) },
      { label: 'Paste Item', shortcut: '⌘V', disabled: !CLIP || !v, action: () => paste(v.dir) },
      { label: 'Select All', shortcut: '⌘A', disabled: !v, action: () => { v.container.querySelectorAll('.item').forEach(x => x.classList.add('selected')); v.onSelect?.(v); } },
    ]],
    ['View', [
      { label: 'as Icons', shortcut: '⌘1', checked: v?.view === 'icons', disabled: !v, action: () => v.setView('icons') }, { label: 'as List', shortcut: '⌘2', checked: v?.view === 'list', disabled: !v, action: () => v.setView('list') }, '-',
      { label: 'Sort By', disabled: !v, submenu: v && Object.entries(SORTS).map(([key, [label]]) => ({ label, checked: v.sort === key, action: () => { v.sort = key; v.load(); } })) },
      { label: v?.showHidden ? 'Hide Hidden Files' : 'Show Hidden Files', disabled: !v, action: () => { v.showHidden = !v.showHidden; v.load(); } }, '-',
      { label: front?.full ? 'Exit Full Screen' : 'Enter Full Screen', shortcut: '⌃⌘F', disabled: !front, action: () => toggleFullScreen(front) },
    ]],
    ['Go', [
      { label: 'Back', shortcut: '⌘[', disabled: !v?.hist.length, action: () => v.back() }, { label: 'Forward', shortcut: '⌘]', disabled: !v?.fwd.length, action: () => v.forward() },
      { label: 'Enclosing Folder', shortcut: '⌘↑', disabled: !v || v.dir === '/', action: () => v.go(parent(v.dir)) }, '-',
      { label: 'Computer', action: () => go('/') }, ...PLACES.map(([n]) => ({ label: n, action: () => go(join(home, n)) })), '-',
      ...(SYS.drives || []).map(d => ({ label: `${d.label} (${d.id}:)`, action: () => go('/' + d.id) })), { label: 'Trash', action: () => go('/Trash') },
    ]],
    ['Window', windowMenu('finder')],
    ['Help', helpMenu()],
  ];
};
