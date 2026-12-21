/* ---------- Notes: Markdown notes and to-dos, kept as plain files in a Notes folder (see /api/notes/list) ---------- */
let notesWin = null;
const TAG_RE = /(^|[\s(])#([\p{L}\d][\p{L}\d_\-/]*)/gu;
const TASK_RE = /^(\s*[-*] )\[( |x|X)\] (.*)$/;
const noteTitle = t => (t.split('\n').find(l => l.trim()) || '').replace(/^#+\s*/, '').trim().slice(0, 80) || 'New Note';
const noteTags = t => [...new Set([...t.matchAll(TAG_RE)].map(m => m[2].toLowerCase()))];
const safeName = s => s.replace(/[\\/:*?"<>|#\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Note';

// Small Markdown → HTML. Everything is escaped first; only http(s) links survive, so a note can never run code.
function mdHtml(text, firstIsTitle = true) {
  const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|\W)\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
    .replace(TAG_RE, '$1<span class="nt-tag">#$2</span>');
  const out = [], lines = text.split('\n');
  let list = null, code = null, titled = false;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  lines.forEach((l, i) => {
    if (code !== null) { if (/^```/.test(l)) { out.push(`<pre>${esc(code)}</pre>`); code = null; } else code += (code ? '\n' : '') + l; return; }
    if (/^```/.test(l)) { close(); code = ''; return; }
    let m;
    if (firstIsTitle && !titled && l.trim()) { titled = true; if (!/^#/.test(l) && !TASK_RE.test(l)) { out.push(`<h2>${inline(l.trim())}</h2>`); return; } } // the first line is the title
    if ((m = /^!\[([^\]]*)\]\((Drawings\/[^)\s]+\.svg)\)\s*$/.exec(l))) { close(); out.push(`<button class="nt-sketch" data-sketch="${esc(m[2])}" title="Tap to edit this drawing"><img alt="${esc(m[1] || 'Drawing')}"></button>`); } // a sketch from the board
    else if ((m = /^(#{1,3})\s+(.*)/.exec(l))) { close(); out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`); }
    else if ((m = TASK_RE.exec(l))) { if (list !== 'ul') { close(); out.push('<ul class="nt-tasks">'); list = 'ul'; } out.push(`<li class="${m[2] === ' ' ? '' : 'done'}"><input type="checkbox" data-line="${i}"${m[2] === ' ' ? '' : ' checked'}> <span>${inline(m[3])}</span></li>`); }
    else if ((m = /^\s*[-*] (.*)/.exec(l))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = /^\s*\d+[.)] (.*)/.exec(l))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = /^> ?(.*)/.exec(l))) { close(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
    else if (!l.trim()) close();
    else { close(); out.push(`<p>${inline(l)}</p>`); }
  });
  if (code !== null) out.push(`<pre>${esc(code)}</pre>`);
  close();
  return out.join('');
}
const toggleTask = (text, line) => text.split('\n').map((l, i) => (i === line ? l.replace(TASK_RE, (_, a, x, b) => `${a}[${x === ' ' ? 'x' : ' '}] ${b}`) : l)).join('\n');

function notesApp() {
  if (notesWin) return focusWin(notesWin);
  const w = (notesWin = openWindow('Notes', '🗒️', { width: 1040, height: 680, app: 'notes', toolbar: true, minW: 560 }));
  w.body.classList.add('notesapp');
  const side = w.body.appendChild(mk('nav', 'sidebar nt-side')), listCol = w.body.appendChild(mk('div', 'nt-list')), edCol = w.body.appendChild(mk('div', 'nt-editor'));
  const search = Object.assign(mk('input', 'tb-search'), { type: 'search', placeholder: 'Search notes', ariaLabel: 'Search notes' });
  const newBtn = btn('✎', () => openNote(null), 'dk-act nt-new', 'New note');
  w.toolsRight.append(search, newBtn);
  let data = { notes: [], pinned: [], folder: '/D/Notes' }, view = 'all', tag = null, cur = null, saveTimer = null, saving = null, mode = 'edit';
  // cur: { path, text, saved } — saved is the text last written, so "dirty" is simply text !== saved
  w.dirty = () => !!cur && cur.text !== cur.saved;
  w.onclose = () => { clearTimeout(saveTimer); if (w.dirty()) save(); notesWin = null; };

  async function load() {
    try { data = await api('notes/list'); } catch (e) { listCol.replaceChildren(mk('div', 'msg', e.message)); return; }
    renderSide(); renderList();
  }
  const active = () => data.notes.filter(n => !n.archived);
  function renderSide() {
    const item = (key, icon, label, count) => { const b = btn('', () => { view = key; tag = null; if (isIOS()) edCol.classList.remove('open'); renderSide(); renderList(); }); b.classList.toggle('on', view === key && !tag); b.append(mk('span', 'side-ico', icon), label); if (count) b.append(mk('small', 'nt-count', String(count))); return b; };
    const todos = active().reduce((n, x) => n + x.text.split('\n').filter(l => /^\s*[-*] \[ \] /.test(l)).length, 0);
    side.replaceChildren(item('all', '🗒️', 'All Notes', active().length), item('todos', '☑️', 'To-dos', todos), item('archive', '🗄️', 'Archive', data.notes.length - active().length));
    const tags = {};
    for (const n of active()) for (const t of noteTags(n.text)) tags[t] = (tags[t] || 0) + 1;
    if (Object.keys(tags).length) side.append(mk('div', 'nt-side-head', 'Tags'));
    for (const [t, c] of Object.entries(tags).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      const b = side.appendChild(btn('', () => { view = 'all'; tag = t; renderSide(); renderList(); }));
      b.classList.toggle('on', tag === t); b.append(mk('span', 'side-ico', '#'), t, mk('small', 'nt-count', String(c)));
    }
  }
  function shown() {
    const q = search.value.trim().toLowerCase();
    return data.notes.filter(n => (view === 'archive' ? n.archived : !n.archived) && (!tag || noteTags(n.text).includes(tag)) && (!q || n.text.toLowerCase().includes(q) || n.name.toLowerCase().includes(q)))
      .sort((a, b) => data.pinned.includes(b.path) - data.pinned.includes(a.path) || b.mtime - a.mtime);
  }
  function renderList() {
    const scroll = listCol.scrollTop;
    listCol.replaceChildren(mk('div', 'nt-list-head', view === 'todos' ? 'To-dos' : tag ? '#' + tag : view === 'archive' ? 'Archive' : 'All Notes'));
    if (view === 'todos') return renderTodos();
    const list = shown();
    if (!list.length) listCol.append(mk('div', 'msg', search.value ? 'No notes match.' : view === 'archive' ? 'Archived notes appear here.' : 'No notes yet. Press ✎ to write one.'));
    for (const n of list) {
      const c = mk('button', 'nt-card' + (cur?.path === n.path ? ' on' : '')), body = n.text.split('\n').filter(l => l.trim()).slice(1).join(' ').replace(/!\[[^\]]*\]\(Drawings\/[^)]*\)/g, '🎨 Drawing').replace(/[#*`>\[\]]/g, '').slice(0, 120);
      c.append(mk('b', '', (data.pinned.includes(n.path) ? '📌 ' : '') + noteTitle(n.text || n.name)), mk('small', '', `${fmtDate(n.mtime)}  ${body || 'No more text'}`));
      c.onclick = () => openNote(n);
      listCol.append(c);
    }
    listCol.scrollTop = scroll;
  }
  function renderTodos() {
    let any = false;
    for (const n of active().sort((a, b) => b.mtime - a.mtime)) {
      const lines = n.text.split('\n'), open = lines.map((l, i) => [l, i]).filter(([l]) => /^\s*[-*] \[ \] /.test(l));
      if (!open.length) continue;
      any = true;
      const g = listCol.appendChild(mk('div', 'nt-todo-group'));
      g.append(Object.assign(mk('button', 'nt-todo-note link', noteTitle(n.text)), { onclick: () => openNote(n) }));
      for (const [l, i] of open) {
        const row = g.appendChild(mk('label', 'nt-todo')), box = Object.assign(mk('input'), { type: 'checkbox' });
        box.onchange = () => setTimeout(() => writeNote(n, toggleTask(n.text, i)), 250); // a beat to see the tick
        row.append(box, mk('span', '', TASK_RE.exec(l)[3]));
      }
    }
    if (!any) listCol.append(mk('div', 'msg', 'Nothing to do. Write “- [ ] something” in any note to add a to-do.'));
  }
  async function writeNote(n, text) { // a change made from the list (ticking a to-do)
    try { await api('fs/write', { path: n.path, overwrite: 1 }, 'PUT', text); n.text = text; n.mtime = Date.now(); if (cur?.path === n.path) { cur.text = cur.saved = text; renderEditor(); } }
    catch (e) { await err(e); }
    renderSide(); renderList();
  }

  function openNote(n) {
    if (w.dirty()) save();
    cur = n ? { path: n.path, text: n.text, saved: n.text, archived: n.archived } : { path: null, text: '', saved: '' };
    mode = !n || !n.text.trim() ? 'edit' : /!\[[^\]]*\]\(Drawings\//.test(n.text) ? 'view' : mode; // a note with a drawing opens showing the picture
    edCol.classList.add('open');
    renderEditor(); renderList();
    if (!n) edCol.querySelector('textarea')?.focus();
  }
  function renderEditor() {
    if (!cur) { edCol.replaceChildren(mk('div', 'msg nt-empty', 'Pick a note, or press ✎ to write a new one.')); return; }
    const bar = mk('div', 'nt-bar'), seg = mk('div', 'segmented');
    for (const [k, l] of [['edit', 'Write'], ['view', 'Read']]) { const b = seg.appendChild(btn(l, () => { mode = k; renderEditor(); })); b.classList.toggle('on', mode === k); }
    const n = cur.path && data.notes.find(x => x.path === cur.path), pinned = cur.path && data.pinned.includes(cur.path);
    bar.append(btn('‹ Notes', () => { if (w.dirty()) save(); edCol.classList.remove('open'); }, 'link nt-back'), seg, mk('span', 'nt-status', ''),
      btn('🎨 Draw', () => sketch(null), 'cc-small', 'Add a drawing to this note'));
    if (n) bar.append(
      btn(pinned ? 'Unpin' : 'Pin', () => pin(n), 'cc-small'),
      btn(n.archived ? 'Unarchive' : 'Archive', () => archive(n), 'cc-small'),
      btn('🗑', () => remove(n), 'dk-act', 'Move to Trash'));
    let body;
    if (mode === 'edit') {
      body = Object.assign(mk('textarea', 'nt-text'), { value: cur.text, placeholder: 'Start with a title…\n\nUse - [ ] for to-dos and #words for tags.', spellcheck: true });
      body.oninput = () => { cur.text = body.value; status('Edited'); clearTimeout(saveTimer); saveTimer = setTimeout(save, 800); };
    } else {
      body = mk('div', 'nt-read'); body.innerHTML = mdHtml(cur.text) || '<p class="nt-dim">Empty note.</p>';
      for (const b of body.querySelectorAll('.nt-sketch')) {
        const p = `${data.folder}/${decodeURI(b.dataset.sketch)}`, img = b.firstChild;
        api('fs/read', { path: p }).then(t => { img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t); }).catch(() => { b.replaceChildren(mk('span', 'nt-dim', '🎨 Drawing not found: ' + b.dataset.sketch)); });
        b.onclick = () => sketch(p);
      }
      body.onchange = e => { const l = e.target.dataset?.line; if (l != null) { cur.text = toggleTask(cur.text, +l); save(); setTimeout(renderEditor, 200); } };
    }
    edCol.replaceChildren(bar, body);
    status(cur.text === cur.saved ? (n ? `Saved · ${n.name}` : '') : 'Edited');
  }
  const status = s => { const el = edCol.querySelector('.nt-status'); if (el) el.textContent = s; };

  async function save() {
    clearTimeout(saveTimer);
    if (!cur || cur.text === cur.saved || (!cur.path && !cur.text.trim())) return;
    if (saving) return saving.then(() => save()); // one write at a time; the next one picks up any newer text
    const note = cur, text = note.text;
    saving = (async () => {
      try {
        if (!note.path) { // new note: the file is named after its first line; never overwrite another note
          for (let i = 1; ; i++) {
            const p = `${data.folder}/${safeName(noteTitle(text))}${i > 1 ? ' ' + i : ''}.md`;
            try { await api('fs/write', { path: p }, 'PUT', text); note.path = p; break; } catch (e) { if (e.status !== 409 || i > 50) throw e; }
          }
        } else await api('fs/write', { path: note.path, overwrite: 1 }, 'PUT', text);
        note.saved = text;
        const n = data.notes.find(x => x.path === note.path);
        if (n) Object.assign(n, { text, mtime: Date.now() }); else data.notes.push({ path: note.path, name: note.path.split('/').pop(), text, mtime: Date.now(), archived: false });
        if (note === cur) status(note.text === text ? 'Saved' : 'Edited');
        renderSide(); renderList();
      } catch (e) { if (note === cur) status('Not saved: ' + e.message); }
    })();
    await saving; saving = null;
  }
  async function pin(n) {
    const pinned = data.pinned.includes(n.path) ? data.pinned.filter(p => p !== n.path) : [...data.pinned, n.path];
    try { await api('fs/write', { path: `${data.folder}/.pinned.json`, overwrite: 1 }, 'PUT', JSON.stringify(pinned)); data.pinned = pinned; } catch (e) { return err(e); }
    renderEditor(); renderList();
  }
  async function archive(n) {
    await save();
    const to = n.archived ? `${data.folder}/${n.name}` : `${data.folder}/Archive/${n.name}`;
    try { await api('fs/rename', { from: n.path, to }, 'POST'); } catch (e) { return dlg.alert('Could not move the note.', e.status === 409 ? 'A note with the same file name is already there.' : e.message); }
    data.pinned = data.pinned.filter(p => p !== n.path);
    cur = null; edCol.classList.remove('open'); await load(); renderEditor();
  }
  async function remove(n) {
    if (!(await dlg.confirm(`Move “${noteTitle(n.text || n.name)}” to the Trash?`, 'You can put it back from the Trash in Files.', { ok: 'Move to Trash', danger: true }))) return;
    clearTimeout(saveTimer);
    try { await api('fs/delete', { path: n.path }, 'POST'); } catch (e) { return err(e); }
    if (data.pinned.includes(n.path)) await pin(n).catch(() => {}); // a trashed note doesn't stay pinned
    cur = null; edCol.classList.remove('open'); await load(); renderEditor();
  }
  // 🎨 Draw: the board opens over the note; Done puts the drawing into the note (a line like ![Drawing](Drawings/…svg))
  async function sketch(svgPath) {
    if (!cur) return;
    await save();
    const note = cur, layer = w.body.appendChild(mk('div', 'dw-board dw-layer')); // covers the whole Notes window
    sketchBoard(layer, { folder: `${data.folder}/Drawings`, path: svgPath,
      onDone: p => {
        layer.remove();
        if (note !== cur) return;
        if (p && !svgPath) cur.text = cur.text.replace(/\s*$/, '') + `\n\n![Drawing](Drawings/${encodeURI(p.split('/').pop())})\n`;
        if (p) mode = 'view';
        renderEditor(); save();
      } });
  }
  search.oninput = () => { if (view === 'todos') view = 'all'; renderSide(); renderList(); };
  w.el.addEventListener('focusin', () => !w.dirty() && Date.now() - (w.loadedAt || 0) > 15000 && ((w.loadedAt = Date.now()), load())); // pick up edits made in Files or Text Editor
  w.loadedAt = Date.now();
  renderEditor(); load();
  return w;
}
